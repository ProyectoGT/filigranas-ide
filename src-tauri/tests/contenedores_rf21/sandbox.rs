//! RF-21 / CA-08 / CA-09: aislamiento, exportación saneada y limpieza de sandboxes.
//!
//! Submódulo de `sandbox` enlazado con `#[cfg(test)] #[path]`: no usa `sbx`
//! real, daemon Docker, microVM ni red. Los hooks que necesitan `AppHandle`
//! (`sandbox_create`, `sandbox_exec`, `sandbox_remove`) se cubren por sus
//! piezas puras y por el diario de propiedad SQLite.

use super::*;
use serde_json::json;
use std::path::{Path, PathBuf};

fn temp(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-rf21-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn git(dir: &Path, args: &[&str]) -> Vec<u8> {
    git_output(dir, args).unwrap()
}

fn commit(dir: &Path, message: &str) -> String {
    git(dir, &["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", message]);
    String::from_utf8(git(dir, &["rev-parse", "HEAD"])).unwrap().trim().to_string()
}

fn sbx_diag() -> SandboxDiagnostics {
    evaluate_diagnostics(Some("sbx version v0.55.2 08e84cf2".into()), true)
}

fn contains_marker(dir: &Path, marker: &str) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if contains_marker(&path, marker) {
                return true;
            }
        } else if std::fs::read_to_string(&path).is_ok_and(|text| text.contains(marker)) {
            return true;
        }
    }
    false
}

fn leaked_stage_dirs(marker: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else { return Vec::new() };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .filter(|path| path.file_name().is_some_and(|name| name.to_string_lossy().starts_with("filigranas-sandbox-export-")))
        .filter(|path| contains_marker(path, marker))
        .collect()
}

fn leaked_patch(marker: &str) -> bool {
    let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else { return false };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.file_name().is_some_and(|name| name.to_string_lossy().starts_with("filigranas-sbx-patch-")))
        .any(|path| std::fs::read_to_string(&path).is_ok_and(|text| text.contains(marker)))
}

#[test]
fn mounts_runtime_ids_and_create_args_fail_closed_against_host_capabilities() {
    let allowed = temp("montaje-ok");
    assert!(validate_sandbox_mount(&allowed.to_string_lossy()).is_ok());
    assert!(validate_sandbox_mount(&format!("{}:ro", allowed.to_string_lossy())).is_ok());

    for bad in [
        "/var/run/docker.sock",
        "//./pipe/docker_engine",
        "/run/user/1000/ssh_auth_sock",
        "/Users/me/.ssh",
        "/Users/me/.ssh/id_rsa",
        "/Users/me/.ssh/id_ed25519",
        "/",
        "/etc",
        "/etc/hosts",
        "/private/etc/hosts",
        "/var/run",
        "/Users/me/.aws/credentials",
        "/Users/me/.kube/config",
        "/Users/me/.gnupg",
        "/Users/me/Library/Application Support/filigranas/filigranas.db",
        "/repo/../etc/passwd",
        "-v",
        "--privileged",
        "/repo/a\nb",
    ] {
        assert!(validate_sandbox_mount(bad).is_err(), "debe rechazar {bad}");
    }
    for secret in [".env", ".env.local", "certificados/prod.pem", "privada.key"] {
        let path = allowed.join(secret);
        assert!(validate_sandbox_mount(&path.to_string_lossy()).is_err(), "debe rechazar {secret}");
    }

    assert!(validate_runtime_id("filigranas-sbx_01.test").is_ok());
    for bad in ["", "-rf", "--all", "id con espacio", "../otro", "a/b"] {
        assert!(validate_runtime_id(bad).is_err(), "debe rechazar {bad}");
    }

    let shell = build_create_args_for_provider("filigranas-shell", "/secreto/host", &[], "shell");
    assert_eq!(shell[..4], ["--no-input", "create", "--no-progress", "--name"]);
    for pair in [["--cpus", "2"], ["--memory", "2g"], ["--skills", "off"], ["--static-mcp", "none"], ["--deny-network", "**"]] {
        assert!(shell.windows(2).any(|window| window[0] == pair[0] && window[1] == pair[1]), "falta {pair:?}: {shell:?}");
    }
    assert_eq!(shell.last().map(String::as_str), Some(SHELL_KIT));
    assert!(!shell.iter().any(|arg| arg.contains("/secreto") || arg == "--publish" || arg == "--cloud"));

    let claude = build_create_args_for_provider("filigranas-claude", "/secreto/host", &[], "claude");
    assert_eq!(claude.last().map(String::as_str), Some(CLAUDE_KIT));
    assert!(!claude.iter().any(|arg| arg == SHELL_KIT));
    for host in CLAUDE_DENIED_KIT_HOSTS {
        assert!(claude.windows(2).any(|pair| pair[0] == "--deny-network" && pair[1] == host), "debe denegar {host}");
    }
    assert!(normalize_provider(Some("codex")).is_err());
    let _ = std::fs::remove_dir_all(&allowed);
}

