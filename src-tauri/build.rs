fn main() {
    let mut attributes = tauri_build::Attributes::new();
    // Common-Controls v6 en todos los binarios, también en las pruebas unitarias: sin él, Windows
    // no carga el ejecutable (0xc0000139). Cargo no permite enlazar argumentos solo a las pruebas
    // de la biblioteca, así que este manifiesto sustituye al idéntico de tauri-build.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
    {
        attributes = attributes
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        let manifest = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap())
            .join("tests/windows.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
