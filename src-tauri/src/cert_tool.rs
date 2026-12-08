//! Utilidad de ensayo de H4: credenciales por terminal y guiones sobre la app real.
//! Solo existe en compilaciones de depuración con la feature `cert-tool`, y solo acepta el
//! identificador `com.filigranas.ide.cert`: nunca puede abrir el perfil del usuario.
//! Es el mismo binario que la app para que el llavero de macOS le deje leer lo guardado.
use std::{
    io::{BufRead, IsTerminal, Write},
    path::PathBuf,
    time::Duration,
};

use rusqlite::Connection;
use tauri::{Listener, Manager};

use crate::{cloudflare, db, coolify, err, integrations::secrets, CmdResult};

const IDENTIFIER: &str = "com.filigranas.ide.cert";
const CONNECTIONS: &str = "cert.cloudflare_connections";

/// `true`: la orden terminó y la app no debe arrancar.
pub fn before_run(context: &tauri::Context) -> bool {
    if context.config().identifier != IDENTIFIER {
        eprintln!("cert_tool: solo se admite el perfil aislado {IDENTIFIER}");
        std::process::exit(2);
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    // La app de ensayo nunca arranca sin apagar antes la autoactualización de las CLI.
    let opens_app = matches!(args[..], [] | ["guion", ..]);
    match run(if opens_app { &["preparar"] } else { &args }) {
        Ok(_) if opens_app => return false,
        Ok(text) => println!("{text}"),
        Err(error) => {
            eprintln!("cert_tool: {error}");
            std::process::exit(1)
        }
    }
    true
}

fn profile() -> CmdResult<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let base = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"));
    Ok(base.ok_or("no se encontró la carpeta de datos")?.join(IDENTIFIER))
}

fn connections(conn: &Connection) -> CmdResult<Vec<String>> {
    Ok(db::get_setting(conn, CONNECTIONS).map_err(err)?.unwrap_or_default().split_whitespace().map(str::to_owned).collect())
}

/// El llavero es común a todos los perfiles: los nombres de ensayo no pueden coincidir con los reales.
fn own_id(id: &str) -> CmdResult<&str> {
    if id.len() > 5 && id.len() <= 40 && id.starts_with("cert-") && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        Ok(id)
    } else {
        Err("el identificador debe empezar por cert- y usar letras, números o guiones".into())
    }
}

fn run(args: &[&str]) -> CmdResult<String> {
    let dir = profile()?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let lock = crate::lock_profile(&dir).map_err(err)?;
    let conn = db::open(&dir.join("filigranas.db")).map_err(err)?;
    match args {
        ["preparar"] => {
            db::set_setting(&conn, "cli_auto_update", "0").map_err(err)?;
            Ok("Perfil de ensayo preparado.".into())
        }
        ["coolify", id, url] => {
            let id = own_id(id)?;
            // Valida la dirección antes de pedir el token.
            coolify::validate_coolify_url(url)?;
            let input = serde_json::json!({ "instanceId": id, "name": id, "endpointUrl": url, "apiToken": hidden("Token de Coolify")? });
            coolify::save_instance(&conn, serde_json::from_value(input).map_err(err)?)?;
            Ok(format!("Guardado en el llavero: Filigranas IDE/coolify/inst-{id}"))
        }
        ["cloudflare", id] => {
            let id = own_id(id)?;
            let token = hidden("Token de Cloudflare")?;
            let mut known = connections(&conn)?;
            if !known.iter().any(|k| k == id) {
                known.push(id.into());
            }
            // Antes de guardar el token: `borrar` siempre sabrá qué retirar.
            db::set_setting(&conn, CONNECTIONS, &known.join(" ")).map_err(err)?;
            cloudflare::cloudflare_connection_import(id.into(), token)?;
            Ok(format!("Guardado en el llavero: Filigranas IDE/cloudflare/{id}"))
        }
        ["borrar"] => {
            for instance in coolify::list_instances(&conn)? {
                secrets::delete("coolify", &instance.secret_ref)?;
            }
            let refs: Vec<String> = {
                let mut stmt = conn.prepare("SELECT secret_ref FROM coolify_env_refs WHERE secret_ref IS NOT NULL").map_err(err)?;
                let rows = stmt.query_map([], |r| r.get(0)).map_err(err)?;
                rows.collect::<Result<_, _>>().map_err(err)?
            };
            for name in refs {
                secrets::delete("coolify", &name)?;
            }
            for id in connections(&conn)? {
                secrets::delete("cloudflare", own_id(&id)?)?;
            }
            secrets::delete("remote", &db::host_id(&conn).map_err(err)?)?;
            drop((conn, lock));
            std::fs::remove_dir_all(&dir).map_err(err)?;
            Ok("Credenciales y perfil de ensayo borrados. Revoca también los tokens en el proveedor.".into())
        }
        _ => Err("uso: preparar | coolify <cert-id> <url> | cloudflare <cert-id> | borrar | guion <archivo.js>".into()),
    }
}

