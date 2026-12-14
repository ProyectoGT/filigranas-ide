//! RF-18 / LAR-CA-01..LAR-CA-10: coautoría de producto y procedencia verificable.
//!
//! - Procedencia mínima (`commit_provenance`): proveedor y modelo efectivos,
//!   proyecto, checkout, sesión/tarea/ejecución y rutas relativas atribuibles.
//!   Nunca prompts, tokens, rutas personales ni contenido de chats.
//! - Mapa configurable de identidades (`coauthor_identities`): proveedor +
//!   patrón de modelo → nombre y correo de coautoría. Los valores por defecto
//!   son marcadores desactivados (DEC-05 pendiente), no cuentas reales.
//! - Atribución estricta por lo preparado (`git diff --cached`), vista previa
//!   editable, reconciliación de trailers y verificación del objeto Git.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::git::git;
use crate::{err, AppState, CmdResult};

pub const TRAILER: &str = "Co-authored-by";
const HOOK_MARK: &str = "# filigranas-managed: coautoria LAR-CA-06";
/// Selectores o enrutadores de modelos: nunca son coautores por haber
/// elegido el modelo (LAR-CA-02).
const SELECTORS: [&str; 3] = ["jev", "typesafe", "type-safe"];
/// Marcadores por defecto (DEC-05 pendiente): desactivados y con el dominio
/// reservado `.invalid` (RFC 2606). Hay que configurarlos antes de activarlos.
const DEFAULT_IDENTITIES: [(&str, &str, &str, &str); 2] = [
    ("claude", "*", "{model}", "configura-claude@coautoria.invalid"),
    ("codex", "*", "{model}", "configura-codex@coautoria.invalid"),
];
const UNKNOWN_MODELS: [&str; 5] = ["", "unknown", "desconocido", "?", "n/a"];

pub fn seed_defaults(conn: &Connection) -> rusqlite::Result<()> {
    for (provider, pattern, name, email) in DEFAULT_IDENTITIES {
        conn.execute(
            "INSERT OR IGNORE INTO coauthor_identities(provider,model_pattern,display_name,email,enabled,is_default)
             VALUES(?1,?2,?3,?4,0,1)",
            params![provider, pattern, name, email],
        )?;
    }
    Ok(())
}

// ── limpieza de secretos, prompts y rutas personales (LAR-CA-10) ─────────

const TOKEN_PREFIXES: [&str; 11] =
    ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "sk-ant-", "sk-", "xoxb-", "xoxp-", "glpat-"];
const CRED_KEYS: [&str; 9] =
    ["password", "passwd", "token", "secret", "api_key", "apikey", "access_token", "authorization", "bearer"];
const PROMPT_PREFIXES: [&str; 5] = ["prompt:", "system prompt:", "user prompt:", "<prompt>", "<system>"];
const PERSONAL_PREFIXES: [&str; 3] = ["/Users/", "/home/", "C:\\Users\\"];

fn looks_secret(v: &str) -> bool {
    v.len() >= 12
        && v.chars().any(|c| c.is_ascii_digit())
        && v.chars().any(|c| c.is_ascii_alphabetic())
        && v.chars().all(|c| c.is_ascii_alphanumeric() || "-_./+=".contains(c))
}

enum Word {
    Keep,
    Secret,
    Path,
    KeyValue(String),
    KeyThenValue,
}

fn classify(word: &str) -> Word {
    let core = word.trim_matches(|c: char| "\"'`()[]{}<>,;".contains(c));
    let path = core.strip_prefix("file://").unwrap_or(core);
    if PERSONAL_PREFIXES.iter().any(|p| path.starts_with(p)) {
        return Word::Path;
    }
    if TOKEN_PREFIXES.iter().any(|p| core.starts_with(p) && core.len() >= p.len() + 16) && looks_secret(core) {
        return Word::Secret;
    }
    if core.len() == 20 && core.starts_with("AKIA") && core.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
        return Word::Secret;
    }
    if let Some((k, v)) = core.split_once('=') {
        let key = k.trim_start_matches('-').to_ascii_lowercase();
        if CRED_KEYS.contains(&key.as_str()) && v.len() >= 6 {
            return Word::KeyValue(k.to_string());
        }
    }
    let lower = core.to_ascii_lowercase();
    if CRED_KEYS.contains(&lower.trim_end_matches(':')) && (lower.ends_with(':') || lower == "bearer") {
        return Word::KeyThenValue;
    }
    Word::Keep
}

