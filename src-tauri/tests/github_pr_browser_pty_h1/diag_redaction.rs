//! LAR-09 / CA-08: el diagnóstico estructurado no puede filtrar secretos en
//! `stderr`, ni en el mensaje ni en los campos. Sin red ni procesos.

use serde_json::json;

use super::*;

#[test]
fn detecta_bearer_sin_cabecera_y_pares_clave_valor() {
    for line in [
        "curl -H 'X-Trace: 1' --oauth2 Bearer abcdefgh12345678",
        "token=s3cr3tvalue",
        "GITHUB_TOKEN: ghx-no-prefijo-conocido",
        "password=hunter22",
        "{\"password\": \"x1y2z3\"}",
        "db_passwd=abc123",
        "client_secret=abcdef",
        "api_key=AIzaSyFakeValue",
        "clonando https://usuario:clave@github.com/o/r.git",
        "Authorization: Bearer corto1",
        "ghp_abcdefgh123456",
    ] {
        assert!(line_has_secret(line), "debería detectarse como secreto: {line}");
    }
}

#[test]
fn no_redacta_texto_inocuo() {
    for line in [
        "tokens procesados: 5",
        "token=",
        "password reset enviado",
        "Using bearer auth",
        "error: test failed",
        "https://github.com/o/r/actions/runs/1",
    ] {
        assert!(!line_has_secret(line), "no debería redactarse: {line}");
    }
}

#[test]
fn el_registro_redacta_mensaje_y_campos_anidados() {
    let rec = record(
        Level::Warn,
        "remote",
        "fallo con token=abcdef123",
        json!({
            "error": "Authorization: Bearer secreto-123",
            "token": "valor-opaco",
            "nested": { "list": ["ok", "password=hunter22"], "n": 3 },
            "safe": "sin secretos",
        }),
    );
    let text = rec.to_string();
    for leaked in ["abcdef123", "secreto-123", "valor-opaco", "hunter22"] {
        assert!(!text.contains(leaked), "el diagnóstico filtra «{leaked}»: {text}");
    }
    assert_eq!(rec["fields"]["safe"], "sin secretos");
    assert_eq!(rec["fields"]["nested"]["n"], 3);
    assert_eq!(rec["fields"]["nested"]["list"][0], "ok");
    assert_eq!(rec["level"], "warn");
    assert_eq!(rec["target"], "remote");
}
