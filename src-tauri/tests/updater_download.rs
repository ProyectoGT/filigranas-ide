//! Opt-in network acceptance through the real Tauri updater, with a mock application
//! handle. No GUI, personal profile, extraction, installation, or restart.
use tauri_plugin_updater::UpdaterExt;

#[test]
#[ignore = "requires a published release and network; download only"]
fn published_updater_downloads_all_targets() {
    let endpoint = std::env::var("RELEASE_PROBE_ENDPOINT").expect("RELEASE_PROBE_ENDPOINT");
    let expected = std::env::var("RELEASE_PROBE_VERSION").expect("RELEASE_PROBE_VERSION");
    let key = std::env::var("FILIGRANAS_UPDATER_PUBLIC_KEY").expect("public key");
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("updater".into(), serde_json::json!({ "pubkey": key, "requireSignedVersion": true }));
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    tauri::async_runtime::block_on(async {
        for target in ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"] {
            let update = app
                .updater_builder()
                .pubkey(&key)
                .target(target)
                .endpoints(vec![endpoint.parse().unwrap()])
                .unwrap()
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .unwrap()
                .check()
                .await
                .unwrap()
                .expect("update newer than the mock application's version");
            assert_eq!(update.version, expected);
            let bytes = update.download(|_, _| {}, || {}).await.unwrap();
            assert!(!bytes.is_empty());
            println!(
                "Tauri verified public download: {target} {expected} ({} bytes)",
                bytes.len()
            );
        }
        // Same policy as updates.rs: current version suppresses duplicates;
        // stable suppresses prereleases even when fed the Development endpoint.
        for stable in [false, true] {
            let current = expected.clone();
            let result = app
                .updater_builder()
                .pubkey(&key)
                .target("darwin-aarch64")
                .endpoints(vec![endpoint.parse().unwrap()])
                .unwrap()
                .version_comparator(move |_, remote| {
                    if stable {
                        remote.version.pre.is_empty()
                    } else {
                        remote.version > current.parse().unwrap()
                    }
                })
                .build()
                .unwrap()
                .check()
                .await
                .unwrap();
            assert_eq!(result.is_none(), !stable || expected.contains('-'));
        }
    });
}