#[test]
fn claude_transport_runs_only_inside_the_guest_checkout_and_strips_host_credentials() {
    let mut runtime = VerifiedSandboxRuntime {
        runtime_id: "filigranas-claude-1".into(),
        workspace_id: "ws:1".into(),
        guest_checkout: "/home/agent/workspace".into(),
        base_sha: "0".repeat(40),
        guest_base_sha: "a".repeat(40),
        external_id: "42996df5-5b4c-4a33-a31c-c0d0c5769804".into(),
        provider: "shell".into(),
    };
    assert!(claude_exec_command(&runtime, &["-p".into()]).is_err(), "un runtime shell no ejecuta el kit claude");
    runtime.provider = "claude".into();
    let cmd = claude_exec_command(&runtime, &["-p".into(), "--verbose".into()]).unwrap();
    let args: Vec<String> = cmd.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
    assert_eq!(args, ["--no-input", "exec", "-i", "--workdir", "/home/agent/workspace", "--", "filigranas-claude-1", "claude", "-p", "--verbose"]);
    let removed: Vec<&str> = cmd
        .get_envs()
        .filter(|(_, value)| value.is_none())
        .map(|(name, _)| name.to_str().unwrap_or_default())
        .collect();
    for key in [
        "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "SSH_AUTH_SOCK",
        "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH", "CLAUDE_CONFIG_DIR",
    ] {
        assert!(removed.contains(&key), "el host no debe heredar {key}: {removed:?}");
    }
    for guest in ["/etc/passwd", "/home/agent/../etc", "/home/agent", "/home/agentx"] {
        runtime.guest_checkout = guest.into();
        assert!(claude_exec_command(&runtime, &["-p".into()]).is_err(), "debe rechazar {guest}");
    }
    runtime.guest_checkout = "/home/agent/workspace".into();
    runtime.runtime_id = "--all".into();
    assert!(claude_exec_command(&runtime, &["-p".into()]).is_err());
}

#[test]
fn secrets_attestation_only_accepts_the_anthropic_proxy_for_claude() {
    let ok = json!({
        "secrets": [{"service": "anthropic", "sandbox": "filigranas-a"}],
        "custom_secrets": [], "shadowed_services": [], "env_only_count": 0
    });
    assert!(validate_secrets_for_provider("filigranas-a", &ok, "claude").is_ok());
    assert!(validate_secrets_for_provider("filigranas-a", &ok, "shell").is_err());
    for foreign in [
        json!({"secrets": [{"service": "github"}], "custom_secrets": [], "shadowed_services": [], "env_only_count": 0}),
        json!({"secrets": [], "custom_secrets": [{"name": "x"}], "shadowed_services": [], "env_only_count": 0}),
        json!({"secrets": [], "custom_secrets": [], "shadowed_services": ["y"], "env_only_count": 0}),
        json!({"secrets": [], "custom_secrets": [], "shadowed_services": [], "env_only_count": 2}),
        json!({"custom_secrets": [], "shadowed_services": [], "env_only_count": 0}),
    ] {
        assert!(validate_secrets_for_provider("filigranas-a", &foreign, "claude").is_err(), "{foreign}");
    }
}