/// Lee sin eco. Exige un terminal: el token no puede llegar por argumentos, entorno ni tubería.
fn hidden(label: &str) -> CmdResult<String> {
    let stdin = std::io::stdin();
    if !stdin.is_terminal() {
        return Err("abre un terminal interactivo para escribir el token".into());
    }
    let echo = Echo::off()?;
    print!("{label} (no se muestra): ");
    std::io::stdout().flush().map_err(err)?;
    let mut line = String::new();
    let read = stdin.lock().read_line(&mut line);
    drop(echo);
    println!();
    read.map_err(err)?;
    Ok(line.trim().to_owned())
}

#[cfg(unix)]
struct Echo(libc::termios);

#[cfg(unix)]
impl Echo {
    fn off() -> CmdResult<Self> {
        // `tcgetattr` rellena la estructura antes de que se lea.
        unsafe {
            let mut mode: libc::termios = std::mem::zeroed();
            if libc::tcgetattr(0, &mut mode) != 0 {
                return Err("no se pudo ocultar la entrada".into());
            }
            let previous = mode;
            mode.c_lflag &= !libc::ECHO;
            if libc::tcsetattr(0, libc::TCSAFLUSH, &mode) != 0 {
                return Err("no se pudo ocultar la entrada".into());
            }
            Ok(Self(previous))
        }
    }
}

#[cfg(unix)]
impl Drop for Echo {
    fn drop(&mut self) {
        unsafe { libc::tcsetattr(0, libc::TCSANOW, &self.0); }
    }
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GetStdHandle(id: u32) -> *mut std::ffi::c_void;
    fn GetConsoleMode(handle: *mut std::ffi::c_void, mode: *mut u32) -> i32;
    fn SetConsoleMode(handle: *mut std::ffi::c_void, mode: u32) -> i32;
}

#[cfg(windows)]
const STD_INPUT: u32 = -10i32 as u32;

#[cfg(windows)]
struct Echo(u32);

#[cfg(windows)]
impl Echo {
    fn off() -> CmdResult<Self> {
        const ENABLE_ECHO_INPUT: u32 = 4;
        let mut mode = 0;
        unsafe {
            let input = GetStdHandle(STD_INPUT);
            if GetConsoleMode(input, &mut mode) == 0 || SetConsoleMode(input, mode & !ENABLE_ECHO_INPUT) == 0 {
                return Err("no se pudo ocultar la entrada".into());
            }
        }
        Ok(Self(mode))
    }
}

#[cfg(windows)]
impl Drop for Echo {
    fn drop(&mut self) {
        unsafe { SetConsoleMode(GetStdHandle(STD_INPUT), self.0); }
    }
}