/// Redacta tokens, credenciales, claves privadas, prompts y rutas personales.
/// Devuelve el texto limpio y lo que se encontró (sin el valor).
pub fn scrub(text: &str) -> (String, Vec<String>) {
    let mut kinds = BTreeSet::new();
    let mut out = Vec::new();
    let mut in_key = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("-----BEGIN") && t.contains("PRIVATE KEY") {
            in_key = !t.contains("-----END");
            kinds.insert("una clave privada");
            out.push("[clave privada omitida]".to_string());
            continue;
        }
        if in_key {
            in_key = !t.starts_with("-----END");
            continue;
        }
        let lower = t.to_lowercase();
        if PROMPT_PREFIXES.iter().any(|p| lower.starts_with(p)) {
            kinds.insert("un prompt");
            out.push("[prompt omitido]".to_string());
            continue;
        }
        let mut pending = false;
        let mut rebuilt = Vec::new();
        for w in line.split(' ') {
            if pending && !w.is_empty() {
                pending = false;
                let core = w.trim_matches(|c: char| "\"'`()[]{}<>,;".contains(c));
                if looks_secret(core) {
                    kinds.insert("una credencial");
                    rebuilt.push("[redactado]".to_string());
                    continue;
                }
            }
            match classify(w) {
                Word::Keep => rebuilt.push(w.to_string()),
                Word::Secret => {
                    kinds.insert("un token de acceso");
                    rebuilt.push("[redactado]".to_string());
                }
                Word::Path => {
                    kinds.insert("una ruta personal");
                    rebuilt.push("[ruta-personal]".to_string());
                }
                Word::KeyValue(k) => {
                    kinds.insert("una credencial");
                    rebuilt.push(format!("{k}=[redactado]"));
                }
                Word::KeyThenValue => {
                    pending = true;
                    rebuilt.push(w.to_string());
                }
            }
        }
        out.push(rebuilt.join(" "));
    }
    let mut cleaned = out.join("\n");
    if text.ends_with('\n') {
        cleaned.push('\n');
    }
    (cleaned, kinds.into_iter().map(str::to_string).collect())
}

// ── mensajes y trailers (LAR-CA-02, LAR-CA-04, LAR-CA-07) ─────────────────

pub type Trailer = (String, String);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Parsed {
    /// Asunto y cuerpo, sin el bloque final de trailers.
    pub head: String,
    pub trailers: Vec<Trailer>,
}

fn trailer_line(line: &str) -> Option<Trailer> {
    let (k, v) = line.split_once(':')?;
    let ok = !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !v.trim().is_empty();
    ok.then(|| (k.to_string(), v.trim().to_string()))
}

/// Separa el bloque final de trailers (último párrafo con solo líneas
/// `Clave: valor`). Ignora las líneas de comentario de Git.
pub fn parse_message(msg: &str) -> Parsed {
    let lines: Vec<&str> = msg.lines().filter(|l| !l.starts_with('#')).collect();
    let end = lines.iter().rposition(|l| !l.trim().is_empty()).map_or(0, |i| i + 1);
    let lines = &lines[..end];
    if let Some(blank) = lines.iter().rposition(|l| l.trim().is_empty()) {
        let block = &lines[blank + 1..];
        let head_ok = lines[..blank].iter().any(|l| !l.trim().is_empty());
        if head_ok && !block.is_empty() {
            if let Some(trailers) = block.iter().map(|l| trailer_line(l)).collect::<Option<Vec<_>>>() {
                return Parsed { head: lines[..blank].join("\n").trim_end().to_string(), trailers };
            }
        }
    }
    Parsed { head: lines.join("\n").trim_end().to_string(), trailers: Vec::new() }
}

/// Correo de un valor `Nombre <correo>`.
pub fn email_of(value: &str) -> Option<String> {
    let v = value.trim();
    let open = v.rfind('<')?;
    let inner = v.strip_suffix('>')?.get(open + 1..)?;
    valid_email(inner).then(|| inner.to_ascii_lowercase())
}

fn valid_email(e: &str) -> bool {
    let Some((user, domain)) = e.split_once('@') else { return false };
    !user.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !e.chars().any(|c| c.is_whitespace() || "<>,;\"'".contains(c))
        && !domain.contains('@')
}

fn is_coauthor(key: &str) -> bool {
    key.eq_ignore_ascii_case(TRAILER)
}

fn same_trailer(a: &Trailer, b: &Trailer) -> bool {
    if is_coauthor(&a.0) && is_coauthor(&b.0) {
        match (email_of(&a.1), email_of(&b.1)) {
            (Some(x), Some(y)) => x == y,
            _ => a.1 == b.1,
        }
    } else {
        a.0.eq_ignore_ascii_case(&b.0) && a.1 == b.1
    }
}

fn push_trailer(list: &mut Vec<Trailer>, t: Trailer) {
    if !list.iter().any(|x| same_trailer(x, &t)) {
        list.push(t);
    }
}

fn render(head: &str, trailers: &[Trailer]) -> String {
    let mut out = head.trim_end().to_string();
    if !trailers.is_empty() {
        out.push_str("\n\n");
        out.push_str(&trailers.iter().map(|(k, v)| format!("{k}: {v}")).collect::<Vec<_>>().join("\n"));
    }
    out.push('\n');
    out
}

