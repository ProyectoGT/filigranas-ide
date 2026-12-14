//! UX-42: invariantes del semáforo macOS que no necesitan ventana. La medida visual queda N/V.
use super::*;

#[test]
fn traffic_lights_follow_the_approved_norm_and_the_tauri_position() {
    assert_eq!([0, 1, 2].map(traffic_light_x), [16.0, 39.0, 62.0]);
    let conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let windows = conf["app"]["windows"].as_array().expect("tauri.conf.json sin ventanas");
    let position = windows.iter().find_map(|w| w.get("trafficLightPosition")).expect("falta trafficLightPosition");
    assert_eq!((position["x"].as_f64(), position["y"].as_f64()), (Some(TRAFFIC_LIGHT_MARGIN), Some(TRAFFIC_LIGHT_MARGIN)));
    let norm = include_str!("../../resources/skills/design-loop/references/semaforo-macos.md");
    assert!(norm.contains("16 puntos lógicos") && norm.contains("23 puntos entre centros"), "la norma cambió: revisa window.rs");
    assert!(norm.contains("trafficLightPosition: { x: 16, y: 16 }"));
}