/// `guion <archivo.js> [config.json]`: ejecuta el guion en la ventana principal con `inv`, `sleep`
/// y `config`, escribe su resultado y sale. No relanza un guion que ya empezó.
pub fn start(app: &tauri::AppHandle) {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) != Some("guion") {
        return;
    }
    let read = |i: usize| args.get(i).map(|p| std::fs::read_to_string(p).unwrap_or_else(|e| panic!("{p}: {e}")));
    let script = read(1).expect("falta el guion");
    let config: serde_json::Value = read(2).map_or(serde_json::Value::Null, |c| serde_json::from_str(&c).expect("config.json no válido"));
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let started = tx.clone();
    app.listen_any("cert-started", move |_| { let _ = started.send(String::new()); });
    app.listen_any("cert-result", move |event| { let _ = tx.send(event.payload().to_owned()); });
    let code = format!(
        "if(!window.__cert&&window.__TAURI_INTERNALS__&&document.readyState==='complete'){{window.__cert=1;(async()=>{{
        const inv=window.__TAURI_INTERNALS__.invoke,sleep=ms=>new Promise(r=>setTimeout(r,ms)),emit=(event,payload)=>inv('plugin:event|emit',{{event,payload}}),config={config};
        await sleep(6000);await emit('cert-started',null);
        try{{await emit('cert-result',{{ok:true,value:await(async()=>{{{script}\n}})()}})}}catch(e){{await emit('cert-result',{{ok:false,error:String(e?.message??e)}})}}}})()}}"
    );
    let app = app.clone();
    std::thread::spawn(move || {
        let mut result = r#"{"ok":false,"error":"la ventana no cargó"}"#.to_owned();
        for _ in 0..120 {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(&code);
            }
            if rx.recv_timeout(Duration::from_secs(1)).is_ok() {
                result = rx.recv_timeout(Duration::from_secs(3600)).unwrap_or_else(|_| r#"{"ok":false,"error":"sin respuesta"}"#.into());
                break;
            }
        }
        println!("CERT_RESULT {result}");
        let ok = serde_json::from_str::<serde_json::Value>(&result).is_ok_and(|v| v["ok"] == true);
        app.exit(i32::from(!ok));
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Read, sync::{Arc, Mutex}, time::Instant};

    /// Teclea `secret` en un pseudoterminal real y devuelve lo que se ve en pantalla.
    fn type_secret(args: &[&str], secret: &str) -> String {
        let bin = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/debug").join(if cfg!(windows) { "filigranas.exe" } else { "filigranas" });
        let pty = portable_pty::native_pty_system().openpty(portable_pty::PtySize { rows: 30, cols: 200, ..Default::default() }).unwrap();
        let mut cmd = portable_pty::CommandBuilder::new(bin);
        cmd.args(args);
        let mut child = pty.slave.spawn_command(cmd).unwrap();
        drop(pty.slave);
        let (mut reader, mut writer) = (pty.master.try_clone_reader().unwrap(), pty.master.take_writer().unwrap());
        let screen = Arc::new(Mutex::new(Vec::new()));
        let seen = screen.clone();
        std::thread::spawn(move || {
            let mut buffer = [0; 1024];
            while let Ok(n @ 1..) = reader.read(&mut buffer) { seen.lock().unwrap().extend_from_slice(&buffer[..n]); }
        });
        let text = || String::from_utf8_lossy(&screen.lock().unwrap()).into_owned();
        // ConPTY pregunta la posición del cursor y espera la respuesta.
        if cfg!(windows) { writer.write_all(b"\x1b[1;1R").unwrap(); }
        let start = Instant::now();
        while !text().contains("no se muestra") { assert!(start.elapsed() < Duration::from_secs(20), "{}", text()); std::thread::sleep(Duration::from_millis(50)); }
        writer.write_all(format!("{secret}\r").as_bytes()).unwrap();
        while child.try_wait().unwrap().is_none() { assert!(start.elapsed() < Duration::from_secs(40), "{}", text()); std::thread::sleep(Duration::from_millis(50)); }
        std::thread::sleep(Duration::from_millis(300));
        text()
    }

    /// Tras `ensayo.mjs preparar`. Usa el llavero real con valores sintéticos; `borrar` los retira.
    #[test]
    #[ignore = "usa el binario de ensayo y el llavero real"]
    fn hidden_tokens_reach_only_the_os_vault() {
        use crate::jev::credential::read_service;
        for (args, secret, service) in [
            (&["coolify", "cert-demo", "http://127.0.0.1:9"][..], "synthetic-dk-777", "Filigranas IDE/coolify/inst-cert-demo"),
            (&["cloudflare", "cert-demo"][..], "synthetic-cf-888", "Filigranas IDE/cloudflare/cert-demo"),
        ] {
            let screen = type_secret(args, secret);
            assert!(screen.contains("Guardado en el llavero") && !screen.contains(secret), "{screen}");
            // En macOS solo el binario que la creó puede leerla sin diálogo.
            if cfg!(windows) { assert_eq!(read_service(service).as_deref(), Some(secret)); }
            for file in std::fs::read_dir(profile().unwrap()).unwrap().flatten().filter(|f| f.path().is_file()) {
                let bytes = std::fs::read(file.path()).unwrap_or_default();
                assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()), "{:?}", file.file_name());
            }
        }
        println!("HIDDEN_INPUT ok os={}", std::env::consts::OS);
    }
}
