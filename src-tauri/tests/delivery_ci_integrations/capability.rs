//! LAR-09: `github.ci` correlaciona el diagnóstico con el commit pedido sin depender de
//! mayúsculas y sin pánicos ante un `head_sha` no confiable.
use std::panic::{catch_unwind, AssertUnwindSafe};

use super::*;

const FULL: &str = "abcdef0123456789abcdef0123456789abcdef01";

#[test]
fn lar09_expected_sha_is_compared_exactly_but_case_insensitively() {
    assert_eq!(stale_sha(FULL, None), None);
    assert_eq!(stale_sha(FULL, Some("")), None);
    assert_eq!(stale_sha(FULL, Some(FULL)), None);
    assert_eq!(stale_sha(FULL, Some(&FULL.to_ascii_uppercase())), None, "el mismo commit no es obsoleto");
    let other = stale_sha(FULL, Some("1111111111111111111111111111111111111111")).unwrap();
    assert!(other.starts_with("github_ci_stale_sha"), "{other}");
    // Un prefijo no es el commit exacto.
    assert!(stale_sha(FULL, Some(&FULL[..7])).is_some());
}

#[test]
fn lar09_untrusted_shas_never_panic() {
    for (observed, expected) in [(FULL, "ñññññññññ"), ("ééééééé", FULL), ("", "ñ")] {
        let out = catch_unwind(AssertUnwindSafe(|| stale_sha(observed, Some(expected))))
            .unwrap_or_else(|_| panic!("stale_sha entró en pánico con {observed:?} / {expected:?}"));
        assert!(out.is_some_and(|m| m.starts_with("github_ci_stale_sha")));
    }
}