#[test]
fn staged_export_uses_the_exact_commit_ignores_dirty_and_ignored_files_and_removes_its_directory() {
    let repo = temp("stage");
    git(&repo, &["init", "-b", "main"]);
    std::fs::write(repo.join("app.txt"), "autorizado\n").unwrap();
    std::fs::write(repo.join("RF21-unico.txt"), "marca-única-export\n").unwrap();
    std::fs::write(repo.join(".gitignore"), ".env\n").unwrap();
    git(&repo, &["add", "app.txt", "RF21-unico.txt", ".gitignore"]);
    let sha = commit(&repo, "base");
    std::fs::write(repo.join("app.txt"), "sucio sin commit\n").unwrap();
    std::fs::write(repo.join(".env"), "SECRET=no-debe-salir\n").unwrap();

    let staged = stage_revision(&repo, &sha).unwrap();
    let staged_dir = staged.0.clone();
    assert_eq!(std::fs::read_to_string(staged_dir.join("app.txt")).unwrap(), "autorizado\n");
    assert!(!staged_dir.join(".env").exists() && !staged_dir.join(".git").exists());
    assert!(std::fs::read_to_string(staged_dir.join(".filigranas-manifest")).unwrap().contains("RF21-unico.txt"));
    drop(staged);
    assert!(!staged_dir.exists(), "la exportación temporal se elimina al terminar");

    // Un árbol con una ruta oculta prohibida falla y no deja la carpeta temporal.
    let secret_repo = temp("stage-fallo");
    let marker = format!("MARCA-FALLO-{}", uuid::Uuid::new_v4());
    std::fs::write(secret_repo.join("!marca.txt"), &marker).unwrap();
    std::fs::write(secret_repo.join(".secreto"), "no exportable\n").unwrap();
    git(&secret_repo, &["init", "-b", "main"]);
    git(&secret_repo, &["add", "!marca.txt", ".secreto"]);
    let secret_sha = commit(&secret_repo, "secreto");
    assert!(stage_revision(&secret_repo, &secret_sha).is_err());
    assert!(leaked_stage_dirs(&marker).is_empty(), "la exportación fallida no deja directorios");

    assert!(stage_revision(&repo, "not-a-sha").is_err());
    assert!(stage_revision(&repo, "--all").is_err());
    let _ = std::fs::remove_dir_all(&repo);
    let _ = std::fs::remove_dir_all(&secret_repo);
}

#[cfg(unix)]
#[test]
fn staged_export_rejects_links_in_the_revision() {
    let repo = temp("stage-link");
    git(&repo, &["init", "-b", "main"]);
    std::fs::write(repo.join("app.txt"), "contenido\n").unwrap();
    std::os::unix::fs::symlink("app.txt", repo.join("atajo.txt")).unwrap();
    git(&repo, &["add", "app.txt", "atajo.txt"]);
    let sha = commit(&repo, "enlace");
    assert_eq!(stage_revision(&repo, &sha).map(|_| ()).unwrap_err(), "sandbox_export_links_or_submodules_forbidden");
    let _ = std::fs::remove_dir_all(&repo);
}

