use crate::{db, err, AppState, CmdResult};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Mutex,
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

// Serializa el arranque de procesos locales con la instalación.
pub static PROCESS_GATE: Mutex<()> = Mutex::new(());
pub static INSTALLING: AtomicBool = AtomicBool::new(false);
static EXECUTIONS: AtomicUsize = AtomicUsize::new(0);
pub struct Execution;
impl Execution {
    pub fn enter() -> Result<Self, &'static str> {
        let _gate = PROCESS_GATE
            .lock()
            .map_err(|_| "cerrojo de actualización no disponible")?;
        if INSTALLING.load(Ordering::SeqCst) {
            return Err("instalando actualización");
        }
        EXECUTIONS.fetch_add(1, Ordering::SeqCst);
        Ok(Self)
    }
}
impl Drop for Execution {
    fn drop(&mut self) {
        EXECUTIONS.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
pub struct Updates(Mutex<Option<(Update, Option<Vec<u8>>)>>);
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    current: String,
    channel: String,
    version: Option<String>,
    notes: Option<String>,
    downloaded: bool,
}

fn channel(state: &AppState) -> CmdResult<String> {
    Ok(
        db::get_setting(&*state.db.lock().map_err(err)?, "update_channel")
            .map_err(err)?
            .unwrap_or("stable".into()),
    )
}
fn status(app: &AppHandle, state: &AppState, updates: &Updates) -> CmdResult<Status> {
    let channel = channel(state)?;
    let slot = updates.0.lock().map_err(err)?;
    Ok(Status {
        current: app.package_info().version.to_string(),
        channel,
        version: slot.as_ref().map(|s| s.0.version.clone()),
        notes: slot.as_ref().and_then(|s| s.0.body.clone()),
        downloaded: slot.as_ref().is_some_and(|s| s.1.is_some()),
    })
}
#[tauri::command]
pub fn update_status(
    app: AppHandle,
    state: State<AppState>,
    updates: State<Updates>,
) -> CmdResult<Status> {
    status(&app, &state, &updates)
}

#[tauri::command]
pub async fn update_check(app: AppHandle, selected: Option<String>) -> CmdResult<Status> {
    let state = app.state::<AppState>();
    let updates = app.state::<Updates>();
    // Una sola comprobación o descarga a la vez, incluso desde varias vistas.
    let operation = app.state::<UpdateOperation>();
    let _operation = operation.enter()?;
    let previous_channel = channel(&state)?;
    let chosen = selected.unwrap_or_else(|| previous_channel.clone());
    if !matches!(chosen.as_str(), "stable" | "development") {
        return Err("canal desconocido".into());
    }
    db::set_setting(&*state.db.lock().map_err(err)?, "update_channel", &chosen).map_err(err)?;
    if chosen != previous_channel {
        *updates.0.lock().map_err(err)? = None;
    }
    let updater = app.config().plugins.0.get("updater");
    let repo = update_repository(&app);
    let endpoint = channel_endpoint(repo, updater, &chosen)?;
    let candidate = check_candidate(&app, endpoint, chosen == "stable").await?;
    if let Some(update) = candidate {
        if !trusted_url(repo, update.download_url.as_str()) {
            return Err("origen de descarga no autorizado".into());
        }
        let mut slot = updates.0.lock().map_err(err)?;
        if slot.as_ref().is_none_or(|saved| {
            !same_package(&saved.0, &update)
        }) {
            *slot = Some((update, None));
        }
    } else {
        *updates.0.lock().map_err(err)? = None;
    }
    status(&app, &state, &updates)
}

fn channel_endpoint(
    repo: &str,
    config: Option<&serde_json::Value>,
    channel: &str,
) -> CmdResult<reqwest::Url> {
    let tag = match config.and_then(|config| config.get("channelGeneration")) {
        None => format!("channel-{channel}"),
        Some(value) => match value.as_u64().and_then(|n| u32::try_from(n).ok()) {
            Some(1) => format!("channel-{channel}"),
            Some(generation) if generation > 1 => format!("channel-{channel}-v{generation}"),
            _ => return Err("Generación del canal de actualizaciones inválida".into()),
        },
    };
    format!("{repo}/releases/download/{tag}/latest.json").parse().map_err(err)
}

// Minisign repeats the public key's eight-byte identifier in each signature.
// This is only a key selector. Tauri verifies the signed bytes and version.
fn minisign_key_id(encoded: &str, signature: bool) -> Option<[u8; 8]> {
    let text = STANDARD.decode(encoded).ok()?;
    let record = STANDARD
        .decode(std::str::from_utf8(&text).ok()?.lines().nth(1)?)
        .ok()?;
    match (signature, record.len(), record.get(..2)?) {
        (false, 42, b"Ed") | (true, 74, b"Ed" | b"ED") => record[2..10].try_into().ok(),
        _ => None,
    }
}

fn trusted_update_keys(config: Option<&serde_json::Value>) -> CmdResult<Vec<([u8; 8], &str)>> {
    let config = config.ok_or("Esta compilación no tiene configuración de actualizaciones")?;
    let primary = config.get("pubkey").and_then(|key| key.as_str())
        .filter(|key| !key.is_empty())
        .ok_or("Esta compilación todavía no tiene configurada la clave pública de actualizaciones.")?;
    let mut keys = vec![primary];
    if let Some(alternates) = config.get("rotationPubkeys") {
        for key in alternates.as_array().ok_or("rotationPubkeys debe ser una lista")? {
            keys.push(key.as_str().ok_or("Clave pública de rotación inválida")?);
        }
    }
    let mut indexed = Vec::new();
    for key in keys {
        let id = minisign_key_id(key, false).ok_or("Clave pública de actualización inválida")?;
        if indexed.iter().any(|(known, _)| *known == id) {
            return Err("Identificadores de actualización duplicados".into());
        }
        indexed.push((id, key));
    }
    Ok(indexed)
}

async fn check_candidate<R: tauri::Runtime>(
    app: &AppHandle<R>,
    endpoint: reqwest::Url,
    stable: bool,
) -> CmdResult<Option<Update>> {
    let keys = trusted_update_keys(app.config().plugins.0.get("updater"))?;
    let check = |key: &str| -> CmdResult<_> {
        app.updater_builder()
            .pubkey(key)
            .endpoints(vec![endpoint.clone()])
            .map_err(err)?
            .timeout(std::time::Duration::from_secs(30))
            .version_comparator(move |current, remote| {
                remote.version > current && (!stable || remote.version.pre.is_empty())
            })
            .build()
            .map_err(err)
    };
    let Some(candidate) = check(keys[0].1)?.check().await.map_err(err)? else {
        return Ok(None);
    };
    let id = minisign_key_id(&candidate.signature, true).ok_or("Firma de actualización inválida")?;
    if id == keys[0].0 {
        return Ok(Some(candidate));
    }
    let (_, key) = keys.iter().find(|(known, _)| *known == id)
        .ok_or("La actualización usa una clave de firma desconocida")?;
    // The plugin binds its verifier when building the updater. Recheck with the
    // selected key and reject a channel change between the two manifest reads.
    let rotated = check(key)?.check().await.map_err(err)?
        .filter(|rotated| same_package(&candidate, rotated))
        .ok_or("El manifiesto de actualización cambió durante la comprobación. Vuelve a buscar.")?;
    Ok(Some(rotated))
}

fn same_package(a: &Update, b: &Update) -> bool {
    a.version == b.version && a.download_url == b.download_url && a.signature == b.signature
}

#[derive(Default)]
pub struct UpdateOperation(AtomicBool);
impl UpdateOperation {
    fn enter(&self) -> CmdResult<Operation<'_>> {
        self.0
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| "hay una operación de actualización en curso")?;
        Ok(Operation(&self.0))
    }
}
struct Operation<'a>(&'a AtomicBool);
impl Drop for Operation<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Repositorio actual de las Releases.
const REPO: &str = "https://github.com/ProyectoGT/filigranas-ide";
fn update_repository(_app: &AppHandle) -> &'static str {
    #[cfg(all(windows, debug_assertions, feature = "h5-updater"))]
    {
        use tauri::utils::config::AppDirectoriesOverride;
        let config = _app.config();
        if config.identifier == "com.filigranas.ide.h5updater"
            && matches!(&config.app.app_directories_override,
                Some(AppDirectoriesOverride::Root(path)) if path == std::path::Path::new("h5-updater-profile"))
        {
            return "http://127.0.0.1:14584/h5-updater";
        }
    }
    REPO
}

