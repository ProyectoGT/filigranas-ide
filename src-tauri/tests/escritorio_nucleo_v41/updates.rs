//! RF-30 / CA-04: compuerta de instalación, reentrada y orígenes de confianza,
//! sin ejecutar red ni el actualizador real.
//!
//! `update_check`, `update_download` e `update_install` requieren `AppHandle`
//! y artefactos firmados; la comprobación de canal y la firma minisign quedan
//! N/V (`docs/validacion-v41/escritorio-nucleo.md`). Aquí se prueba la lógica
//! residencial: `blockers`, el cerrojo `UpdateOperation`, la cuenta `Execution`
//! y la validación de orígenes.

use std::path::{Path, PathBuf};

use super::*;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-nucleo-updates-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

/// `AppState` real sobre una base temporal; gemela del helper de `files`
/// (solo son distintos módulos de prueba).
fn app_state(dir: &Path) -> crate::AppState {
    let conn = crate::db::open(&dir.join("profile.db")).unwrap();
    let permissions = crate::autoapprove::Modes::load(&conn);
    crate::AppState {
        _profile_lock: std::fs::File::create(dir.join("filigranas.lock")).unwrap(),
        db: std::sync::Mutex::new(conn),
        db_read: crate::db::DbReadPool::new(dir.join("profile.db"), 1),
        watcher: std::sync::Mutex::new(None),
        project_watcher: std::sync::Mutex::new(None),
        ptys: Default::default(),
        services: Default::default(),
        github_login: Default::default(),
        codex: Default::default(),
        claude: Default::default(),
        acp: Default::default(),
        tracker: Default::default(),
        publication: Default::default(),
        approvals: Default::default(),
        permissions,
        sysmon: Default::default(),
        jev_gate: Default::default(),
        flow_dispatch: Default::default(),
        chat_gate: Default::default(),
    }
}

/// Toca estado global (`GUARD`, `EXECUTIONS`, `INSTALLING`): un único caso
/// secuencial para no competir con el resto de la suite.
#[test]
fn install_gate_reports_blockers_and_rejects_executions_while_installing() {
    let dir = temp_dir("gate");
    let state = app_state(&dir);
    {
        let conn = state.db.lock().unwrap();
        // Perfil recién creado: sin turnos, procesos, terminales ni pendientes.
        assert!(blockers(&state, &conn).unwrap().is_empty(), "el estado inicial no debe bloquear nada");

        // Un turno activo (task_runs con ended_ms nulo) bloquea la instalación.
        conn.execute(
            "INSERT INTO task_runs(scope, project, provider, started_ms, retry)
             VALUES ('s1', '/p', 'codex', 0, 0)",
            [],
        )
        .unwrap();
        let reasons = blockers(&state, &conn).unwrap();
        assert!(reasons.iter().any(|r| r.contains("turnos o tareas")), "motivos: {reasons:?}");

        // Editor con archivos sin guardar: el guardián de cierre participa.
        crate::close_guard::GUARD.set_unsaved(2);
        let reasons = blockers(&state, &conn).unwrap();
        assert!(reasons.iter().any(|r| r.contains("2 archivos sin guardar")), "motivos: {reasons:?}");
        assert_eq!(reasons.len(), 2, "turno activo + pendientes del editor: {reasons:?}");
        crate::close_guard::GUARD.set_unsaved(0);

        // Una ejecución externa activa (codex/antigravity/p5) cuenta como bloqueo
        // y se libera al terminar.
        let execution = Execution::enter().unwrap();
        let reasons = blockers(&state, &conn).unwrap();
        assert!(
            reasons.iter().any(|r| r.contains("comprobaciones o procesos externos")),
            "motivos: {reasons:?}"
        );
        drop(execution);

        conn.execute("UPDATE task_runs SET ended_ms = 1", []).unwrap();
        assert!(blockers(&state, &conn).unwrap().is_empty(), "al terminar el trabajo el motivo desaparece");

        // Instalación en curso: no se admiten ejecuciones nuevas y el rechazo
        // es explícito y saneado.
        INSTALLING.store(true, Ordering::SeqCst);
        assert_eq!(Execution::enter().err(), Some("instalando actualización"));
        INSTALLING.store(false, Ordering::SeqCst);
        assert!(Execution::enter().is_ok(), "tras la instalación el flujo se reanuda");
    }

    // Reentrada de la operación de actualización: una sola a la vez, con
    // reintento tras liberar.
    let operation = UpdateOperation::default();
    let guard = operation.enter().unwrap();
    assert!(operation.enter().is_err());
    drop(guard);
    assert!(operation.enter().is_ok());

    // Windows no permite borrar archivos abiertos: la base y el cerrojo viven
    // dentro de `dir`, así que el estado cae antes de limpiar.
    drop(state);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn trusted_origins_reject_encoded_and_control_tricks() {
    assert!(trusted_url(
        REPO,
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1.2.3/app.tar.gz"
    ));
    for url in [
        // Identidad de usuario o fragmento/consulta para desviar la petición.
        "https://user@github.com/ProyectoGT/filigranas-ide/releases/download/v1/a",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a?sig=x",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a#frag",
        // Mayúsculas no coinciden con el origen confiable (falla cerrado).
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/V1/a",
        // Controles y espacios.
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a b",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a\rb",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a\u{7f}",
        // Travesías en claro, con barra invertida y codificadas (minúsculas y mayúsculas).
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a/../b",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/..",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/x\\..\\y",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a%2F..%2F..",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/a%2f%2e%2e",
        "https://github.com/ProyectoGT/filigranas-ide/releases/download/v1/%2E%2E/x",
    ] {
        assert!(!trusted_url(REPO, url), "debe rechazar {url:?}");
    }
}
