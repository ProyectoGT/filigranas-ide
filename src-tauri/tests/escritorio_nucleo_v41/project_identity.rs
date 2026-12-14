//! RF-02 / CA-04 / CA-08: identidad lógica de proyectos y aislamiento A/B.
//!
//! Ejercita `register`, `resolve` y `authorized_id_for_path` con bases y
//! carpetas temporales aisladas; los comandos con `AppHandle`
//! (`workspace_context_identity`) quedan N/V
//! (`docs/validacion-v41/escritorio-nucleo.md`).

use std::path::PathBuf;

use super::*;

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("filigranas-nucleo-id-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        Self(crate::paths::canonical(&root).unwrap())
    }
    fn path(&self, name: &str) -> String {
        crate::paths::to_string(&self.0.join(name))
    }
    fn repo(&self, name: &str) -> String {
        std::fs::create_dir_all(self.0.join(name).join(".git")).unwrap();
        self.path(name)
    }
    fn connection(&self) -> Connection {
        let conn = db::open(&self.0.join("profile.db")).unwrap();
        db::set_setting(&conn, "root", &crate::paths::to_string(&self.0)).unwrap();
        db::host_id(&conn).unwrap();
        conn
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn reason(result: ContextResolution) -> String {
    match result {
        ContextResolution::Unavailable { reason } => reason,
        other => panic!("se esperaba no disponible: {other:?}"),
    }
}

fn available_path(result: ContextResolution) -> String {
    match result {
        ContextResolution::Available { project_path, .. } => project_path,
        other => panic!("se esperaba disponible: {other:?}"),
    }
}

fn work(id: i64) -> ContextKey {
    ContextKey::Work { work_id: id.to_string() }
}

#[test]
fn work_contexts_cannot_cross_projects_and_rejections_never_write() {
    let f = Fixture::new();
    let a = f.repo("a");
    let b = f.repo("b");
    let conn = f.connection();
    let ia = register(&conn, &a).unwrap();
    let ib = register(&conn, &b).unwrap();
    let h = db::get_setting(&conn, "runtime.host-id").unwrap().unwrap();
    conn.execute(
        "INSERT INTO work_sessions(id, project, project_id, objective, branch)
         VALUES (1, ?1, ?2, 'o', 'feat/a')",
        params![a, ia],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO work_sessions(id, project, project_id, objective, branch)
         VALUES (2, ?1, ?2, 'o', 'feat/b')",
        params![b, ib],
    )
    .unwrap();

    let changes = conn.total_changes();
    // Cada proyecto resuelve su propio trabajo.
    assert_eq!(available_path(resolve(&conn, &h, &ia, work(1)).unwrap()), a);
    assert_eq!(available_path(resolve(&conn, &h, &ib, work(2)).unwrap()), b);
    // El trabajo de A no sirve contra la identidad de B y viceversa (aislamiento A/B).
    assert_eq!(reason(resolve(&conn, &h, &ib, work(1)).unwrap()), "context_mismatch");
    assert_eq!(reason(resolve(&conn, &h, &ia, work(2)).unwrap()), "context_mismatch");
    // Un host ajeno no puede usar ninguna identidad.
    assert_eq!(
        reason(resolve(&conn, &uuid::Uuid::new_v4().to_string(), &ia, work(1)).unwrap()),
        "host_mismatch"
    );
    // Ninguna de las rutas de rechazo escribió en la base.
    assert_eq!(conn.total_changes(), changes);
}

#[test]
fn registration_is_idempotent_per_path_and_divergent_per_project() {
    let f = Fixture::new();
    let a = f.repo("a");
    let b = f.repo("b");
    let conn = f.connection();

    let first = register(&conn, &a).unwrap();
    assert_eq!(register(&conn, &a).unwrap(), first, "registrar dos veces no cambia la identidad");
    let other = register(&conn, &b).unwrap();
    assert_ne!(first, other, "proyectos distintos, identidades distintas");

    // Un camino inexistente puede quedar registrado por metadatos, pero
    // registrarlo no crea la carpeta ni lo vuelve autorizable.
    let ghost = f.path("fantasma");
    let ghost_id = register(&conn, &ghost).unwrap();
    assert!(!f.0.join("fantasma").exists(), "registrar no crea recursos");
    let h = db::get_setting(&conn, "runtime.host-id").unwrap().unwrap();
    assert_eq!(
        reason(resolve(&conn, &h, &ghost_id, ContextKey::General {}).unwrap()),
        "project_path_unavailable"
    );
    assert!(authorized_id_for_path(&conn, &ghost).is_err(), "sin repositorio no hay identidad autorizada");
    assert_eq!(authorized_id_for_path(&conn, &a).unwrap(), first);
}

#[test]
fn identity_stays_anchored_to_the_registered_path_string() {
    let f = Fixture::new();
    let a = f.repo("a");
    let conn = f.connection();
    let first = register(&conn, &a).unwrap();

    // Reabrir con la misma cadena recupera la misma identidad; una cadena
    // distinta (barra final) es otra identidad y no reasigna la existente.
    assert_eq!(register(&conn, &a).unwrap(), first);
    assert_ne!(register(&conn, &format!("{a}/")).unwrap(), first);
    // Ninguna operación tocó las carpetas del proyecto.
    assert!(f.0.join("a/.git").is_dir());
}
