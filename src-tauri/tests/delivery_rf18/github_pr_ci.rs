//! RF-18 / LAR-09, LAR-11 / CA-08: logs de CI sin tokens, divergencia local sin
//! inventar ceros y estados de checks distinguibles. Sin red externa ni `gh`.

use std::path::PathBuf;

use serde_json::json;

use super::*;

#[test]
fn redacta_todos_los_prefijos_de_token_de_github() {
    let log = "ok\nuser-to-server ghu_16C7e9f0aBcDeFgHiJkL\nrefresh ghr_9fHkAnDiFhGeDcBaCbAd\nnormal\n";
    let (redacted, truncated) = redact_log(log, 4096);
    assert!(!truncated);
    assert!(!redacted.contains("ghu_16C7e9f0aBcDeFgHiJkL"), "el token ghu_ debe redactarse");
    assert!(!redacted.contains("ghr_9fHkAnDiFhGeDcBaCbAd"), "el token ghr_ debe redactarse");
    assert!(redacted.contains("normal"));
    assert!(redacted.contains("[línea redactada por seguridad]"));
}

fn repo_fixture(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-rf18-div-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    // Semilla única: dos repos creados en el mismo segundo no comparten SHA de commit vacío.
    std::fs::write(dir.join("semilla.txt"), format!("semilla {name} {}", uuid::Uuid::new_v4())).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "t@t.invalid"],
        &["config", "user.name", "t"],
        &["add", "semilla.txt"],
        &["commit", "-qm", "base"],
    ] {
        git(&dir, args).unwrap();
    }
    dir
}

fn head_of(repo: &std::path::Path) -> String {
    String::from_utf8(git(repo, &["rev-parse", "HEAD"]).unwrap()).unwrap().trim().to_string()
}

#[test]
fn la_divergencia_es_desconocida_si_el_sha_de_la_pr_no_existe_localmente() {
    let repo = repo_fixture("desconocido");
    git(&repo, &["switch", "-qc", "feat/x"]).unwrap();
    std::fs::write(repo.join("x.txt"), "x\n").unwrap();
    git(&repo, &["add", "."]).unwrap();
    git(&repo, &["commit", "-qm", "local"]).unwrap();

    // Un SHA real de otro repositorio que este clon todavía no conoce (sin fetch).
    let other = repo_fixture("otro");
    let unknown = head_of(&other);

    let divergence = local_divergence(&repo, "feat/x", &unknown);
    assert!(divergence.exists, "la rama local existe");
    assert!(!divergence.known, "sin el SHA de la PR en el clon, la divergencia es desconocida, no 0/0");
    // La respuesta legible no depende de Tools.tsx: el contrato ya no afirma ceros.
    assert_eq!((divergence.ahead, divergence.behind), (0, 0), "los números dejan de usarse cuando known=false");

    std::fs::remove_dir_all(&repo).unwrap();
    std::fs::remove_dir_all(&other).unwrap();
}

#[test]
fn la_divergencia_conocida_se_calcula_sobre_el_sha_exacto() {
    let repo = repo_fixture("conocido");
    let base = head_of(&repo);
    git(&repo, &["switch", "-qc", "feat/x"]).unwrap();
    std::fs::write(repo.join("x.txt"), "x\n").unwrap();
    git(&repo, &["add", "."]).unwrap();
    git(&repo, &["commit", "-qm", "local"]).unwrap();
    let tip = head_of(&repo);

    // La PR apunta al SHA base: la rama local va 1 por delante y 0 por detrás.
    let ahead = local_divergence(&repo, "feat/x", &base);
    assert!(ahead.known);
    assert_eq!((ahead.exists, ahead.ahead, ahead.behind), (true, 1, 0));

    // La PR apunta al propio SHA de la rama: sin divergencia, y es conocida.
    let same = local_divergence(&repo, "feat/x", &tip);
    assert!(same.known);
    assert_eq!((same.exists, same.ahead, same.behind), (true, 0, 0));

    // Rama local inexistente o PR sin nombre de rama: nada que comparar ni inventar.
    let missing = local_divergence(&repo, "feat/ausente", &tip);
    assert!(!missing.exists && !missing.known);
    let unnamed = local_divergence(&repo, "", &tip);
    assert!(!unnamed.exists && !unnamed.known);

    std::fs::remove_dir_all(&repo).unwrap();
}

#[test]
fn los_checks_distinguen_fallo_pendiente_y_cancelado_por_sha() {
    // LAR-09: el recuento se toma del rollup del SHA vigente de la PR.
    let rollup = json!([
        { "name": "macOS", "status": "COMPLETED", "conclusion": "FAILURE" },
        { "name": "Windows", "status": "IN_PROGRESS", "conclusion": null },
        { "name": "Linux", "status": "COMPLETED", "conclusion": "CANCELLED" },
        { "name": "Auditoría", "status": "COMPLETED", "conclusion": "SUCCESS" }
    ]);
    let (items, passed, failed, pending, state) = parse_checks(&rollup);
    assert_eq!((passed, failed, pending), (1, 2, 1));
    assert_eq!(state, "failure");
    assert_eq!(items.len(), 4);
    // Un rollup ausente nunca se trata como verde.
    let (_, _, _, _, unknown_state) = parse_checks(&serde_json::Value::Null);
    assert_eq!(unknown_state, "unknown");
}
