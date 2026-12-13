//! B-05 y CA-08 sobre Cloudflare: la consulta y la escritura DNS no retienen el mutex SQLite,
//! y una pausa activada con la red en vuelo impide escribir.

use super::*;
use crate::integrations::{Context, ExternalCapability};
use std::sync::Mutex;

use crate::coolify::autonomia_cola_tests::servidor::{arrancar, paso};

const HOST: &str = "app.example.com";

fn zona(conn: &Connection, project: &str, conn_id: &str) {
    save_zone(conn, project, LinkZoneInput {
        connection_id: Some(conn_id.into()), zone_id: "z-b05".into(), project: project.into(),
        zone_name: "example.com".into(), dns_writer: "cloudflare_direct".into(),
    }).unwrap();
}

fn registro(content: &str) -> serde_json::Value {
    serde_json::json!({"id":"rec-1","type":"A","name":HOST,"content":content,"ttl":300,"proxied":false})
}

#[test]
fn b05_reconciliar_dns_deja_sqlite_libre_y_la_parada_no_toca_lo_incierto() {
    let conn_id = format!("cf-b05-{}", uuid::Uuid::new_v4());
    let listado = serde_json::json!({"success":true,"result":[registro("203.0.113.2")]}).to_string();
    let srv = arrancar(vec![paso(true, 200, &listado)]);
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    zona(&conn, "/repo/cf-b05", &conn_id);
    let plan = create_dns_plan(&conn, CreateDnsPlanInput {
        zone_id: "z-b05".into(), record_type: "A".into(), record_name: HOST.into(),
        before_value: None, after_value: "203.0.113.2".into(),
    }).unwrap();
    transition_dns_plan(&conn, plan.id, "approved").unwrap();
    set_plan_status_provider_confirmed(&conn, plan.id, "uncertain").unwrap();
    let db = Mutex::new(conn);
    std::thread::scope(|s| {
        let h = s.spawn(|| reconcile_dns_plan_core(&Context::new(&db, None), plan.id, Some("synthetic-token".into()), Some(conn_id.clone()), Some(srv.url.clone())));
        assert!(srv.llegada().starts_with("GET /zones/z-b05/dns_records?"));
        // Con el GET en vuelo, la parada del usuario adquiere SQLite al momento.
        let report = CAPABILITY.revoke_and_stop(&Context::new(&db, None), "parada").expect("B-05: SQLite libre");
        assert_eq!((report.stopped, report.uncertain), (0, 1));
        srv.liberar();
        assert_eq!(h.join().unwrap().unwrap().status, "reconciled");
    });
    srv.terminar();
    let _ = secrets::delete("cloudflare", &conn_id);
}

#[test]
fn ca08_una_pausa_activada_durante_la_consulta_impide_escribir_dns() {
    let conn_id = format!("cf-ca08-{}", uuid::Uuid::new_v4());
    secrets::save("cloudflare", &conn_id, &Secret::new("synthetic-token").unwrap()).unwrap();
    let listado = serde_json::json!({"success":true,"result":[registro("203.0.113.1")]}).to_string();
    let escrito = serde_json::json!({"success":true,"result":registro("203.0.113.2")}).to_string();
    let srv = arrancar(vec![
        paso(true, 200, &listado),                                   // 1.ª: consulta retenida; pausa en vuelo
        paso(false, 200, &listado), paso(false, 200, &escrito), paso(false, 200, &escrito), // 2.ª: control
    ]);
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    zona(&conn, "/repo/cf-ca08", &conn_id);
    let link = crate::coolify::save_link(&conn, "/repo/cf-ca08", crate::coolify::LinkCoolifyInput {
        project: "/repo/cf-ca08".into(), environment: "staging".into(), app_id: "app-cf".into(),
        endpoint_url: "https://panel.example.net".into(), ingress_host: Some("203.0.113.2".into()),
        ..Default::default()
    }).unwrap();
    let dep = crate::coolify::plan_deploy(&conn, link.id, "abcdef1234567", None, None).unwrap();
    conn.execute("UPDATE coolify_deployments SET status='verified', health_checked_at=unixepoch() WHERE id=?1", [dep.id]).unwrap();
    link_verified_domain(&conn, "z-b05", HOST, dep.id).unwrap();
    let plan = create_dns_plan(&conn, CreateDnsPlanInput {
        zone_id: "z-b05".into(), record_type: "A".into(), record_name: HOST.into(),
        before_value: Some("203.0.113.1".into()), after_value: "203.0.113.2".into(),
    }).unwrap();
    let snap = serde_json::json!([record_snapshot(&registro("203.0.113.1"))]).to_string();
    conn.execute("UPDATE cloudflare_dns_plans SET before_snapshot=?2 WHERE id=?1", params![plan.id, snap]).unwrap();
    transition_dns_plan(&conn, plan.id, "approved").unwrap();
    let db = Mutex::new(conn);
    let aplicar = || apply_dns_plan_core(&Context::new(&db, None), plan.id, None, Some(conn_id.clone()), Some(srv.url.clone()), None)
        .map_err(ApplyError::into_string);
    std::thread::scope(|s| {
        let h = s.spawn(aplicar);
        assert!(srv.llegada().starts_with("GET /zones/z-b05/dns_records?"));
        {
            let c = db.try_lock().expect("B-05: la consulta previa no retiene SQLite");
            assert_eq!(read_plan(&c, plan.id).unwrap().status, "uncertain", "reclamado antes del HTTP");
            crate::automation::set_global_paused(&c, true).unwrap();
        }
        srv.liberar();
        assert_eq!(h.join().unwrap().unwrap_err(), "cloudflare_revoked_before_write");
    });
    assert_eq!(read_plan(&db.lock().unwrap(), plan.id).unwrap().status, "approved", "sin escritura: vuelve a revisable");

    crate::automation::set_global_paused(&db.lock().unwrap(), false).unwrap();
    assert_eq!(aplicar().unwrap().status, "applied", "sin pausa el mismo plan sí se aplica");
    let peticiones = srv.terminar();
    assert_eq!(peticiones.iter().filter(|r| r.starts_with("PATCH ")).count(), 1, "solo la segunda aplicación escribe");
    let _ = secrets::delete("cloudflare", &conn_id);
}