/// Añade trailers sin perder los previos (sign-offs, coautores, otros) y
/// deduplicando coautores por correo.
pub fn merge_trailers(msg: &str, extra: impl IntoIterator<Item = Trailer>) -> String {
    let parsed = parse_message(msg);
    let mut list = Vec::new();
    for t in parsed.trailers.into_iter().chain(extra) {
        push_trailer(&mut list, t);
    }
    render(&parsed.head, &list)
}

/// `amend`, `squash`, `rebase` o `cherry-pick`: conserva el asunto y cuerpo
/// de `base` y reúne los trailers de todos los mensajes (LAR-CA-07).
pub fn reconcile_messages(base: &str, others: &[String]) -> String {
    merge_trailers(base, others.iter().flat_map(|m| parse_message(m).trailers))
}

fn compose(subject: &str, body: &str) -> String {
    let subject = subject.lines().next().unwrap_or("").trim();
    let body = body.trim();
    if body.is_empty() {
        format!("{subject}\n")
    } else {
        format!("{subject}\n\n{body}\n")
    }
}

/// Validador común previo al commit (LAR-CA-06, LAR-CA-10).
pub fn validate_outgoing(msg: &str) -> Vec<String> {
    let mut issues: Vec<String> = scrub(msg).1.into_iter().map(|k| format!("el mensaje contiene {k}")).collect();
    for (k, v) in parse_message(msg).trailers.iter().filter(|(k, _)| is_coauthor(k)) {
        match email_of(v) {
            None => issues.push(format!("trailer mal formado «{k}: {v}» (se espera «{TRAILER}: NOMBRE <CORREO>»)")),
            Some(e) if e.ends_with(".invalid") => {
                issues.push(format!("«{v}» usa un correo de marcador sin configurar (DEC-05)"))
            }
            Some(_) => {}
        }
    }
    issues
}

/// Mensaje real del objeto Git, byte a byte (sin el salto que añade `%B`).
pub fn object_message(repo: &Path, rev: &str) -> CmdResult<String> {
    let oid = crate::pr::value(repo, &["rev-parse", "--verify", &format!("{rev}^{{commit}}")])?;
    let raw = git(repo, &["cat-file", "commit", &oid])?;
    let raw = String::from_utf8_lossy(&raw);
    Ok(raw.split_once("\n\n").map(|(_, m)| m.to_string()).unwrap_or_default())
}

/// LAR-CA-08: el mensaje del objeto `HEAD` conserva los trailers previstos y
/// cumple la política.
pub fn verify_head_message(repo: &Path, intended: &str) -> Vec<String> {
    let actual = match object_message(repo, "HEAD") {
        Ok(m) => m,
        Err(e) => return vec![format!("no se pudo leer el objeto Git: {e}")],
    };
    let mut issues = validate_outgoing(&actual);
    let present = parse_message(&actual).trailers;
    for t in parse_message(intended).trailers {
        if !present.iter().any(|p| same_trailer(p, &t)) {
            issues.push(format!("falta «{}: {}» en el objeto Git", t.0, t.1));
        }
    }
    issues
}

// ── identidades (LAR-CA-02, LAR-CA-03) ───────────────────────────────────

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub provider: String,
    /// Exacto, prefijo terminado en `*` o `*` para cualquier modelo.
    pub model_pattern: String,
    /// Nombre legible; `{model}` se sustituye por el modelo efectivo.
    pub display_name: String,
    pub email: String,
    pub enabled: bool,
    #[serde(default)]
    pub is_default: bool,
}

