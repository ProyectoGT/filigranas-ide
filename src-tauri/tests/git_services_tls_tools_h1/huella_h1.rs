//! Determinismo de la huella (OA-NF-03): las entradas ocultas no consumen el tope por carpeta,
//! así que un marcador visible no depende del orden en que el sistema devuelve las entradas.
use super::*;

#[test]
fn hidden_entries_do_not_spend_the_per_folder_budget() {
    let dir = std::env::temp_dir().join(format!("filigranas-huella-h1-{}", uuid::Uuid::new_v4()));
    let nested = dir.join("app");
    std::fs::create_dir_all(&nested).unwrap();
    for i in 0..(MAX_ENTRIES * 3) {
        std::fs::write(dir.join(format!(".cache-{i:04}")), "").unwrap();
        std::fs::write(nested.join(format!(".tmp-{i:04}")), "").unwrap();
    }
    std::fs::write(dir.join("Cargo.toml"), "").unwrap();
    std::fs::write(nested.join("Package.swift"), "").unwrap();
    let huella = calcular(&dir);
    assert_eq!(huella.lista(), ["cargo", "package_swift", "swift"], "el marcador visible quedó fuera del tope");
    assert!(huella.apple());
    for _ in 0..3 { assert_eq!(calcular(&dir), huella); }
    std::fs::remove_dir_all(&dir).unwrap();
}
