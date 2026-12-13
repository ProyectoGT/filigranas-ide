//! RF-22 / RF-29 / CA-08: emparejamiento, permisos por proyecto, leases y revocación a nivel
//! de base (`remote_pairing`). Submódulo de `remote_pairing::tests` vía `#[path]`: no toca
//! `lib.rs`. Cada caso usa una base en memoria o un directorio temporal propio.
use super::*;

const FP: &str = "huella-del-host";

struct Root(std::path::PathBuf);

impl Root {
    /// Carpeta de proyectos temporal con `demo` y `ajeno`, registrada como raíz del perfil.
    fn new(conn: &Connection) -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-rf22-{}", uuid::Uuid::new_v4()));
        for p in ["demo", "ajeno"] {
            std::fs::create_dir_all(dir.join(p)).unwrap();
        }
        db::set_setting(conn, "root", &crate::paths::to_string(&dir)).unwrap();
        Self(dir)
    }

    fn project(&self, conn: &Connection, name: &str) -> String {
        crate::workspace::project_path(conn, &crate::paths::to_string(&self.0.join(name))).unwrap()
    }
}

impl Drop for Root {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

fn device(conn: &mut Connection, host: &str, name: &str, now: i64) -> RemoteDevice {
    let invite = create_invite(conn, host, FP, now).unwrap();
    accept_invite(conn, &invite.code, FP, name, &format!("key-{name}"), now).unwrap()
}

#[test]
fn invite_expires_exactly_after_five_minutes_and_unknown_codes_are_rejected() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let host = db::host_id(&conn).unwrap();
    assert!(create_invite(&conn, "no-es-uuid", FP, 0).is_err());
    let edge = create_invite(&conn, &host, FP, 1_000).unwrap();
    assert_eq!(edge.expires_at, 1_000 + INVITE_TTL_SECS);
    accept_invite(&mut conn, &edge.code, FP, "Borde", "key-borde", 1_000 + INVITE_TTL_SECS).unwrap();
    let late = create_invite(&conn, &host, FP, 2_000).unwrap();
    assert!(accept_invite(&mut conn, &late.code, FP, "Tarde", "key-tarde", 2_000 + INVITE_TTL_SECS + 1).unwrap_err().starts_with("remote_invite_expired"));
    // Una invitación caducada no se consume: sigue sin servir, no pasa a `used`.
    assert!(accept_invite(&mut conn, &late.code, FP, "Tarde", "key-tarde", 2_000 + INVITE_TTL_SECS + 2).unwrap_err().starts_with("remote_invite_expired"));
    assert!(accept_invite(&mut conn, "flg-inventado", FP, "X", "key-x", 2_001).unwrap_err().starts_with("remote_invite_invalid"));
    let blank = create_invite(&conn, &host, FP, 3_000).unwrap();
    assert!(accept_invite(&mut conn, &blank.code, FP, " ", "key-y", 3_000).is_err());
    assert!(verify_device(&conn, "key-desconocida", 3_000).unwrap_err().starts_with("remote_auth_denied"));
}

#[test]
fn repairing_a_revoked_key_starts_without_projects_or_leases() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let host = db::host_id(&conn).unwrap();
    let mac = device(&mut conn, &host, "Mac", 1_000);
    grant_device_project(&conn, mac.id, "/r/demo", "control", 1_001).unwrap();
    acquire_lease(&mut conn, &host, &resource_key("/r/demo", "terminal", "1"), mac.id, 1_002).unwrap();
    revoke_device(&mut conn, mac.id, 1_003).unwrap();
    assert!(revoke_device(&mut conn, 999, 1_003).is_err(), "revocar lo inexistente no finge éxito");
    let again = device(&mut conn, &host, "Mac", 1_004);
    assert_eq!(again.id, mac.id);
    verify_device(&conn, "key-Mac", 1_005).unwrap();
    assert!(list_device_projects(&conn, mac.id).unwrap().is_empty());
    assert_eq!(current_lease(&conn, &host, &resource_key("/r/demo", "terminal", "1"), 1_005).unwrap(), None);
}