pub fn identities(conn: &Connection) -> CmdResult<Vec<Identity>> {
    let mut q = conn
        .prepare(
            "SELECT provider,model_pattern,display_name,email,enabled,is_default FROM coauthor_identities
             ORDER BY provider, model_pattern",
        )
        .map_err(err)?;
    let rows = q
        .query_map([], |r| {
            Ok(Identity {
                provider: r.get(0)?,
                model_pattern: r.get(1)?,
                display_name: r.get(2)?,
                email: r.get(3)?,
                enabled: r.get(4)?,
                is_default: r.get(5)?,
            })
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}

fn clean_field(name: &str, value: &str, max: usize) -> CmdResult<String> {
    let v = value.trim();
    if v.chars().count() > max || v.chars().any(char::is_control) {
        return Err(format!("{name} no es válido"));
    }
    if !scrub(v).1.is_empty() {
        return Err(format!("{name} contiene datos sensibles (LAR-CA-10)"));
    }
    Ok(v.to_string())
}

fn provider_key(provider: &str) -> CmdResult<String> {
    let p = clean_field("el proveedor", provider, 60)?.to_ascii_lowercase();
    if p.is_empty() || p.contains(char::is_whitespace) {
        return Err("el proveedor no es válido".into());
    }
    if SELECTORS.contains(&p.as_str()) {
        return Err(format!("{p} solo selecciona o enruta el modelo: registra el proveedor y modelo efectivos (LAR-CA-02)"));
    }
    Ok(p)
}

pub fn save_identity(conn: &Connection, id: &Identity) -> CmdResult<()> {
    let provider = provider_key(&id.provider)?;
    let pattern = clean_field("el patrón de modelo", &id.model_pattern, 120)?;
    if pattern.is_empty() || pattern.strip_suffix('*').unwrap_or(&pattern).contains('*') || pattern.contains(char::is_whitespace) {
        return Err("el patrón de modelo admite un nombre exacto, un prefijo terminado en * o *".into());
    }
    let name = clean_field("el nombre", &id.display_name, 120)?;
    if name.is_empty() || name.contains(['<', '>']) {
        return Err("el nombre de coautoría no es válido".into());
    }
    let email = clean_field("el correo", &id.email, 200)?;
    if !valid_email(&email) {
        return Err(format!("«{email}» no es un correo válido"));
    }
    if id.enabled && email.to_ascii_lowercase().ends_with(".invalid") {
        return Err("configura un correo documentado o autorizado antes de activar la identidad (DEC-05)".into());
    }
    conn.execute(
        "INSERT INTO coauthor_identities(provider,model_pattern,display_name,email,enabled,is_default) VALUES(?1,?2,?3,?4,?5,0)
         ON CONFLICT(provider,model_pattern) DO UPDATE SET display_name=excluded.display_name,email=excluded.email,
           enabled=excluded.enabled,is_default=0",
        params![provider, pattern, name, email, id.enabled],
    )
    .map_err(err)?;
    Ok(())
}

pub fn reset_identities(conn: &Connection) -> CmdResult<()> {
    conn.execute("DELETE FROM coauthor_identities", []).map_err(err)?;
    seed_defaults(conn).map_err(err)
}

fn pattern_score(pattern: &str, model: Option<&str>) -> Option<usize> {
    if pattern == "*" {
        return Some(0);
    }
    let model = model?.to_ascii_lowercase();
    let pattern = pattern.to_ascii_lowercase();
    match pattern.strip_suffix('*') {
        Some(prefix) => model.starts_with(prefix).then_some(prefix.len()),
        None => (model == pattern).then_some(usize::MAX),
    }
}

pub fn resolve(conn: &Connection, provider: &str, model: Option<&str>) -> CmdResult<Option<Identity>> {
    Ok(identities(conn)?
        .into_iter()
        .filter(|i| i.provider.eq_ignore_ascii_case(provider))
        .filter_map(|i| pattern_score(&i.model_pattern, model).map(|s| (s, i)))
        .max_by_key(|(s, _)| *s)
        .map(|(_, i)| i))
}

fn display(id: &Identity, provider: &str, model: Option<&str>) -> String {
    let model = model.map_or_else(|| format!("{provider} (versión desconocida)"), str::to_string);
    id.display_name.replace("{model}", &model)
}

// ── procedencia (LAR-CA-01, LAR-CA-10) ───────────────────────────────────

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProvenanceInput {
    /// Proveedor efectivo (claude, codex…), no el selector.
    pub provider: String,
    /// Modelo efectivo; `None` si el proveedor no lo revela.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub run_id: Option<String>,
    /// Rutas relativas al checkout modificadas por el agente.
    pub files: Vec<String>,
}

fn normalize_rel(path: &str) -> CmdResult<String> {
    let p = path.trim().trim_start_matches("./").replace('\\', "/");
    let bad = p.is_empty()
        || p.starts_with('/')
        || p.starts_with('~')
        || p.chars().nth(1) == Some(':')
        || p.split('/').any(|c| c == ".." || c.is_empty())
        || p.chars().any(char::is_control);
    if bad {
        return Err(format!("«{path}» no es una ruta relativa dentro del repositorio"));
    }
    Ok(p)
}

fn optional_id(name: &str, v: &Option<String>) -> CmdResult<Option<String>> {
    v.as_deref().map(|s| clean_field(name, s, 120)).transpose().map(|o| o.filter(|s| !s.is_empty()))
}

/// Registra la procedencia de los archivos modificados por un agente.
pub fn record_provenance(conn: &Connection, project: &str, checkout: &str, input: &ProvenanceInput) -> CmdResult<usize> {
    let provider = provider_key(&input.provider)?;
    let model = input
        .model
        .as_deref()
        .map(|m| clean_field("el modelo", m, 120))
        .transpose()?
        .filter(|m| !UNKNOWN_MODELS.contains(&m.to_ascii_lowercase().as_str()));
    let session = optional_id("la sesión", &input.session_id)?;
    let task = optional_id("la tarea", &input.task_id)?;
    let run = optional_id("la ejecución", &input.run_id)?;
    let files: BTreeSet<String> = input.files.iter().map(|f| normalize_rel(f)).collect::<CmdResult<_>>()?;
    if files.is_empty() {
        return Err("la procedencia necesita al menos un archivo modificado".into());
    }
    for f in &files {
        conn.execute(
            "INSERT INTO commit_provenance(project,checkout,provider,model,model_known,session_id,task_id,run_id,path)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![project, checkout, provider, model, model.is_some(), session, task, run, f],
        )
        .map_err(err)?;
    }
    Ok(files.len())
}

fn pending_provenance(conn: &Connection, project: &str, checkout: &str, path: &str) -> CmdResult<Vec<(String, Option<String>)>> {
    let mut q = conn
        .prepare(
            "SELECT provider, model FROM commit_provenance
             WHERE project=?1 AND checkout=?2 AND path=?3 AND consumed_oid IS NULL
             GROUP BY provider, model ORDER BY MIN(id)",
        )
        .map_err(err)?;
    let rows = q.query_map(params![project, checkout, path], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}

fn consume(conn: &Connection, project: &str, checkout: &str, oid: &str, paths: &[String]) -> CmdResult<()> {
    for p in paths {
        conn.execute(
            "UPDATE commit_provenance SET consumed_oid=?4 WHERE project=?1 AND checkout=?2 AND path=?3 AND consumed_oid IS NULL",
            params![project, checkout, p, oid],
        )
        .map_err(err)?;
    }
    Ok(())
}

pub fn record_attribution(conn: &Connection, project: &str, checkout: &str, oid: &str, mode: &str, coauthors: &[Coauthor]) -> CmdResult<()> {
    let list = serde_json::to_string(&coauthors.iter().map(|c| format!("{} <{}>", c.name, c.email)).collect::<Vec<_>>()).map_err(err)?;
    conn.execute(
        "INSERT INTO commit_attribution(project,checkout,oid,mode,coauthors) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(project,oid) DO UPDATE SET checkout=excluded.checkout,mode=excluded.mode,coauthors=excluded.coauthors",
        params![project, checkout, oid, mode, list],
    )
    .map_err(err)?;
    Ok(())
}

// ── vista previa (LAR-CA-04, LAR-CA-05, LAR-CA-09) ───────────────────────

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Coauthor {
    pub name: String,
    pub email: String,
    pub provider: String,
    pub model: Option<String>,
    pub model_known: bool,
    pub files: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub subject: String,
    pub body: String,
    pub coauthors: Vec<Coauthor>,
    pub manual_no_ai: bool,
    pub needs_human_confirmation: bool,
    pub reasons: Vec<String>,
    pub staged: Vec<String>,
    pub unattributed: Vec<String>,
    /// Mensaje final: asunto, cuerpo, línea en blanco y un
    /// `Co-authored-by: NAME <EMAIL>` por coautor.
    pub message: String,
}

fn note(reasons: &mut Vec<String>, r: String) {
    if !reasons.contains(&r) {
        reasons.push(r);
    }
}

pub fn staged_files(repo: &Path) -> CmdResult<Vec<String>> {
    let out = git(repo, &["diff", "--cached", "--name-only", "-z"])?;
    Ok(String::from_utf8_lossy(&out).split('\0').filter(|s| !s.is_empty()).map(str::to_string).collect())
}

/// Coautores del conjunto preparado según la procedencia de ese proyecto y
/// checkout; nunca por paneles, splits ni conversaciones.
pub fn preview_for(
    conn: &Connection,
    project: &str,
    checkout: &str,
    staged: &[String],
    subject: &str,
    body: &str,
    manual_no_ai: bool,
) -> CmdResult<Preview> {
    let mut reasons = Vec::new();
    let (subject, s_kinds) = scrub(subject.lines().next().unwrap_or("").trim());
    let (body, b_kinds) = scrub(body.trim());
    for k in s_kinds.into_iter().chain(b_kinds) {
        note(&mut reasons, format!("se redactó {k} del mensaje (LAR-CA-10)"));
    }
    let mut needs = false;
    if subject.is_empty() {
        needs = true;
        note(&mut reasons, "el commit necesita un asunto".into());
    }
    if staged.is_empty() {
        needs = true;
        note(&mut reasons, "no hay archivos preparados (staged)".into());
    }
    let mut coauthors: Vec<Coauthor> = Vec::new();
    let mut unattributed = Vec::new();
    let mut ai_paths = Vec::new();
    for path in staged {
        let rows = pending_provenance(conn, project, checkout, path)?;
        if rows.is_empty() {
            unattributed.push(path.clone());
            continue;
        }
        ai_paths.push(path.clone());
        for (provider, model) in rows {
            match resolve(conn, &provider, model.as_deref())? {
                Some(id) if id.enabled => {
                    if let Some(c) = coauthors.iter_mut().find(|c| c.email.eq_ignore_ascii_case(&id.email)) {
                        if !c.files.contains(path) {
                            c.files.push(path.clone());
                        }
                    } else {
                        coauthors.push(Coauthor {
                            name: display(&id, &provider, model.as_deref()),
                            email: id.email.clone(),
                            provider: provider.clone(),
                            model_known: model.is_some(),
                            model: model.clone(),
                            files: vec![path.clone()],
                        });
                    }
                }
                _ => {
                    needs = true;
                    let m = model.as_deref().unwrap_or("modelo desconocido");
                    note(&mut reasons, format!("{provider}/{m} no tiene una identidad de coautoría configurada y activa (LAR-CA-03)"));
                }
            }
        }
    }
    if manual_no_ai {
        coauthors.clear();
        if !ai_paths.is_empty() {
            needs = true;
            note(&mut reasons, format!("hay procedencia de IA registrada para {}: no puede registrarse como manual/sin IA", ai_paths.join(", ")));
        }
    } else if !unattributed.is_empty() {
        needs = true;
        note(
            &mut reasons,
            format!(
                "sin procedencia verificable para {}: requiere confirmación humana; no se declara manual por defecto (LAR-CA-05, LAR-CA-09)",
                unattributed.join(", ")
            ),
        );
    }
    let trailers = coauthors.iter().map(|c| (TRAILER.to_string(), format!("{} <{}>", c.name, c.email)));
    let message = merge_trailers(&compose(&subject, &body), trailers);
    let parsed = parse_message(&message);
    let body = parsed.head.split_once('\n').map(|(_, b)| b.trim().to_string()).unwrap_or_default();
    Ok(Preview {
        subject,
        body,
        coauthors,
        manual_no_ai,
        needs_human_confirmation: needs,
        reasons,
        staged: staged.to_vec(),
        unattributed,
        message,
    })
}

// ── integración con Larry (LAR-CA-05, LAR-CA-08) ─────────────────────────

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoauthorOptions {
    /// LAR-CA-09: commit sin intervención de modelos.
    #[serde(default)]
    pub manual_no_ai: bool,
    /// El usuario revisó la vista previa y confirma la atribución.
    #[serde(default)]
    pub human_confirmed: bool,
}

pub struct Prepared {
    pub message: String,
    pub coauthors: Vec<Coauthor>,
    /// `ai`, `manual`, `confirmed` o `unverified`.
    pub mode: &'static str,
    pub note: Option<String>,
}

/// Atribución de los commits de Larry en un proyecto y checkout.
pub struct LarryAttribution<'a> {
    pub db: &'a Mutex<Connection>,
    pub project: String,
    pub checkout: String,
    /// `None`: llamadores anteriores; añade los coautores verificables y deja
    /// el resto como pendiente de confirmación sin bloquear.
    pub options: Option<CoauthorOptions>,
}

impl LarryAttribution<'_> {
    /// `Ok(Err(motivo))`: detenerse antes de crear el commit.
    pub fn prepare(&self, staged: &[String], message: &str) -> CmdResult<Result<Prepared, String>> {
        let issues = validate_outgoing(message);
        if !issues.is_empty() {
            return Ok(Err(issues.join("; ")));
        }
        let (subject, body) = message.split_once('\n').unwrap_or((message, ""));
        let opts = self.options.unwrap_or_default();
        let conn = self.db.lock().map_err(err)?;
        let p = preview_for(&conn, &self.project, &self.checkout, staged, subject, body, opts.manual_no_ai)?;
        let reasons = p.reasons.join("; ");
        let (mode, note) = match (self.options, p.needs_human_confirmation) {
            (_, false) if opts.manual_no_ai => ("manual", None),
            (_, false) => ("ai", None),
            (_, true) if opts.manual_no_ai => return Ok(Err(reasons)),
            (Some(o), true) if o.human_confirmed => ("confirmed", Some(format!("atribución confirmada por el usuario: {reasons}"))),
            (Some(_), true) => return Ok(Err(format!("requiere confirmación humana: {reasons}"))),
            (None, true) => ("unverified", Some(format!("pendiente de confirmación humana: {reasons}"))),
        };
        Ok(Ok(Prepared { message: p.message, coauthors: p.coauthors, mode, note }))
    }

    pub fn committed(&self, oid: &str, staged: &[String], prepared: &Prepared) -> CmdResult<()> {
        let conn = self.db.lock().map_err(err)?;
        record_attribution(&conn, &self.project, &self.checkout, oid, prepared.mode, &prepared.coauthors)?;
        consume(&conn, &self.project, &self.checkout, oid, staged)
    }
}

// ── verificación de commits (LAR-CA-08) ──────────────────────────────────

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Verification {
    pub oid: String,
    /// `conforme`, `manual`, `pendiente` o `incumple`.
    pub status: String,
    /// Modo registrado; `None` para commits externos sin registro previo.
    pub mode: Option<String>,
    pub coauthors: Vec<String>,
    pub issues: Vec<String>,
}

fn commit_files(repo: &Path, oid: &str) -> CmdResult<Vec<String>> {
    let parent = format!("{oid}^1");
    let out = if git(repo, &["rev-parse", "--verify", "-q", &parent]).is_ok() {
        git(repo, &["diff", "--name-only", "-z", &parent, oid])?
    } else {
        git(repo, &["diff-tree", "--root", "--no-commit-id", "--name-only", "-r", "-z", oid])?
    };
    Ok(String::from_utf8_lossy(&out).split('\0').filter(|s| !s.is_empty()).map(str::to_string).collect())
}

/// Verifica un commit ya creado (de Larry, nativo de un agente o externo).
/// Nunca inventa un modelo: sin procedencia verificable queda incumplido.
pub fn verify_commit(conn: &Connection, project: &str, checkout: &str, repo: &Path, rev: &str) -> CmdResult<Verification> {
    let oid = crate::pr::value(repo, &["rev-parse", "--verify", &format!("{rev}^{{commit}}")])?;
    let message = object_message(repo, &oid)?;
    let mut issues = validate_outgoing(&message);
    let present: Vec<Trailer> = parse_message(&message).trailers.into_iter().filter(|(k, _)| is_coauthor(k)).collect();
    let coauthors = present.iter().map(|(_, v)| v.clone()).collect();
    let row: Option<(String, String)> = conn
        .query_row("SELECT mode, coauthors FROM commit_attribution WHERE project=?1 AND oid=?2", params![project, oid], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()
        .map_err(err)?;
    let has = |value: &str| present.iter().any(|p| same_trailer(p, &(TRAILER.to_string(), value.to_string())));
    let mode = match row {
        Some((mode, list)) => {
            let expected: Vec<String> = serde_json::from_str(&list).unwrap_or_default();
            for e in expected.iter().filter(|e| !has(e)) {
                issues.push(format!("falta «{TRAILER}: {e}» registrado por Larry"));
            }
            if mode == "unverified" {
                issues.push("procedencia sin confirmar: requiere revisión humana (LAR-CA-05)".into());
            }
            Some(mode)
        }
        None => {
            let files = commit_files(repo, &oid)?;
            let mut expected = Vec::new();
            let mut unattributed = Vec::new();
            for f in &files {
                let rows = pending_provenance(conn, project, checkout, f)?;
                if rows.is_empty() {
                    unattributed.push(f.clone());
                }
                for (provider, model) in rows {
                    match resolve(conn, &provider, model.as_deref())? {
                        Some(id) if id.enabled => {
                            let value = format!("{} <{}>", display(&id, &provider, model.as_deref()), id.email);
                            if !expected.iter().any(|e: &Coauthor| e.email.eq_ignore_ascii_case(&id.email)) {
                                expected.push(Coauthor {
                                    name: display(&id, &provider, model.as_deref()),
                                    email: id.email.clone(),
                                    provider: provider.clone(),
                                    model: model.clone(),
                                    model_known: model.is_some(),
                                    files: vec![f.clone()],
                                });
                            }
                            if !has(&value) {
                                issues.push(format!("falta «{TRAILER}: {value}» por la procedencia de {f}"));
                            }
                        }
                        _ => issues.push(format!("{provider} no tiene identidad de coautoría configurada y activa")),
                    }
                }
            }
            if expected.is_empty() {
                issues.push("commit externo sin atribución verificable: resuélvelo (no se inventa un modelo)".into());
            } else if !unattributed.is_empty() {
                issues.push(format!("sin procedencia verificable para {}", unattributed.join(", ")));
            }
            if issues.is_empty() {
                // Commit nativo de un agente con procedencia y trailers completos.
                record_attribution(conn, project, checkout, &oid, "native", &expected)?;
                consume(conn, project, checkout, &oid, &files)?;
                Some("native".to_string())
            } else {
                None
            }
        }
    };
    let status = if !issues.is_empty() {
        if mode.as_deref() == Some("unverified") { "pendiente" } else { "incumple" }
    } else if mode.as_deref() == Some("manual") {
        "manual"
    } else {
        "conforme"
    };
    Ok(Verification { oid, status: status.into(), mode, coauthors, issues })
}

// ── hook gestionado opcional (LAR-CA-06) ─────────────────────────────────

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookOutcome {
    pub installed: bool,
    pub path: String,
    pub detail: String,
}

const HOOK: &str = "#!/bin/sh
# filigranas-managed: coautoria LAR-CA-06
# Validación local de coautoría (no sustituye a CI: `--no-verify` la omite).
msg=\"$1\"
if grep -E -q '(ghp_|gho_|ghs_|ghu_|github_pat_|sk-ant-|xoxb-|xoxp-|glpat-)[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----' \"$msg\"; then
  echo 'Filigranas: el mensaje contiene un posible secreto (LAR-CA-10)' >&2
  exit 1
fi
if grep -i -E '^co-authored-by:' \"$msg\" | grep -v -E '<[^<> @]+@[^<> @]+\\.[^<> @]+>[[:space:]]*$' >/dev/null; then
  echo 'Filigranas: Co-authored-by mal formado (NOMBRE <CORREO>)' >&2
  exit 1
fi
exit 0
";

/// Instala `commit-msg` en el repositorio del proyecto solo con
/// consentimiento y nunca sobre un hook existente.
pub fn install_hook(repo: &Path, consent: bool) -> CmdResult<HookOutcome> {
    let rel = crate::pr::value(repo, &["rev-parse", "--git-path", "hooks/commit-msg"])?;
    let path = if Path::new(&rel).is_absolute() { PathBuf::from(&rel) } else { repo.join(&rel) };
    let shown = path.to_string_lossy().into_owned();
    if let Ok(current) = std::fs::read_to_string(&path) {
        let ours = current.contains(HOOK_MARK);
        let detail = if ours { "el hook gestionado ya estaba instalado" } else { "ya existe un hook commit-msg: no se sobrescribe" };
        return Ok(HookOutcome { installed: ours, path: shown, detail: detail.into() });
    }
    if path.exists() {
        return Ok(HookOutcome { installed: false, path: shown, detail: "ya existe algo en la ruta del hook: no se toca".into() });
    }
    if !consent {
        return Ok(HookOutcome { installed: false, path: shown, detail: "falta el consentimiento expreso para instalar el hook".into() });
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(err)?;
    }
    std::fs::write(&path, HOOK).map_err(err)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).map_err(err)?;
    }
    Ok(HookOutcome { installed: true, path: shown, detail: "hook commit-msg gestionado instalado".into() })
}

