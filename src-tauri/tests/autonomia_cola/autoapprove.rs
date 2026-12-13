//! RF-24 / CA-08: ninguna operación sensible se autoaprueba en ningún modo, y bajar el
//! permiso de una sesión (pausa de autonomía) solo afecta a su alcance exacto.

use super::*;

const SENSIBLES: &[&str] = &["git push origin main", "gh pr merge 12 --squash", "gh pr create --fill"];

fn cwd() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("rf24-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

#[test]
fn rf24_publicar_nunca_se_autoaprueba_y_lo_catastrofico_se_bloquea_en_todos_los_modos() {
    let dir = cwd();
    for mode in [Mode::ReadOnly, Mode::Ask, Mode::Auto, Mode::Full] {
        for cmd in SENSIBLES {
            let d = evaluate(mode, &dir, Kind::Exec, &[], Some(cmd));
            assert!(!matches!(d, PolicyDecision::Allow), "{mode:?} autoaprobó `{cmd}`");
            assert!(!matches!(evaluate_for_session(mode, &dir, Kind::Exec, &[], Some(cmd), true), PolicyDecision::Allow));
        }
        let d = evaluate(mode, &dir, Kind::Exec, &[], Some("rm -rf /"));
        assert!(matches!(d, PolicyDecision::DenyPolicy { .. }), "{mode:?}: {d:?}");
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ca08_bajar_el_permiso_de_una_sesion_respeta_su_alcance_y_no_se_eleva_al_restaurar() {
    let m = Modes::default();
    m.set(Scope::Session(1), Mode::Full).unwrap();
    m.set(Scope::Session(2), Mode::Full).unwrap();
    m.set(Scope::Project("/repo/a".into()), Mode::Auto).unwrap();
    m.cap(1, Mode::ReadOnly).unwrap();
    assert_eq!(m.get(1), Mode::ReadOnly);
    assert_eq!(m.get(2), Mode::Full, "otra sesión no se ve afectada");
    assert_eq!(m.get_project("/repo/a"), Mode::Auto, "el proyecto no se ve afectado");
    // Una preferencia guardada no reabre la sesión limitada; una hija hereda el techo.
    assert_eq!(m.restore(Scope::Session(1), Mode::Full).unwrap(), Mode::ReadOnly);
    m.inherit(1, 3);
    assert_eq!(m.get(3), Mode::ReadOnly);
    // `cap` nunca eleva.
    m.cap(2, Mode::Full).unwrap();
    m.cap(1, Mode::Full).unwrap();
    assert_eq!((m.get(1), m.get(2)), (Mode::ReadOnly, Mode::Full));
}