fn trusted_url(repo: &str, url: &str) -> bool {
    if url.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return false;
    }
    let lower = url.to_ascii_lowercase();
    url.strip_prefix(repo).is_some_and(|path| path.starts_with("/releases/download/v"))
        && !url.contains(['?', '#', '@', '\\'])
        && !url.contains("/../")
        && !url.ends_with("/..")
        && !lower.contains("%2e")
        && !lower.contains("%2f")
        && !lower.contains("%5c")
}
#[tauri::command]
pub async fn update_download(app: AppHandle) -> CmdResult<Status> {
    let operation = app.state::<UpdateOperation>();
    let _operation = operation.enter()?;
    let updates = app.state::<Updates>();
    let update = updates
        .0
        .lock()
        .map_err(err)?
        .as_ref()
        .map(|s| s.0.clone())
        .ok_or("busca una actualización primero")?;
    let bytes = update.download(|_, _| {}, || {}).await.map_err(err)?;
    *updates.0.lock().map_err(err)? = Some((update, Some(bytes)));
    status(&app, &app.state::<AppState>(), &updates)
}

fn blockers(state: &AppState, conn: &rusqlite::Connection) -> CmdResult<Vec<String>> {
    let mut reasons = Vec::new();
    if EXECUTIONS.load(Ordering::SeqCst) > 0 {
        reasons.push("comprobaciones o procesos externos en ejecución".into());
    }
    let runs: u32 = conn
        .query_row(
            "SELECT count(*) FROM task_runs WHERE ended_ms IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    if runs > 0 {
        reasons.push(format!("{runs} turnos o tareas en ejecución"));
    }
    if state.claude.running()
        || state.acp.running("opencode")
        || state.acp.running("agy")
        || state.acp.running("devin")
    {
        reasons.push("procesos de agentes abiertos".into());
    }
    if crate::cli::updates_running() {
        reasons.push("actualización de herramientas en curso".into());
    }
    let unsaved = crate::close_guard::GUARD.unsaved();
    if unsaved > 0 {
        reasons.push(format!("{unsaved} archivos sin guardar en el editor"));
    }
    if state.ptys.has_open()? {
        reasons.push("terminales abiertos".into());
    }
    if state.services.has_running()? {
        reasons.push("servicios locales en ejecución".into());
    }
    Ok(reasons)
}
#[tauri::command]
pub fn update_blockers(state: State<AppState>) -> CmdResult<Vec<String>> {
    blockers(&state, &*state.db.lock().map_err(err)?)
}
#[tauri::command]
pub async fn update_install(app: AppHandle, confirmed: bool) -> CmdResult<()> {
    if !confirmed {
        return Err("confirma la instalación y el reinicio".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let operation = app.state::<UpdateOperation>();
        let _operation = operation.enter()?;
        let _processes = PROCESS_GATE
            .try_lock()
            .map_err(|_| "espera a que termine el arranque de procesos")?;
        let state = app.state::<AppState>();
        let _publication = state
            .publication
            .try_lock()
            .map_err(|_| "hay una operación Git activa")?;
        let conn = state
            .db
            .try_lock()
            .map_err(|_| "espera a que termine la operación de datos en curso")?;
        let reasons = blockers(&state, &conn)?;
        if !reasons.is_empty() {
            return Err(format!("Instalación pospuesta. {}", reasons.join(" · ")));
        }
        // Mientras se instala, bloquea nuevas reservas de turnos y comandos (guard RAII ante panic).
        struct InstallingGuard(bool);
        impl Drop for InstallingGuard {
            fn drop(&mut self) {
                if self.0 {
                    INSTALLING.store(false, Ordering::SeqCst);
                }
            }
        }
        INSTALLING.store(true, Ordering::SeqCst);
        let mut installing_guard = InstallingGuard(true);
        let result = (|| {
            // H0 / HALL-135: verificar que el checkpoint WAL no quedó bloqueado (busy == 0)
            // y crear copia de seguridad coherente antes de instalar y reiniciar.
            let (busy, _log, _ckpt): (i64, i64, i64) = conn
                .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })
                .map_err(err)?;
            if busy != 0 {
                return Err("no se pudo vaciar el registro WAL antes de actualizar; reintenta sin actividad pendiente".into());
            }
            if let Ok(db_path) = conn.query_row(
                "SELECT file FROM pragma_database_list WHERE name = 'main'",
                [],
                |r| r.get::<_, String>(0),
            ) {
                let p = std::path::Path::new(&db_path);
                if !db_path.is_empty() && p.exists() {
                    crate::db::backup_database_snapshot(&conn, p, "pre-update").map_err(err)?;
                }
            }
            let updates = app.state::<Updates>();
            let slot = updates.0.lock().map_err(err)?;
            let (update, bytes) = slot.as_ref().ok_or("no hay actualización")?;
            update
                .install(bytes.as_ref().ok_or("descarga primero la actualización")?)
                .map_err(err)
        })();
        result?;
        // Instalación exitosa: mantener INSTALLING=true durante el reinicio y liberar cerrojos globales.
        installing_guard.0 = false;
        drop(conn);
        drop(_publication);
        drop(_processes);
        drop(_operation);
        app.restart()
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct SignedFixture {
        version: String,
        public_key: String,
        signature: String,
        payload: String,
    }

    fn updater_app(
        version: &str,
        key: &SignedFixture,
        alternate: Option<&SignedFixture>,
    ) -> tauri::App<tauri::test::MockRuntime> {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.package_info_mut().version = version.parse().unwrap();
        context.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({
                "pubkey": key.public_key,
                "rotationPubkeys": alternate.into_iter().map(|fixture| &fixture.public_key).collect::<Vec<_>>(),
                "requireSignedVersion": true,
                "dangerousInsecureTransportProtocol": true,
            }),
        );
        tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap()
    }

    fn serve_update(
        manifests: &[(&str, &SignedFixture)],
        package: Option<&str>,
    ) -> (reqwest::Url, std::thread::JoinHandle<()>) {
        use std::{io::{BufRead, BufReader, Write}, net::TcpListener, time::Duration};

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let artifact = format!("{base}/package");
        let mut responses: Vec<_> = manifests.iter().map(|(version, fixture)| {
            ("/manifest", serde_json::json!({
                "version": version,
                "url": artifact,
                "signature": fixture.signature,
            }).to_string())
        }).collect();
        if let Some(package) = package {
            responses.push(("/package", package.into()));
        }
        let server = std::thread::spawn(move || {
            for (path, body) in responses {
                let deadline = std::time::Instant::now() + Duration::from_secs(15);
                let mut stream = loop {
                    match listener.accept() {
                        Ok((stream, _)) => break stream,
                        Err(err) if err.kind() == std::io::ErrorKind::WouldBlock
                            && std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
                        Err(err) => panic!("No llegó la solicitud para {path}: {err}"),
                    }
                };
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert_eq!(line.split_whitespace().nth(1), Some(path));
                while !line.is_empty() && line != "\r\n" {
                    line.clear();
                    reader.read_line(&mut line).unwrap();
                }
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        (format!("{base}/manifest").parse().unwrap(), server)
    }

    #[test]
    fn updater_key_rotation_verifies_both_versions_with_the_real_plugin() {
        let fixtures: std::collections::BTreeMap<String, SignedFixture> =
            serde_json::from_str(include_str!("../tests/updater-rotation.json")).unwrap();
        let (bridge, rotated) = (&fixtures["bridge"], &fixtures["rotated"]);
        tauri::async_runtime::block_on(async {
            let legacy = updater_app("0.2.89", bridge, None);
            let overlap = updater_app(&bridge.version, bridge, Some(rotated));
            for (client, fixture, reads) in [(&legacy, bridge, 1), (&overlap, rotated, 2)] {
                let manifests = vec![(fixture.version.as_str(), fixture); reads];
                let (endpoint, server) = serve_update(&manifests, Some(&fixture.payload));
                let candidate = check_candidate(client.handle(), endpoint, true).await.unwrap().unwrap();
                assert_eq!(candidate.version, fixture.version);
                assert_eq!(candidate.download(|_, _| {}, || {}).await.unwrap(), fixture.payload.as_bytes());
                assert!(candidate.verify(b"tampered update bytes").is_err());
                server.join().unwrap();
            }

            let (endpoint, server) = serve_update(&[(&rotated.version, rotated)], None);
            let error = check_candidate(legacy.handle(), endpoint, true).await.err().unwrap();
            assert!(error.contains("clave de firma desconocida"));
            server.join().unwrap();

            let (endpoint, server) = serve_update(&[(&rotated.version, rotated), ("0.2.92", rotated)], None);
            let error = check_candidate(overlap.handle(), endpoint, true).await.err().unwrap();
            assert!(error.contains("manifiesto de actualización cambió"));
            server.join().unwrap();

            let wrong_version = [("0.2.92", rotated); 2];
            let (endpoint, server) = serve_update(&wrong_version, Some(&rotated.payload));
            let falsely_announced = check_candidate(overlap.handle(), endpoint, true).await.unwrap().unwrap();
            assert!(matches!(
                falsely_announced.download(|_, _| {}, || {}).await,
                Err(tauri_plugin_updater::Error::SignedVersionMismatch { .. })
            ));
            server.join().unwrap();

            let (endpoint, server) = serve_update(&[(&bridge.version, bridge)], None);
            assert!(check_candidate(overlap.handle(), endpoint, true).await.unwrap().is_none());
            server.join().unwrap();
        });
    }

    #[test]
    fn updater_channel_uses_the_compiled_generation() {
        let config = serde_json::json!({ "channelGeneration": 2 });
        assert_eq!(
            channel_endpoint(REPO, Some(&config), "development").unwrap().as_str(),
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/channel-development-v2/latest.json"
        );
        assert_eq!(
            channel_endpoint(REPO, None, "stable").unwrap().as_str(),
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/channel-stable/latest.json"
        );
        for value in [serde_json::json!(0), serde_json::json!(-1), serde_json::json!("2"), serde_json::Value::Null] {
            let config = serde_json::json!({ "channelGeneration": value });
            assert!(channel_endpoint(REPO, Some(&config), "stable").is_err());
        }
    }

    #[test]
    fn concurrent_operations_are_rejected_and_retry_is_possible() {
        let operation = UpdateOperation::default();
        let guard = operation.enter().unwrap();
        assert!(operation.enter().is_err());
        drop(guard);
        assert!(operation.enter().is_ok());
    }

    #[test]
    #[ignore = "requires signed release artifacts and the public key"]
    fn release_artifacts_verify() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        use minisign_verify::{PublicKey, Signature};
        let key = std::env::var("FILIGRANAS_UPDATER_PUBLIC_KEY").unwrap();
        let key = String::from_utf8(STANDARD.decode(key.trim()).unwrap()).unwrap();
        let key = PublicKey::decode(&key).unwrap();
        let dir = std::env::var("RELEASE_ARTIFACT_DIR").unwrap();
        let mut count = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|ext| ext != "sig") {
                continue;
            }
            let encoded = std::fs::read_to_string(&path).unwrap();
            let text = String::from_utf8(STANDARD.decode(encoded.trim()).unwrap()).unwrap();
            let signature = Signature::decode(&text).unwrap();
            let artifact = path.with_extension("");
            key.verify(&std::fs::read(artifact).unwrap(), &signature, true)
                .unwrap();
            assert_eq!(
                signature
                    .trusted_comment()
                    .split('\t')
                    .find_map(|field| field.strip_prefix("version:")),
                Some(env!("CARGO_PKG_VERSION"))
            );
            count += 1;
        }
        assert_eq!(count, 1, "exactly one signed updater artifact per platform");
    }

    #[test]
    fn rejects_untrusted_release_origins() {
        assert!(trusted_url(
            REPO,
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v0.2.40/app.tar.gz"
        ));
        for url in [
            "https://github.com/BilalGates/filigranas-ide/releases/download/v1.0.0/app.tar.gz",
            "http://github.com/BilalGates/filigranas-ide/releases/download/v1/a",
            "http://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a",
            "https://github.com/ProyectoGT/filigranas-ide-x/releases/download/v1/a",
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a?x=1",
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/../../evil",
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/%2e%2e/%2e%2e/evil",
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1\\..\\evil",
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/..",
            "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a\nb",
            "https://evil.test/app",
            "https://github.com/other/repo/releases/download/v1/a",
        ] {
            assert!(!trusted_url(REPO, url), "debe rechazar {url}");
        }
    }
}

/// RF-30 / CA-04: compuerta de instalación y orígenes (`docs/validacion-v41/escritorio-nucleo.md`).
#[cfg(test)]
#[path = "../tests/escritorio_nucleo_v41/updates.rs"]
mod escritorio_nucleo_v41;
