//! H1 / RF-15: la base o el `against` de una sesión nunca llega a Git como opción.
use super::*;

fn repo() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-git-h1-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let run = |args: &[&str]| git(&dir, args).unwrap();
    run(&["init", "-q", "-b", "main"]);
    run(&["config", "user.email", "t@t"]);
    run(&["config", "user.name", "t"]);
    std::fs::write(dir.join("a.txt"), "uno\n").unwrap();
    run(&["add", "a.txt"]);
    run(&["commit", "-qm", "uno"]);
    std::fs::write(dir.join("a.txt"), "dos\n").unwrap();
    dir
}

#[test]
fn a_base_that_looks_like_an_option_is_rejected_and_writes_nothing() {
    let dir = repo();
    let outside = std::env::temp_dir().join(format!("filigranas-git-h1-fuera-{}", uuid::Uuid::new_v4()));
    let injected = format!("--output={}", outside.display());

    assert!(status_since(&dir, &injected).is_err(), "status_since aceptó una opción como base");
    assert!(status_at(&dir, &injected).is_err(), "status_at aceptó una opción como base");
    assert!(diff_texts_at(&dir, &injected, "a.txt", None).is_err(), "diff_texts_at aceptó una opción como base");
    assert!(!outside.exists(), "git escribió fuera del repositorio: {}", outside.display());

    // Las bases legítimas siguen funcionando: HEAD y el hash completo del commit de partida.
    let head = String::from_utf8(git(&dir, &["rev-parse", "HEAD"]).unwrap()).unwrap().trim().to_string();
    assert_eq!(status_since(&dir, &head).unwrap().changes.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["a.txt"]);
    assert_eq!(status_at(&dir, "HEAD").unwrap().changes.len(), 1);
    assert_eq!(diff_texts_at(&dir, &head, "a.txt", None).unwrap().old, "uno\n");

    let _ = std::fs::remove_file(&outside);
    std::fs::remove_dir_all(&dir).unwrap();
}