// ── comandos ─────────────────────────────────────────────────────────────

fn locate(app: &AppHandle, project: &str, session: Option<i64>) -> CmdResult<(String, PathBuf)> {
    let state = app.state::<AppState>();
    let project = crate::workspace::project_path(&*state.db.lock().map_err(err)?, project)?;
    let dir = crate::isolate::work_dir(&state, &project, session)?;
    Ok((project, dir))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

#[tauri::command]
pub async fn delivery_record_provenance(app: AppHandle, project: String, session: Option<i64>, input: ProvenanceInput) -> CmdResult<usize> {
    blocking(move || {
        let (project, dir) = locate(&app, &project, session)?;
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        record_provenance(&conn, &project, &dir.to_string_lossy(), &input)
    })
    .await
}

#[tauri::command]
pub fn delivery_coauthor_identities(app: AppHandle) -> CmdResult<Vec<Identity>> {
    identities(&*app.state::<AppState>().db.lock().map_err(err)?)
}

#[tauri::command]
pub fn delivery_save_coauthor_identity(app: AppHandle, identity: Identity) -> CmdResult<Vec<Identity>> {
    let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
    save_identity(&conn, &identity)?;
    identities(&conn)
}

#[tauri::command]
pub fn delivery_reset_coauthor_identities(app: AppHandle) -> CmdResult<Vec<Identity>> {
    let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
    reset_identities(&conn)?;
    identities(&conn)
}

#[tauri::command]
pub async fn delivery_preview_coauthors(
    app: AppHandle,
    project: String,
    session: Option<i64>,
    subject: String,
    body: Option<String>,
    manual_no_ai: Option<bool>,
) -> CmdResult<Preview> {
    blocking(move || {
        let (project, dir) = locate(&app, &project, session)?;
        let staged = staged_files(&dir)?;
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        preview_for(&conn, &project, &dir.to_string_lossy(), &staged, &subject, body.as_deref().unwrap_or(""), manual_no_ai.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub async fn delivery_verify_commit_policy(app: AppHandle, project: String, session: Option<i64>, rev: Option<String>) -> CmdResult<Verification> {
    blocking(move || {
        let (project, dir) = locate(&app, &project, session)?;
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        verify_commit(&conn, &project, &dir.to_string_lossy(), &dir, rev.as_deref().unwrap_or("HEAD"))
    })
    .await
}

#[tauri::command]
pub fn delivery_reconcile_trailers(base: String, others: Vec<String>) -> CmdResult<String> {
    Ok(reconcile_messages(&base, &others))
}

#[tauri::command]
pub async fn delivery_coauthor_hook_install(app: AppHandle, project: String, session: Option<i64>, consent: bool) -> CmdResult<HookOutcome> {
    blocking(move || install_hook(&locate(&app, &project, session)?.1, consent)).await
}

/// LAR-CA-01..LAR-CA-10: casos de aceptación de la especificación v4.1.
#[cfg(test)]
#[path = "../../tests/coautoria_lar_ca/casos.rs"]
mod casos;
