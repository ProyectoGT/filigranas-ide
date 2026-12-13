//! B-05 y RF-24 / CA-08 sobre Coolify: el mutex SQLite queda libre mientras dura el HTTP,
//! el kill switch se revalida después de la red y las aprobaciones son de un uso y de un destino.

use super::*;
use std::sync::Mutex;

#[path = "servidor.rs"]
pub(crate) mod servidor;
use servidor::{arrancar, paso};

const APP_A: &str = "app0uuid0000000000000001";
const APP_B: &str = "app0uuid0000000000000002";
const UUID: &str = "dpl0uuid0000000000000001";
const SHA: &str = "0123456789abcdef0123456789abcdef01234567";
const FINISHED: &str = include_str!("../fixtures/coolify/v4.7.10/deployment-finished.json");
const CANCELLED: &str = include_str!("../fixtures/coolify/v4.7.10/cancel-200.json");

fn link(conn: &Connection, project: &str, env: &str, app: &str, url: &str) -> CoolifyLink {
    save_link(conn, project, LinkCoolifyInput {
        project: project.into(),
        environment: env.into(),
        app_id: app.into(),
        endpoint_url: url.into(),
        auto_deploy_detected: Some(false),
        ..Default::default()
    })
    .unwrap()
}

/// Despliegue `running` ya aceptado por Coolify con su `deployment_uuid`.
fn running(conn: &Connection, link_id: i64) -> i64 {
    let d = plan_deploy(conn, link_id, SHA, None, None).unwrap();
    conn.execute("UPDATE coolify_deployments SET status='running', provider_deployment_id=?2 WHERE id=?1", params![d.id, UUID]).unwrap();
    d.id
}

fn status(db: &Mutex<Connection>, id: i64) -> String {
    read_deployment(&db.try_lock().expect("SQLite libre"), id).unwrap().status
}

#[test]
fn b05_verificar_libera_sqlite_durante_el_http_y_revalida_el_kill_switch_al_volver() {
    let srv = arrancar(vec![
        paso(true, 200, FINISHED), paso(false, 200, "{}"), // 1.ª verificación: retenida
        paso(false, 200, FINISHED), paso(false, 200, "{}"), // 2.ª verificación: control positivo
    ]);
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let l = link(&conn, "/repo/b05-verify", "staging", APP_A, &srv.url);
    let id = running(&conn, l.id);
    let health = format!("{}/health", srv.url);
    let db = Mutex::new(conn);
    std::thread::scope(|s| {
        let h = s.spawn(|| verify_flow(&Context::new(&db, None), &Live, id, Some("tok"), Some(&health)));
        assert!(srv.llegada().starts_with("GET /api/v1/deployments/"));
        {
            // Con la petición en vuelo, otra operación lee y activa el kill switch sin esperar.
            let c = db.try_lock().expect("B-05: la espera HTTP no puede retener el mutex SQLite");
            assert_eq!(read_deployment(&c, id).unwrap().status, "running");
            automation::set_global_paused(&c, true).unwrap();
        }
        srv.liberar();
        let e = h.join().unwrap().unwrap_err();
        assert!(e.starts_with("coolify_kill_switch_active"), "{e}");
    });
    assert_eq!(status(&db, id), "running", "un kill switch activado en vuelo impide afirmar verified");

    automation::set_global_paused(&db.lock().unwrap(), false).unwrap();
    let ok = verify_flow(&Context::new(&db, None), &Live, id, Some("tok"), Some(&health)).unwrap();
    assert_eq!(ok.status, "verified", "el mismo flujo verifica cuando nada lo bloquea");
    assert_eq!(srv.terminar().len(), 4);
}

#[test]
fn b05_cancelar_en_coolify_deja_sqlite_libre_y_la_revocacion_global_no_pierde_el_estado_en_vuelo() {
    let srv = arrancar(vec![paso(true, 200, CANCELLED)]);
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let l = link(&conn, "/repo/b05-cancel", "staging", APP_A, &srv.url);
    let id = running(&conn, l.id);
    let planned = {
        // Otro despliegue aún no enviado (otro SHA): la revocación sí lo detiene.
        plan_deploy(&conn, l.id, "abcdef1234567", None, None).unwrap().id
    };
    let db = Mutex::new(conn);
    std::thread::scope(|s| {
        let h = s.spawn(|| cancel_flow(&Context::new(&db, None), &Live, id, Some("tok")));
        assert!(srv.llegada().starts_with(&format!("POST /api/v1/deployments/{UUID}/cancel")));
        {
            let c = db.try_lock().expect("B-05: la cancelación remota no retiene SQLite");
            assert_eq!(list_deployments(&c, l.id, 10).unwrap().len(), 2);
            assert_eq!(revoke_and_stop(&c, "parada del usuario").unwrap(), 1, "solo se detiene lo no enviado");
        }
        srv.liberar();
        assert_eq!(h.join().unwrap().unwrap().status, "cancelled");
    });
    assert_eq!(status(&db, planned), "cancelled");
    srv.terminar();
}

