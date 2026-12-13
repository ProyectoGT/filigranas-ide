//! RF-18 / LAR-10: limpieza post-merge sin tocar worktrees o ramas ajenas y sin
//! perder trabajo sin commit. Repositorios Git locales reales, sin red externa.

use std::path::{Path, PathBuf};

use super::*;

struct Merged {
    base: PathBuf,
    repo: PathBuf,
    head: String,
    merge_oid: String,
}

fn setup_merged_branch(name: &str) -> Merged {
    let base = std::env::temp_dir().join(format!("filigranas-rf18-limp-{name}-{}", uuid::Uuid::new_v4()));
    let remote = base.join("origin.git");
    let repo = base.join("repo");
    std::fs::create_dir_all(&remote).unwrap();
    std::fs::create_dir_all(&repo).unwrap();
    let run = |d: &Path, args: &[&str]| git(d, args).unwrap();
    run(&remote, &["init", "--bare", "-q", "-b", "main"]);
    run(&repo, &["init", "-q", "-b", "main"]);
    run(&repo, &["config", "user.email", "t@t.invalid"]);
    run(&repo, &["config", "user.name", "t"]);
    run(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    std::fs::write(repo.join("base.txt"), "base\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-qm", "init"]);
    run(&repo, &["push", "-u", "origin", "main"]);
    run(&repo, &["switch", "-qc", "feat/x"]);
    std::fs::write(repo.join("x.txt"), "1\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-qm", "x"]);
    let head = pr::value(&repo, &["rev-parse", "HEAD"]).unwrap();
    run(&repo, &["push", "-u", "origin", "feat/x"]);
    run(&repo, &["switch", "main"]);

    // Fusión real de feat/x en main desde otro clon (GitHub simulado).
    let other = base.join("github-sim");
    run(&base, &["clone", "-q", remote.to_str().unwrap(), other.to_str().unwrap()]);
    run(&other, &["config", "user.email", "gh@t.invalid"]);
    run(&other, &["config", "user.name", "gh"]);
    run(&other, &["merge", "--no-ff", "-qm", "Merge #11", "origin/feat/x"]);
    let merge_oid = pr::value(&other, &["rev-parse", "HEAD"]).unwrap();
    run(&other, &["push", "origin", "main"]);
    run(&repo, &["fetch", "--all", "--prune"]);
    Merged { base, repo, head, merge_oid }
}

impl Merged {
    fn snapshot(&self) -> MergedPrSnapshot {
        MergedPrSnapshot {
            number: 11,
            state: "MERGED".into(),
            branch: "feat/x".into(),
            base: "main".into(),
            head_oid: self.head.clone(),
            merged_at: Some("2026-12-13T10:00:00Z".into()),
            merge_commit_oid: Some(self.merge_oid.clone()),
        }
    }
}

impl Drop for Merged {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.base);
    }
}

#[test]
fn un_worktree_con_trabajo_sin_commit_bloquea_la_limpieza_y_no_se_pierde() {
    let merged = setup_merged_branch("sucio");
    let repo = &merged.repo;
    let snap = merged.snapshot();

    // La rama integrada está en un worktree con cambios sin commit.
    let wt = merged.base.join("wt-x");
    git(repo, &["worktree", "add", wt.to_str().unwrap(), "feat/x"]).unwrap();
    std::fs::write(wt.join("sin-commit.txt"), "trabajo pendiente\n").unwrap();

    let preview = evaluate_cleanup_plan(repo, &snap, &[], &[]).unwrap();
    assert!(!preview.can_execute, "{:?}", preview.checks);
    assert!(preview.checks.iter().any(|c| c.code == "clean_worktree" && !c.ok));
    // La ruta del worktree es la registrada por Git (canónica), no la literal de la prueba.
    assert!(preview.worktree_path.as_deref().is_some_and(|p| p.ends_with("wt-x")));

    // Nada se ejecuta: rama, worktree y trabajo pendiente siguen intactos.
    assert!(execute_cleanup_plan(repo, &snap, &[], &[], None).is_err());
    assert!(wt.join("sin-commit.txt").exists(), "el trabajo sin commit se conserva");
    assert!(pr::value(repo, &["rev-parse", "--verify", "--quiet", "refs/heads/feat/x"]).is_ok());
}

#[test]
fn la_limpieza_no_toca_worktrees_o_ramas_ajenas() {
    let merged = setup_merged_branch("ajeno");
    let repo = &merged.repo;
    let snap = merged.snapshot();

    // Worktree de la rama integrada (limpio) y worktree ajeno con su propia rama.
    let wt_x = merged.base.join("wt-x");
    let wt_y = merged.base.join("wt-y");
    git(repo, &["worktree", "add", wt_x.to_str().unwrap(), "feat/x"]).unwrap();
    git(repo, &["worktree", "add", "-b", "feat/y", wt_y.to_str().unwrap()]).unwrap();
    std::fs::write(wt_y.join("y.txt"), "y\n").unwrap();
    git(&wt_y, &["add", "."]).unwrap();
    git(&wt_y, &["commit", "-qm", "y"]).unwrap();
    git(&wt_y, &["push", "-u", "origin", "feat/y"]).unwrap();

    let preview = evaluate_cleanup_plan(repo, &snap, &[], &[]).unwrap();
    assert!(preview.can_execute, "{:?}", preview.checks);
    let (steps, warnings) = execute_cleanup_plan(repo, &snap, &[], &[], preview.remote_oid.as_deref()).unwrap();
    assert!(warnings.is_empty(), "{warnings:?} · pasos: {steps:?}");

    // Lo integrado desaparece; lo ajeno no se toca ni local ni remotamente.
    assert!(!wt_x.exists(), "el worktree de la rama integrada se libera");
    assert!(pr::value(repo, &["rev-parse", "--verify", "--quiet", "refs/heads/feat/x"]).is_err());
    let integrated = git(repo, &["ls-remote", "--heads", "origin", "feat/x"]).unwrap();
    assert!(integrated.is_empty(), "la rama remota integrada se elimina");

    assert!(wt_y.exists(), "un worktree ajeno no se toca");
    assert!(wt_y.join("y.txt").exists());
    assert!(pr::value(repo, &["rev-parse", "--verify", "--quiet", "refs/heads/feat/y"]).is_ok());
    let foreign = String::from_utf8(git(repo, &["ls-remote", "--heads", "origin", "feat/y"]).unwrap()).unwrap();
    assert!(!foreign.trim().is_empty(), "la rama remota ajena se conserva");
}