#[test]
fn project_revoke_isolates_device_and_project_and_frees_only_that_lease() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let host = db::host_id(&conn).unwrap();
    let (mac, pc) = (device(&mut conn, &host, "Mac", 1_000), device(&mut conn, &host, "PC", 1_000));
    assert!(grant_device_project(&conn, mac.id, "/r/demo", "admin", 1_001).is_err());
    assert!(grant_device_project(&conn, mac.id, "  ", "read", 1_001).is_err());
    for (d, p) in [(mac.id, "/r/demo"), (mac.id, "/r/demo-2"), (pc.id, "/r/demo")] {
        grant_device_project(&conn, d, p, "control", 1_001).unwrap();
    }
    let (demo, demo2) = (resource_key("/r/demo", "terminal", "1"), resource_key("/r/demo-2", "terminal", "1"));
    acquire_lease(&mut conn, &host, &demo, mac.id, 1_002).unwrap();
    acquire_lease(&mut conn, &host, &demo2, mac.id, 1_002).unwrap();
    revoke_device_project(&conn, mac.id, "/r/demo").unwrap();
    assert_eq!(device_project_role(&conn, mac.id, "/r/demo").unwrap(), None);
    // `/r/demo-2` empieza igual que `/r/demo`, pero es otro proyecto: conserva rol y lease.
    assert_eq!(device_project_role(&conn, mac.id, "/r/demo-2").unwrap().as_deref(), Some("control"));
    assert_eq!(current_lease(&conn, &host, &demo2, 1_003).unwrap().map(|l| l.0), Some(mac.id));
    assert_eq!(device_project_role(&conn, pc.id, "/r/demo").unwrap().as_deref(), Some("control"));
    acquire_lease(&mut conn, &host, &demo, pc.id, 1_003).unwrap();
    assert!(enqueue_remote_command(&conn, mac.id, &host, "/r/demo", "terminal", "1", "write", "{}", Some("clave-mac-1"), 1_004)
        .unwrap_err().starts_with("remote_project_forbidden"));
}

/// Defecto RF-22: `remote_project_grant` guarda la ruta normalizada, pero la revocación borraba
/// solo la cadena recibida. Con otra grafía del mismo proyecto (barra final, `.`) devolvía `Ok`
/// y el equipo conservaba el acceso.
#[test]
fn project_revoke_matches_the_normalized_project_path() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let root = Root::new(&conn);
    let host = db::host_id(&conn).unwrap();
    let mac = device(&mut conn, &host, "Mac", 1_000);
    let (demo, ajeno) = (root.project(&conn, "demo"), root.project(&conn, "ajeno"));
    grant_device_project(&conn, mac.id, &demo, "control", 1_001).unwrap();
    grant_device_project(&conn, mac.id, &ajeno, "read", 1_001).unwrap();
    let key = resource_key(&demo, "terminal", "7");
    acquire_lease(&mut conn, &host, &key, mac.id, 1_002).unwrap();

    revoke_device_project(&conn, mac.id, &format!("{demo}/")).unwrap();
    assert_eq!(device_project_role(&conn, mac.id, &demo).unwrap(), None, "la revocación no surtió efecto");
    assert_eq!(current_lease(&conn, &host, &key, 1_003).unwrap(), None);
    assert_eq!(device_project_role(&conn, mac.id, &ajeno).unwrap().as_deref(), Some("read"));

    // Un proyecto ya borrado del disco también se puede revocar por su ruta guardada.
    std::fs::remove_dir_all(root.0.join("ajeno")).unwrap();
    revoke_device_project(&conn, mac.id, &ajeno).unwrap();
    assert!(list_device_projects(&conn, mac.id).unwrap().is_empty());
}

/// Defecto RF-22: el lease solo se fechaba al adquirirlo. Un titular que seguía escribiendo
/// lo perdía a los 60 s (`remote_lease_required`/`remote_lease_lost`) y otro equipo podía
/// quitárselo en plena sesión. Ahora cada orden aceptada del titular lo renueva.
#[test]
fn writer_lease_is_renewed_by_use_and_expires_only_when_idle() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let host = db::host_id(&conn).unwrap();
    let (mac, pc) = (device(&mut conn, &host, "Mac", 1_000), device(&mut conn, &host, "PC", 1_000));
    for d in [mac.id, pc.id] {
        grant_device_project(&conn, d, "/r/demo", "control", 1_000).unwrap();
    }
    let key = resource_key("/r/demo", "terminal", "3");
    let lease = acquire_lease(&mut conn, &host, &key, mac.id, 1_000).unwrap();
    let write = |conn: &Connection, n: i64, now: i64| enqueue_remote_command(conn, mac.id, &host, "/r/demo", "terminal", "3", "write", "{}", Some(&format!("escribe-{n:04}")), now);
    for (n, now) in [(1, 1_040), (2, 1_080), (3, 1_120)] {
        write(&conn, n, now).unwrap();
        assert_eq!(current_lease(&conn, &host, &key, now + LEASE_TTL_SECS).unwrap(), Some((mac.id, lease.generation)), "en uso a {now}");
    }
    assert!(acquire_lease(&mut conn, &host, &key, pc.id, 1_150).unwrap_err().starts_with("remote_lease_busy"));
    // Repetir una orden ya conocida (reintento por acuse perdido) no es uso nuevo.
    write(&conn, 3, 1_170).unwrap();
    // Sin uso, caduca y el otro equipo lo toma con una generación nueva.
    let taken = acquire_lease(&mut conn, &host, &key, pc.id, 1_120 + LEASE_TTL_SECS + 1).unwrap();
    assert_eq!(taken.generation, lease.generation + 1);
    assert!(write(&conn, 4, 1_190).unwrap_err().starts_with("remote_lease_busy"));
}