#[test]
fn b05_cancelar_un_planned_no_hace_red() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    // Puerto 9 (discard): si hubiera red, fallaría la conexión y el estado no sería cancelled.
    let l = link(&conn, "/repo/b05-local", "staging", APP_A, "http://127.0.0.1:9");
    let d = plan_deploy(&conn, l.id, SHA, None, None).unwrap();
    let db = Mutex::new(conn);
    struct SinRed;
    impl Transport for SinRed {
        fn get(&self, _: &str, _: &str) -> Result<(u16, String), String> { panic!("sin HTTP") }
        fn post(&self, _: &str, _: &str, _: &str) -> Result<(u16, String), String> { panic!("sin HTTP") }
        fn health(&self, _: &str) -> Result<u16, String> { panic!("sin HTTP") }
    }
    assert_eq!(cancel_flow(&Context::new(&db, None), &SinRed, d.id, None).unwrap().status, "cancelled");
}

#[test]
fn rf24_produccion_exige_aprobacion_de_un_uso_atada_a_destino_accion_y_sha() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let a = link(&conn, "/repo/rf24-a", "production", APP_A, "http://127.0.0.1:9");
    let b = link(&conn, "/repo/rf24-b", "production", APP_B, "http://127.0.0.1:9");
    let gate = |r: CmdResult<CoolifyDeployment>| r.unwrap_err();

    // Sin aprobación expresa no hay plan de producción.
    assert!(gate(plan_deploy(&conn, a.id, SHA, None, None)).starts_with("coolify_production_gate_required"));
    assert!(gate(plan_deploy(&conn, a.id, SHA, None, Some("dkapp-inventada"))).starts_with("coolify_production_gate_required"));

    let token = grant_coolify_approval(&conn, a.id, "deploy", SHA, 120).unwrap().token;
    // No se desvía a otro proyecto/destino, a otro SHA ni a otra acción.
    assert!(gate(plan_deploy(&conn, b.id, SHA, None, Some(&token))).contains("fuera de ámbito"));
    assert!(gate(plan_deploy(&conn, a.id, "abcdef1234567", None, Some(&token))).contains("fuera de ámbito"));
    assert!(plan_rollback_with_id(&conn, a.id, SHA, Some(SHA), Some(&token), false).is_err());

    // Los intentos desviados no la gastan: sigue valiendo una vez para su intención exacta.
    let d = plan_deploy(&conn, a.id, SHA, None, Some(&token)).unwrap();
    assert!(d.production_gate_approved);
    // Cancelado el plan, la misma aprobación ya no autoriza otro.
    let CancelPrep::Done(c) = cancel_prepare(&conn, d.id, None).unwrap() else { panic!("cancelación local") };
    assert_eq!(c.status, "cancelled");
    assert!(gate(plan_deploy(&conn, a.id, SHA, None, Some(&token))).contains("ya consumido"));

    // Caducada: no autoriza.
    let old = grant_coolify_approval(&conn, a.id, "deploy", SHA, 120).unwrap().token;
    conn.execute("UPDATE coolify_approvals SET expires_at = unixepoch() - 1 WHERE token_hash = ?1", [sha256_hex(&old)]).unwrap();
    assert!(gate(plan_deploy(&conn, a.id, SHA, None, Some(&old))).contains("caducado"));
}

#[test]
fn rf24_destino_mutado_tras_aprobar_invalida_la_aprobacion() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let a = link(&conn, "/repo/rf24-mut", "production", APP_A, "http://127.0.0.1:9");
    let token = grant_coolify_approval(&conn, a.id, "deploy", SHA, 120).unwrap().token;
    conn.execute("UPDATE coolify_links SET app_id = ?2 WHERE id = ?1", params![a.id, APP_B]).unwrap();
    let e = plan_deploy(&conn, a.id, SHA, None, Some(&token)).unwrap_err();
    assert!(e.starts_with("coolify_target_mutated"), "{e}");
}

#[test]
fn ca08_kill_switch_y_revocacion_respetan_su_alcance_exacto_sin_gastar_aprobaciones() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let a = link(&conn, "/repo/ca08-a", "production", APP_A, "http://127.0.0.1:9");
    let b = link(&conn, "/repo/ca08-b", "staging", APP_B, "http://127.0.0.1:9");
    let token = grant_coolify_approval(&conn, a.id, "deploy", SHA, 120).unwrap().token;

    // Pausa global: bloquea todo y no consume la aprobación.
    automation::set_global_paused(&conn, true).unwrap();
    for (id, tok) in [(a.id, Some(token.as_str())), (b.id, None)] {
        assert!(plan_deploy(&conn, id, SHA, None, tok).unwrap_err().starts_with("coolify_kill_switch_active"));
    }
    automation::set_global_paused(&conn, false).unwrap();

    // Revocar un destino concreto solo afecta a ese destino.
    automation::revoke_scope(&conn, "target", &format!("coolify:production:{APP_A}"), "fixture").unwrap();
    assert!(plan_deploy(&conn, a.id, SHA, None, Some(&token)).unwrap_err().starts_with("coolify_revoked"));
    let other = plan_deploy(&conn, b.id, SHA, None, None).unwrap();
    assert_eq!(other.status, "planned", "otro destino sigue disponible");
    let unused: i64 = conn.query_row("SELECT count(*) FROM coolify_approvals WHERE consumed_at IS NULL", [], |r| r.get(0)).unwrap();
    assert_eq!(unused, 1, "los bloqueos no gastan la aprobación");

    // Un plan ya existente tampoco se ejecuta tras revocar el proveedor completo.
    automation::revoke_scope(&conn, "provider", "coolify", "fixture").unwrap();
    let lb = read_link(&conn, b.id).unwrap();
    assert!(check_kill_switch_and_revocations(&conn, &lb).unwrap_err().starts_with("coolify_revoked"));
}
