//! RF-18 / LAR-06, LAR-08, LAR-09, LAR-10 / CA-08: separación publicación↔merge.
//!
//! Cobertura determinista, sin red externa ni `gh` del host, de:
//! - una PR cerrada sin fusionar jamás se declara publicación exitosa (LAR-08);
//! - una cancelación o rechazo definitivo produce cero mutaciones remotas;
//! - el merge exige checks en verde y estado limpio sobre el SHA aprobado (LAR-09/LAR-10);
//! - ninguna llamada `git`/`gh` retiene el mutex de la base de datos (H1/B-05).

use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};

use super::*;

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("filigranas-rf18-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.email", "test@example.invalid"],
            &["config", "user.name", "Test"],
            &["config", "commit.gpgsign", "false"],
            &["commit", "-qm", "base", "--allow-empty"],
            &["update-ref", "refs/remotes/origin/main", "HEAD"],
            &["switch", "-qc", "ide/task"],
            &["commit", "-qm", "feature", "--allow-empty"],
            &["remote", "add", "origin", "https://github.com/owner/repo.git"],
        ] {
            value(&path, args).unwrap();
        }
        Self(path)
    }

    fn edit(&self) -> Publish {
        let target = Target::read(&self.0).unwrap();
        Publish {
            expected_branch: target.branch,
            expected_head: target.head,
            expected_repository: target.repository,
            base: "main".into(),
            title: "Feature".into(),
            body: "Proof".into(),
            draft_pr: false,
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// GitHub simulado en memoria: la PR #7 de `ide/task` hacia `main`.
#[derive(Default)]
struct Server {
    pushes: usize,
    creates: usize,
    merges: usize,
    /// SHA remoto de `refs/heads/ide/task` (vacío = la rama no existe en el remoto).
    head: String,
    /// SHA que GitHub informa como cabeza de la PR.
    pull_head: Option<String>,
    offline: bool,
    /// La PR está cerrada sin fusión (cancelación previa del usuario).
    closed: bool,
    /// La PR cerrada solo aparece tras intentar crear (reconciliación posterior).
    closed_after_create: bool,
    merged: bool,
    merge_state: &'static str,
    review: Option<&'static str>,
    rollup: Option<Vec<Value>>,
}

impl Server {
    fn rest(&self) -> Value {
        json!({
            "number": 7, "html_url": "https://github.com/owner/repo/pull/7",
            "state": if self.merged || self.closed { "closed" } else { "open" },
            "merged_at": self.merged.then_some("2026-12-13T00:00:00Z"),
            "draft": false,
            "head": {"ref":"ide/task","sha":self.pull_head,"repo":{"full_name":"Owner/Repo"}},
            "base": {"ref":"main"}
        })
    }

    fn exec(&mut self, program: &str, args: &[&str]) -> CmdResult<String> {
        match (program, args.first().copied()) {
            ("git", Some("ls-remote")) => Ok(if self.head.is_empty() { String::new() } else {
                format!("{}\trefs/heads/ide/task\n", self.head)
            }),
            ("git", Some("push")) => {
                self.pushes += 1;
                assert!(!args.iter().any(|arg| arg.starts_with("--force")));
                assert_eq!(args[4], "https://github.com/owner/repo.git");
                let (head, dest) = args[5].split_once(':').unwrap();
                assert_eq!(dest, "refs/heads/ide/task");
                self.head = head.into();
                Ok(String::new())
            }
            ("gh", _) if self.offline => Err("offline".into()),
            ("gh", _) if args.contains(&"PUT") => {
                self.merges += 1;
                assert!(args.contains(&format!("sha={}", self.pull_head.clone().unwrap_or_default()).as_str()));
                assert!(!args.contains(&"--admin"));
                self.merged = true;
                Ok(json!({"merged": true}).to_string())
            }
            ("gh", _) if args.contains(&"GET") => Ok(if self.closed || self.pull_head.is_some() {
                json!([[self.rest()]]).to_string()
            } else {
                "[]".into()
            }),
            ("gh", _) if args.contains(&"POST") => {
                self.creates += 1;
                if self.closed_after_create {
                    // El create no llegó a confirmarse y la PR aparece ya cerrada.
                    self.closed = true;
                    self.pull_head = Some(self.head.clone());
                    return Err("HTTP 422: Validation Failed".into());
                }
                assert!(self.pull_head.is_none(), "se intentó duplicar la PR");
                self.pull_head = Some(self.head.clone());
                Ok(self.rest().to_string())
            }
            ("gh", Some("pr")) => Ok(json!({
                "number":7,"url":"https://github.com/owner/repo/pull/7",
                "state": if self.merged { "MERGED" } else if self.closed { "CLOSED" } else { "OPEN" },
                "headRefName":"ide/task","headRefOid":self.pull_head,"baseRefName":"main",
                "isDraft":false,"isCrossRepository":false,
                "mergeStateStatus":self.merge_state,"reviewDecision":self.review,
                "statusCheckRollup": self.rollup.clone().map(Value::Array).unwrap_or(Value::Null),
            }).to_string()),
            _ => panic!("orden no prevista: {program} {args:?}"),
        }
    }
}

fn remote_of<'a>(target: &'a Target, db: &'a Mutex<Connection>, exec: &'a Exec<'a>) -> Github<'a> {
    Github { target, project: "repo", db, exec }
}

#[test]
fn una_pr_cerrada_sin_fusionar_no_se_declara_publicada() {
    let fixture = Fixture::new();
    let target = Target::read(&fixture.0).unwrap();
    let edit = fixture.edit();
    let db = Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
    // La PR #7 de este commit fue cerrada por el usuario sin fusionar.
    let server = RefCell::new(Server {
        pull_head: Some(target.head.clone()),
        closed: true,
        ..Default::default()
    });
    let exec = |program: &str, args: &[&str]| server.borrow_mut().exec(program, args);
    let remote = remote_of(&target, &db, &exec);
    let result = publish(&fixture.0, &remote, &edit, |_| true);
    let error = result.unwrap_err();
    assert!(error.contains("cerrada"), "{error}");
    // Cero mutaciones remotas: ni push ni intento de crear.
    assert_eq!(server.borrow().pushes, 0);
    assert_eq!(server.borrow().creates, 0);
}

#[test]
fn una_pr_cerrada_hallada_tras_un_fallo_de_creacion_tampoco_se_disfraza_de_exito() {
    let fixture = Fixture::new();
    let target = Target::read(&fixture.0).unwrap();
    let edit = fixture.edit();
    let db = Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
    let server = RefCell::new(Server { closed_after_create: true, ..Default::default() });
    let exec = |program: &str, args: &[&str]| server.borrow_mut().exec(program, args);
    let remote = remote_of(&target, &db, &exec);
    let error = publish(&fixture.0, &remote, &edit, |_| true).unwrap_err();
    assert!(error.contains("cerrada"), "{error}");
    // La rama llegó al remoto (push aprobado), pero no se crea una PR nueva
    // ni se presenta la cerrada como resultado.
    assert_eq!(server.borrow().creates, 1);
    assert_eq!(server.borrow().pushes, 1);
    // El intento queda reconciliado: no persiste un pendiente falso.
    let journal = publication_attempt("repo", &target, "main");
    assert!(!journal.pending(&db.lock().unwrap()).unwrap());
}

#[test]
fn el_mutex_de_la_base_de_datos_queda_libre_durante_git_y_gh() {
    // H1/B-05: ninguna llamada externa retiene `state.db.lock()`.
    let fixture = Fixture::new();
    let target = Target::read(&fixture.0).unwrap();
    let edit = fixture.edit();
    let db = Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
    let server = RefCell::new(Server::default());
    let exec = |program: &str, args: &[&str]| {
        assert!(
            db.try_lock().is_ok(),
            "state.db.lock() se retuvo durante `{program} {}` (H1/B-05)",
            args.first().unwrap_or(&"")
        );
        server.borrow_mut().exec(program, args)
    };
    let remote = Github { target: &target, project: "repo", db: &db, exec: &exec };
    let pull = publish(&fixture.0, &remote, &edit, |_| true).unwrap();
    assert_eq!(pull.number, 7);
    assert_eq!(pull.state, "OPEN");
}

#[test]
fn el_merge_exige_checks_en_verde_y_estado_limpio_sobre_el_sha_aprobado() {
    let fixture = Fixture::new();
    let target = Target::read(&fixture.0).unwrap();
    let db = Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
    let server = RefCell::new(Server {
        pull_head: Some(target.head.clone()),
        merge_state: "CLEAN",
        review: Some("APPROVED"),
        rollup: Some(vec![json!({"name":"macOS","status":"COMPLETED","conclusion":"SUCCESS"})]),
        ..Default::default()
    });
    let exec = |program: &str, args: &[&str]| server.borrow_mut().exec(program, args);
    let remote = remote_of(&target, &db, &exec);
    remote.save(&from_rest(&server.borrow().rest()).unwrap()).unwrap();
    let edit = Merge { number: 7, head: target.head.clone(), base: "main".into(), method: "merge".into() };

    // Checks fallidos, pendientes o cancelados: el PUT nunca se invoca, ni siquiera
    // tras una confirmación (no se usa el verde de un commit previo).
    let cases: [(&str, Option<Vec<Value>>); 3] = [
        ("fallo", Some(vec![json!({"name":"macOS","status":"COMPLETED","conclusion":"FAILURE"})])),
        ("pendiente", Some(vec![json!({"name":"macOS","status":"IN_PROGRESS","conclusion":null})])),
        ("cancelado", Some(vec![json!({"name":"macOS","status":"COMPLETED","conclusion":"CANCELLED"})])),
    ];
    for (label, rollup) in cases {
        server.borrow_mut().rollup = rollup;
        assert!(
            merge(&fixture.0, &remote, &edit, |_| panic!("no se pide confirmación con checks en rojo")).is_err(),
            "{label}"
        );
        assert_eq!(server.borrow().merges, 0, "{label}");
    }

    // Checks en verde pero SHA de la PR distinto del aprobado: bloqueado igualmente.
    server.borrow_mut().rollup = Some(vec![json!({"name":"macOS","status":"COMPLETED","conclusion":"SUCCESS"})]);
    server.borrow_mut().pull_head = Some("ffffffffffffffffffffffffffffffffffffffff".into());
    assert!(merge(&fixture.0, &remote, &edit, |_| panic!("el SHA cambió")).is_err());
    assert_eq!(server.borrow().merges, 0);

    // Estado limpio y aprobado: la confirmación es un paso separado y explícito.
    server.borrow_mut().pull_head = Some(target.head.clone());
    assert_eq!(merge(&fixture.0, &remote, &edit, |_| false).unwrap_err(), "merge cancelado");
    assert_eq!(server.borrow().merges, 0);
    assert_eq!(merge(&fixture.0, &remote, &edit, |_| true).unwrap().state, "MERGED");
    assert_eq!(server.borrow().merges, 1);
    // Idempotencia: reintentar sobre la PR ya fusionada no repite el PUT.
    assert_eq!(merge(&fixture.0, &remote, &edit, |_| panic!("ya fusionada")).unwrap().state, "MERGED");
    assert_eq!(server.borrow().merges, 1);
}

#[test]
fn el_estado_de_una_pr_exige_vinculo_previo_con_la_rama() {
    let fixture = Fixture::new();
    let target = Target::read(&fixture.0).unwrap();
    let db = Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
    let server = RefCell::new(Server::default());
    let exec = |program: &str, args: &[&str]| server.borrow_mut().exec(program, args);
    let remote = remote_of(&target, &db, &exec);
    assert!(known_pull(&remote, 7).unwrap_err().contains("vinculada"));
    server.borrow_mut().pull_head = Some(target.head.clone());
    remote.save(&from_rest(&server.borrow().rest()).unwrap()).unwrap();
    assert_eq!(known_pull(&remote, 7).unwrap().number, 7);
}