#[test]
fn diff_export_rejects_symlinks_submodules_secret_paths_and_dirty_worktrees_without_leaking_temp_patches() {
    let marker = format!("RF21-PARCHE-{}", uuid::Uuid::new_v4());
    let dir = temp("diff");
    git(&dir, &["init", "-b", "main"]);
    std::fs::write(dir.join("hello.txt"), "before\n").unwrap();
    git(&dir, &["add", "hello.txt"]);
    let base = commit(&dir, "base");

    let symlink = b"diff --git a/l b/l\nnew file mode 120000\nindex 0000000..1111111\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+/etc/passwd\n";
    assert_eq!(apply_validated_patch(&dir, &base, symlink).unwrap_err(), "sandbox_diff_symlink_forbidden");
    let submodule = b"diff --git a/sub b/sub\nnew file mode 160000\nindex 0000000..1111111\n--- /dev/null\n+++ b/sub\n@@ -0,0 +1 @@\n+Subproject commit 1111111111111111111111111111111111111111\n";
    assert_eq!(apply_validated_patch(&dir, &base, submodule).unwrap_err(), "sandbox_diff_submodule_forbidden");

    let env_patch = format!(
        "diff --git a/.env b/.env\nnew file mode 100644\n--- /dev/null\n+++ b/.env\n@@ -0,0 +1 @@\n+SECRET={marker}\n"
    );
    assert!(apply_validated_patch(&dir, &base, env_patch.as_bytes()).unwrap_err().starts_with("sandbox_secret_forbidden"));
    assert!(!leaked_patch(&marker), "un parche rechazado no deja su archivo temporal");

    let git_patch = b"diff --git a/.git/config b/.git/config\nnew file mode 100644\n--- /dev/null\n+++ b/.git/config\n@@ -0,0 +1 @@\n+x\n";
    assert!(apply_validated_patch(&dir, &base, git_patch).unwrap_err().starts_with("sandbox_diff_path_forbidden"));

    let valid = format!("diff --git a/hello.txt b/hello.txt\n--- a/hello.txt\n+++ b/hello.txt\n@@ -1 +1 @@\n-before\n+after-{marker}\n");
    let (applied, files) = apply_validated_patch(&dir, &base, valid.as_bytes()).unwrap();
    assert!(applied);
    assert_eq!(files, ["hello.txt"]);
    assert_eq!(std::fs::read_to_string(dir.join("hello.txt")).unwrap(), format!("after-{marker}\n"));
    assert!(!leaked_patch(&marker), "el parche aplicado elimina su archivo temporal");
    let second = apply_validated_patch(&dir, &base, valid.as_bytes());
    assert!(second.unwrap_err().starts_with("sandbox_host_worktree_dirty"), "una segunda aplicación exige un worktree limpio");

    assert_eq!(validate_diff_paths(" M src/lib.rs\0?? notas.txt\0").unwrap(), ["src/lib.rs", "notas.txt"]);
    for bad in ["?? .env\0", "?? .ssh/id_rsa\0", " M ../escape.txt\0", "?? .git/config\0", " M /etc/hosts\0", "?? .filigranas-manifest\0"] {
        assert!(validate_diff_paths(bad).is_err(), "debe rechazar {bad}");
    }
    let renamed = parse_numstat_z_paths(b"3\t1\tsrc/nuevo.rs\0").unwrap();
    assert_eq!(renamed, ["src/nuevo.rs"]);
    let renamed = parse_numstat_z_paths(b"0\t0\t\0viejo.rs\0nuevo.rs\0").unwrap();
    assert_eq!(renamed, ["viejo.rs", "nuevo.rs"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_failed_staging_retires_its_reservation_and_frees_capacity_without_reusing_identity() {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let diag = sbx_diag();
    assert!(diag.available);
    let host = crate::db::host_id(&conn).unwrap();
    let env = register_sandbox_for_provider(&conn, &diag, &host, "/repo/rf21", "ws:1", &[], "shell").unwrap();
    assert!(register_sandbox_for_provider(&conn, &diag, &host, "/repo/rf21", "ws:1", &[], "shell").is_err(), "una reserva activa no se duplica");

    // Misma ruta que `sandbox_create` cuando `stage_revision` falla antes de cualquier efecto externo.
    settle_operation(&conn, &env.runtime_id, "removed", true).unwrap();
    assert!(owned(&conn, &env.runtime_id).is_err(), "la identidad retirada no se reutiliza");
    let listed = list_sandboxes(&conn, Some("/repo/rf21")).unwrap();
    assert_eq!(listed[0].status, "removed");
    assert!(!listed[0].execution_verified);
    let again = register_sandbox_for_provider(&conn, &diag, &host, "/repo/rf21", "ws:1", &[], "shell").unwrap();
    assert_ne!(again.runtime_id, env.runtime_id);

    let _second = register_sandbox_for_provider(&conn, &diag, &host, "/repo/rf21", "ws:2", &[], "shell").unwrap();
    let capacity = register_sandbox_for_provider(&conn, &diag, &host, "/repo/rf21", "ws:3", &[], "shell").unwrap_err();
    assert!(capacity.starts_with("sandbox_capacity"), "{capacity}");
}

#[test]
fn reconciliation_only_settles_absence_with_a_complete_valid_catalog() {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let diag = sbx_diag();
    let host = crate::db::host_id(&conn).unwrap();
    let present = register_sandbox_for_provider(&conn, &diag, &host, "/repo/rf21", "ws:1", &[], "shell").unwrap().runtime_id;
    assert!(!reconcile_absence(&conn, &present, &format!("externo\n{present}\n")).unwrap());
    assert!(owned(&conn, &present).is_ok(), "la presencia no retira la propiedad");

    for malformed in ["nombre con espacio\n", "-flag\n", "a/b\n"] {
        assert_eq!(reconcile_absence(&conn, &present, malformed).unwrap_err(), "sandbox_catalog_schema_unknown");
        assert!(owned(&conn, &present).is_ok(), "un catálogo inválido no autoriza retirar");
    }

    assert!(reconcile_absence(&conn, &present, "externo\n").unwrap());
    assert!(owned(&conn, &present).is_err());
    let listed = list_sandboxes(&conn, Some("/repo/rf21")).unwrap();
    assert_eq!(listed[0].status, "removed");
    assert!(reconcile_absence(&conn, &present, "").is_err(), "un runtime ya retirado no se vuelve a asentar");
}
