//! Motor efectivo de permisos de cada sesión y proyecto en Filigranas.
//!
//! Cuatro modos reales:
//! - `readonly` (Solo lectura): permite consultar e investigar sin modificar archivos ni ejecutar comandos con escritura.
//! - `ask` (Con autorización): solicita confirmación explícita al usuario.
//! - `auto` (Automático): aprueba lecturas, ediciones dentro del proyecto y comandos seguros de verificación/lectura dentro del alcance.
//! - `full` (Control total, por defecto): acceso total sin interrupciones, equivalente a omitir los permisos
//!   del proveedor. Solo conserva los guardrails superiores: bloqueo del Project Manager, operaciones
//!   catastróficas y publicación remota (push, PR, merge), que exige la aprobación de Entrega.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;
use tauri::State;

use crate::{err, AppState, CmdResult};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Mode {
    ReadOnly,
    /// H0 / HALL-057: las sesiones en host arrancan en modo seguro `Con autorización` (`ask`).
    /// `Control total` (`full`) sigue disponible por selección explícita o dentro de Docker Sandboxes.
    #[default]
    Ask,
    Auto,
    Full,
}

impl Mode {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "readonly" => Some(Self::ReadOnly),
            "ask" => Some(Self::Ask),
            "auto" => Some(Self::Auto),
            "full" => Some(Self::Full),
            _ => None,
        }
    }

    /// Orden de permisividad: Solo lectura < Con autorización < Automático < Control total.
    fn rank(self) -> u8 {
        match self { Self::ReadOnly => 0, Self::Ask => 1, Self::Auto => 2, Self::Full => 3 }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::ReadOnly => "readonly",
            Self::Ask => "ask",
            Self::Auto => "auto",
            Self::Full => "full",
        }
    }
}

/// Qué pide el agente, reducido a lo que importa para aplicar la política.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Read,
    Edit,
    Exec,
    /// Red, borrados u otras herramientas externas.
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PolicyDecision {
    /// Aprobado automáticamente por Filigranas según el modo vigente.
    Allow,
    /// Debe mostrarse al usuario indicando origen y motivo.
    Ask { origin: &'static str, reason: Option<String> },
    /// Prohibido por una política superior (Solo lectura, PM o protección destructiva).
    DenyPolicy { origin: &'static str, reason: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum Scope {
    Session(i64),
    Project(String),
}

#[derive(Default)]
pub struct Modes(Mutex<HashMap<Scope, Mode>>);

impl Modes {
    pub fn get(&self, session: i64) -> Mode {
        self.0.lock().ok().and_then(|m| m.get(&Scope::Session(session)).copied()).unwrap_or_default()
    }

    /// Al arrancar (F03, D02): recupera los niveles efectivos guardados y aplica el
    /// techo de cada padre a sus hijas, aunque no se monte ninguna vista. Así un turno
    /// en cola, una subsesión nueva o una delegación del PM nunca arrancan por encima.
    pub fn load(conn: &rusqlite::Connection) -> Self {
        let modes = Self::default();
        let Ok(mut map) = modes.0.lock() else { return modes };
        let rows = |sql: &str| -> Vec<(i64, Option<i64>, Option<String>)> {
            conn.prepare(sql).and_then(|mut st| st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect())
                .unwrap_or_default()
        };
        let sessions = rows("SELECT s.id, s.parent_session, m.mode FROM sessions s
            LEFT JOIN session_permission_modes m ON m.session_id=s.id
            WHERE m.mode IS NOT NULL OR s.parent_session IS NOT NULL");
        for (id, _, mode) in &sessions {
            if let Some(mode) = mode.as_deref().and_then(Mode::parse) { map.insert(Scope::Session(*id), mode); }
        }
        // Propaga techos por el árbol hasta que no cambie nada (la profundidad es pequeña).
        for _ in 0..sessions.len().max(1) {
            let mut changed = false;
            for (id, parent, _) in &sessions {
                let Some(parent) = parent else { continue };
                let roof = map.get(&Scope::Session(*parent)).copied().unwrap_or_default();
                let own = map.get(&Scope::Session(*id)).copied().unwrap_or_default();
                if own.rank() > roof.rank() {
                    map.insert(Scope::Session(*id), roof);
                    changed = true;
                }
            }
            if !changed { break; }
        }
        // El ámbito del proyecto (del que heredan las delegaciones) sigue al PM Claude.
        if let Ok(mut st) = conn.prepare("SELECT p.project, m.mode FROM project_manager_claude p
            JOIN session_permission_modes m ON m.session_id=p.session_id WHERE p.active=1") {
            let pms: Vec<(String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .and_then(|r| r.collect()).unwrap_or_default();
            for (project, mode) in pms {
                if let Some(mode) = Mode::parse(&mode) { map.insert(Scope::Project(project), mode); }
            }
        }
        drop(map);
        modes
    }

    pub fn has_session(&self, session: i64) -> bool {
        self.0.lock().ok().is_some_and(|m| m.contains_key(&Scope::Session(session)))
    }

    pub fn get_project(&self, project: &str) -> Mode {
        self.0.lock().ok().and_then(|m| m.get(&Scope::Project(project.to_owned())).copied()).unwrap_or_default()
    }

    /// Hereda el nivel de permisos de una sesión padre en una subsesión hija.
    pub fn inherit(&self, parent: i64, child: i64) {
        let mode = self.get(parent);
        let _ = self.set(Scope::Session(child), mode);
    }

    /// Hereda el nivel de permisos del proyecto en una subsesión delegada por el PM.
    pub fn inherit_project(&self, project: &str, child: i64) {
        let mode = self.get_project(project);
        let _ = self.set(Scope::Session(child), mode);
    }

    /// Baja el modo de una sesión a `limit` si es más permisivo.
    pub fn cap(&self, session: i64, limit: Mode) -> CmdResult<()> {
        if self.get(session).rank() > limit.rank() { self.set(Scope::Session(session), limit)?; }
        Ok(())
    }

    /// Restaura una preferencia guardada al abrir una vista (F03). Si el núcleo ya tiene
    /// un nivel fijado en este proceso (por reducción, herencia o elección), restaurar
    /// nunca lo eleva: solo puede mantenerlo o bajarlo. Devuelve el nivel efectivo.
    fn restore(&self, scope: Scope, saved: Mode) -> CmdResult<Mode> {
        let mut modes = self.0.lock().map_err(err)?;
        let effective = match modes.get(&scope).copied() {
            Some(current) if current.rank() < saved.rank() => current,
            _ => saved,
        };
        modes.insert(scope, effective);
        Ok(effective)
    }

    fn set(&self, scope: Scope, mode: Mode) -> CmdResult<()> {
        let mut modes = self.0.lock().map_err(err)?;
        modes.insert(scope, mode);
        Ok(())
    }
}

/// Comandos catastróficos bloqueados en todos los modos por política superior.
/// Se buscan también dentro de comillas o de un `sh -c`, porque no se aprueban nunca.
pub fn is_catastrophic_command(cmd: &str) -> bool {
    let lower = cmd.to_lowercase().replace(['\'', '"', '\\'], " ");
    let compact = format!(" {} ", lower.split_whitespace().collect::<Vec<_>>().join(" "));
    let tokens: Vec<&str> = lower
        .split(|c: char| c.is_whitespace() || ";|&()<>`{}".contains(c))
        .filter(|w| !w.is_empty())
        .collect();
    let mut rm_wipe = false;
    for (i, &tok) in tokens.iter().enumerate() {
        let base = tok.rsplit('/').next().unwrap_or(tok);
        if base == "rm" {
            let mut has_r = false;
            let mut has_f = false;
            let mut targets = Vec::new();
            let mut literal = false;
            for &arg in &tokens[i + 1..] {
                if arg == "--" && !literal {
                    literal = true;
                    continue;
                }
                if !literal && arg.starts_with("--") {
                    if arg == "--recursive" { has_r = true; }
                    if arg == "--force" { has_f = true; }
                } else if !literal && arg.starts_with('-') {
                    if arg[1..].contains('r') { has_r = true; }
                    if arg[1..].contains('f') { has_f = true; }
                } else {
                    targets.push(arg);
                }
            }
            if has_r && has_f {
                let dangerous_target = targets.iter().any(|t| {
                    matches!(
                        *t,
                        "/" | "/*" | "~" | "~/" | "$home" | "$home/" | "/etc" | "/usr" | "/var"
                    ) || t.starts_with("~/.ssh")
                        || t.starts_with("$home/.ssh")
                        || t.starts_with("/etc/")
                });
                if dangerous_target {
                    rm_wipe = true;
                    break;
                }
            }
        }
    }
    let find_delete_root = compact.contains(" find / ") && compact.contains(" -delete");
    rm_wipe
        || find_delete_root
        || compact.contains("mkfs")
        || compact.contains("diskutil erase")
        || compact.contains("dd if=") && compact.contains("of=/dev/")
        || compact.contains(":(){")
        || compact.contains(" shutdown ")
        || compact.contains(" reboot ")
}

/// Un comando sin metacaracteres de shell: un único programa con argumentos
/// literales. Cualquier otra forma (saltos de línea, `;`, `&`, `|`, redirecciones,
/// subshells, variables, comillas, escapes) no se puede razonar sin ejecutarla.
fn simple_tokens(cmd: &str) -> Option<Vec<&str>> {
    if cmd.trim().is_empty() || cmd.chars().any(|c| "\n\r;|&><`$(){}[]*?!#~\\\"'".contains(c)) { return None; }
    Some(cmd.split_whitespace().collect())
}

/// Consultas que no escriben ni ejecutan código del proyecto.
fn is_query(t: &[&str]) -> bool {
    match t.first().copied() {
        Some("pwd") => t.len() == 1,
        // `file -C`/`--compile` escribe un archivo .mgc: no es una consulta (F02).
        // getopt_long acepta prefijos únicos (`--comp`, `--co`): cualquier prefijo cuenta.
        Some("file") if t.iter().skip(1).any(|v| is_long_prefix(v, "--compile") || (v.starts_with('-') && !v.starts_with("--") && v.contains('C'))) => false,
        Some("ls" | "cat" | "head" | "tail" | "wc" | "rg" | "grep" | "file" | "stat") =>
            !t.iter().skip(1).any(|v| v.starts_with('-') &&
                (v.contains("pre") || v.contains("hostname") || v.contains("files-with") || v.contains("follow"))),
        _ => false,
    }
}

/// `arg` es una forma abreviada (o completa) de la opción larga `long`.
fn is_long_prefix(arg: &str, long: &str) -> bool {
    let name = arg.split_once('=').map_or(arg, |(n, _)| n);
    name.len() >= 3 && long.starts_with(name)
}

/// Consultas de Git sin opciones globales (`-c`, `-C`, alias…). Ejecutan la
/// configuración local del repositorio (p. ej. `core.fsmonitor`), así que no
/// entran en Solo lectura.
fn is_git_query(t: &[&str]) -> bool {
    t.first() == Some(&"git") && t.len() >= 2
        && matches!(t[1], "status" | "diff" | "log" | "show" | "rev-parse" | "ls-files" | "merge-base" | "blame")
        && !t.iter().any(|v| v.starts_with("--output") || v.starts_with("--config") || v.starts_with("--ext-diff") || v.starts_with("--exec"))
}

/// Verificación local: ejecuta scripts del proyecto dentro de su carpeta.
fn is_project_check(t: &[&str]) -> bool {
    matches!(t, ["pnpm" | "npm", "test" | "build" | "typecheck" | "lint" | "check"]
        | ["cargo", "test" | "check" | "clippy" | "build", ..])
}

/// Comandos simples cuyo efecto queda en la carpeta del proyecto. En Automático
/// sirve para explicar por qué se pregunta por el resto (publicar, integrar,
/// borrar, cambiar de rama o de configuración, la red y los intérpretes).
fn is_full_command(t: &[&str]) -> bool {
    is_query(t) || is_git_query(t) || is_project_check(t)
        || matches!(t.first().copied(), Some("mkdir" | "touch" | "cp" | "mv"))
        || matches!(t, ["git", "add", ..] | ["pnpm" | "npm" | "cargo", "fmt" | "install" | "ci" | "run", ..] | ["cargo", "doc", ..])
        || matches!(t, ["gh", "pr" | "issue" | "run", "view" | "list" | "status" | "checks" | "diff", ..])
}

pub fn is_readonly_command(cmd: &str) -> bool {
    simple_tokens(cmd).is_some_and(|t| is_query(&t))
}

pub fn is_auto_safe_command(cmd: &str) -> bool {
    simple_tokens(cmd).is_some_and(|t| is_query(&t) || is_git_query(&t) || is_project_check(&t))
}

/// Por qué un comando necesita confirmación, para mostrarlo al usuario.
pub fn protected_operation_reason(cmd: &str) -> Option<&'static str> {
    let Some(t) = simple_tokens(cmd) else {
        return Some("El comando combina órdenes, redirecciones, variables o comillas: Filigranas no puede comprobar su alcance sin ejecutarlo.");
    };
    match t.as_slice() {
        ["git", "push", ..] | ["git", "send-pack", ..] => Some("Publicar requiere autorización explícita (usa Entrega para publicar con confirmación de SHA)."),
        ["git", ..] if !is_git_query(&t) && t.get(1) != Some(&"add") => Some("Esta operación Git requiere autorización para conservar ramas, historial y configuración."),
        ["gh", ..] if !is_full_command(&t) => Some("Las operaciones de escritura en GitHub requieren aprobación humana explícita."),
        [program, ..] if !is_full_command(&t) => Some(match Path::new(program).file_name().and_then(|p| p.to_str()).unwrap_or(program) {
            "rm" | "rmdir" | "unlink" => "Borrar archivos requiere autorización específica.",
            "sudo" | "su" | "doas" => "Elevar privilegios requiere autorización específica.",
            "curl" | "wget" | "ssh" | "scp" | "rsync" | "nc" => "El acceso a red requiere autorización específica.",
            _ => "El comando está fuera de la lista de operaciones que Filigranas aprueba sola.",
        }),
        _ => None,
    }
}

/// Archivos que controlan Git, los agentes o la ejecución de herramientas.
/// Editarlos cambia lo que harán después órdenes ya aprobadas.
pub(crate) fn guards_execution(cwd: &Path, path: &str, strict: bool) -> bool {
    // Se comprueban la ruta escrita y su destino real: un alias o enlace dentro del
    // proyecto no debe cambiar la decisión sobre el mismo archivo protegido (F02).
    let textual = guards_parts(Path::new(path).strip_prefix(cwd).unwrap_or(Path::new(path)), strict);
    textual || resolve(cwd, path).is_some_and(|(root, real)| guards_parts(real.strip_prefix(&root).unwrap_or(&real), strict))
}

fn guards_parts(rel: &Path, strict: bool) -> bool {
    let parts: Vec<String> = rel.components().filter_map(|c| match c { Component::Normal(s) => s.to_str().map(str::to_lowercase), _ => None }).collect();
    let agents = parts.iter().any(|p| matches!(p.as_str(), ".git" | ".claude" | ".codex" | ".agents" | ".mcp.json" | ".gitmodules" | ".husky" | ".githooks"));
    let name = parts.last().map(String::as_str).unwrap_or("");
    let build = name == "package.json" || name == "build.rs" || name == "cargo.toml" || name == "makefile" || name == ".npmrc"
        || name.starts_with(".env") || name.contains(".config.") || name == "tauri.conf.json"
        || parts.first().is_some_and(|p| p == ".github" || p == ".vscode");
    agents || (strict && build)
}

/// Una orden simple que crea, copia o mueve archivos hacia (o desde) una ruta protegida
/// conserva la misma protección que una edición directa (F02).
fn writes_protected(cwd: &Path, cmd: &str, strict: bool) -> bool {
    let Some(t) = simple_tokens(cmd) else { return false };
    matches!(t.first().copied(), Some("mkdir" | "touch" | "cp" | "mv"))
        && arg_paths(&t[1..]).into_iter().any(|a| guards_execution(cwd, a, strict))
}

/// Rutas que los argumentos de una orden simple pueden nombrar: cada argumento
/// entero, el valor de `--opcion=valor`, cualquier valor pegado a una opción corta
/// (`-t.git/hooks`, `-avt/tmp`) y, tras `--`, todo token tal cual. Revisar de más
/// es conservador: un nombre de opción no es una ruta protegida ni sale del proyecto.
fn arg_paths<'a>(args: &[&'a str]) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut literal = false;
    for &arg in args {
        if literal || !arg.starts_with('-') { out.push(arg); continue; }
        if arg == "--" { literal = true; continue; }
        out.push(arg);
        if let Some(long) = arg.strip_prefix("--") {
            if let Some((_, v)) = long.split_once('=') { out.push(v); }
        } else {
            let short = &arg[1..];
            out.extend(short.char_indices().skip(1).map(|(i, _)| &short[i..]));
        }
    }
    out
}

/// Publicación remota escondida en cualquier forma de orden (compuesta, con comillas,
/// alias o subshell). Revisa de más a propósito: en Control total es lo único, junto a
/// lo catastrófico, que no se aprueba solo, y un falso positivo solo cuesta una pregunta.
pub fn publishes_remotely(cmd: &str) -> Option<&'static str> {
    let lower = cmd.to_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| c.is_whitespace() || ";|&()<>`'\"{}$".contains(c))
        .filter(|w| !w.is_empty())
        .map(|w| w.rsplit(['/', '\\']).next().unwrap_or(w).trim_end_matches(".exe"))
        .collect();
    let has = |w: &str| words.contains(&w);
    if has("git") && words.iter().any(|w| matches!(*w, "push" | "send-pack") || w.contains("=push") || w.contains("push=")) {
        return Some("Publicar requiere autorización explícita (usa Entrega para publicar con confirmación de SHA).");
    }
    if has("gh") {
        // H0 / HALL-058: `gh auth token` expone credenciales y nunca es una lectura inocua.
        // Además se comprueban subcomandos posicionales reales (evitando bypass por `--title view`)
        // y flags cortos pegados en `gh api` (ej. `-XPOST`, `-fbody=x`).
        const TOP_READS: [&str; 6] = ["status", "search", "browse", "help", "version", "--help"];
        const SUB_READS: [&str; 7] = ["view", "list", "status", "checks", "diff", "search", "browse"];
        const RESOURCES: [&str; 9] = ["pr", "issue", "repo", "run", "workflow", "release", "gist", "project", "label"];
        let pos = words.iter().position(|w| *w == "gh").unwrap_or(0);
        // Saltar flags globales de `gh` como `-R owner/repo` o `--repo owner/repo`.
        let mut rest: Vec<&str> = Vec::new();
        let mut skip_next = false;
        for &w in &words[pos + 1..] {
            if skip_next {
                skip_next = false;
                continue;
            }
            if matches!(w, "-r" | "--repo") {
                skip_next = true;
                continue;
            }
            if w.starts_with("--repo=") {
                continue;
            }
            if w == "-h" || w == "--help" {
                rest.push("--help");
                continue;
            }
            if !w.starts_with('-') {
                rest.push(w);
            }
        }
        let first = rest.first().copied();
        let second = rest.get(1).copied();
        if first == Some("auth") {
            if second != Some("status") {
                return Some("Consultar tokens o modificar la sesión de GitHub requiere aprobación humana explícita.");
            }
            return None;
        }
        if first == Some("api") {
            let api_write = words[pos + 1..].iter().any(|&w| {
                matches!(w, "-x" | "--method" | "-f" | "--field" | "--raw-field" | "--input")
                    || w.starts_with("--method=")
                    || w.starts_with("--field=")
                    || w.starts_with("--raw-field=")
                    || w.starts_with("--input=")
                    || (w.starts_with("-x") && w.len() > 2)
                    || (w.starts_with("-f") && w.len() > 2)
            });
            if api_write {
                return Some("Las operaciones de escritura en GitHub requieren aprobación humana explícita.");
            }
            return None;
        }
        let reads = match (first, second) {
            (Some(a), _) if TOP_READS.contains(&a) => true,
            (Some(a), Some(b)) if RESOURCES.contains(&a) && SUB_READS.contains(&b) => true,
            _ => false,
        };
        if !reads {
            return Some("Las operaciones de escritura en GitHub requieren aprobación humana explícita.");
        }
    }
    None
}

/// Divide una línea de shell en segmentos (separados por `&&`, `||`, `;`, `|`, `\n` fuera de comillas)
/// y tokeniza cada segmento desescapando comillas simples, dobles y barras invertidas.
fn shell_segments(cmd: &str) -> Vec<Vec<String>> {
    let mut segments: Vec<Vec<String>> = Vec::new();
    let mut current_seg: Vec<String> = Vec::new();
    let mut current_tok = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut chars = cmd.chars().peekable();

    let flush_tok = |seg: &mut Vec<String>, tok: &mut String| {
        if !tok.is_empty() {
            seg.push(std::mem::take(tok));
        }
    };
    let flush_seg = |segs: &mut Vec<Vec<String>>, seg: &mut Vec<String>, tok: &mut String| {
        flush_tok(seg, tok);
        if !seg.is_empty() {
            segs.push(std::mem::take(seg));
        }
    };

    while let Some(c) = chars.next() {
        if in_single {
            if c == '\'' {
                in_single = false;
            } else {
                current_tok.push(c);
            }
            continue;
        }
        if in_double {
            if c == '"' {
                in_double = false;
            } else if c == '\\' {
                if let Some(next) = chars.next() {
                    current_tok.push(next);
                }
            } else {
                current_tok.push(c);
            }
            continue;
        }
        match c {
            '\'' => in_single = true,
            '"' => in_double = true,
            '\\' => {
                if let Some(next) = chars.next() {
                    current_tok.push(next);
                }
            }
            ';' | '\n' => flush_seg(&mut segments, &mut current_seg, &mut current_tok),
            '|' | '&' => {
                if chars.peek() == Some(&c) {
                    chars.next();
                }
                flush_seg(&mut segments, &mut current_seg, &mut current_tok);
            }
            ch if ch.is_whitespace() => flush_tok(&mut current_seg, &mut current_tok),
            other => current_tok.push(other),
        }
    }
    flush_seg(&mut segments, &mut current_seg, &mut current_tok);
    segments
}

fn is_mutating_git_verb(verb: &str) -> bool {
    matches!(
        verb,
        "commit"
            | "push"
            | "send-pack"
            | "merge"
            | "rebase"
            | "cherry-pick"
            | "pull"
            | "revert"
            | "am"
            | "commit-tree"
            | "update-ref"
    )
}

/// H1 / Coordinación OA §6.4: las subsesiones delegadas no pueden ejecutar mutaciones Git de entrega
/// (`commit`, `push`, `merge`, `rebase`, `cherry-pick`, `pull`, `revert`, `am`, `reset --hard`, etc.).
pub fn is_subsession_git_mutation(cmd: &str) -> Option<&'static str> {
    is_subsession_git_mutation_depth(cmd, 0)
}

fn is_subsession_git_mutation_depth(cmd: &str, depth: usize) -> Option<&'static str> {
    const DENY_MSG: &str = "Las subsesiones delegadas no pueden hacer commit, push, merge ni rebase; deja los cambios listos para Entrega/Larry.";
    if depth > 4 {
        return Some(DENY_MSG);
    }
    for seg in shell_segments(cmd) {
        let mut idx = 0;
        // Saltar asignaciones VAR=valor y envoltorios comunes (env, command, exec, nohup).
        while idx < seg.len() {
            let tok = seg[idx].as_str();
            let base = tok.rsplit(['/', '\\']).next().unwrap_or(tok).to_ascii_lowercase();
            let base = base.trim_end_matches(".exe");
            if matches!(base, "env" | "command" | "exec" | "nohup") {
                idx += 1;
                continue;
            }
            if tok.contains('=') && !tok.starts_with('-') && !tok.starts_with('/') {
                idx += 1;
                continue;
            }
            break;
        }
        if idx >= seg.len() {
            continue;
        }
        let head = seg[idx].rsplit(['/', '\\']).next().unwrap_or(&seg[idx]).to_ascii_lowercase();
        let head_clean = head.trim_end_matches(".exe");
        // H3 / OA-H3.1: analizar subshells anidadas (`sh -c "..."`, `bash -lc "..."`, `zsh -c "..."`, `cmd /c "..."`).
        if matches!(head_clean, "sh" | "bash" | "zsh" | "dash" | "ksh" | "pwsh" | "powershell" | "cmd") {
            let mut j = idx + 1;
            while j < seg.len() {
                let flag = seg[j].to_ascii_lowercase();
                let is_cmd_flag = flag == "-c"
                    || flag == "/c"
                    || flag == "-command"
                    || (flag.starts_with('-') && !flag.starts_with("--") && flag.contains('c'));
                if is_cmd_flag {
                    let mut next_idx = j + 1;
                    if seg.get(next_idx).map(String::as_str) == Some("--") {
                        next_idx += 1;
                    }
                    if let Some(inner) = seg.get(next_idx) {
                        if let Some(reason) = is_subsession_git_mutation_depth(inner, depth + 1) {
                            return Some(reason);
                        }
                    }
                    break;
                }
                j += 1;
            }
            continue;
        }
        if head_clean != "git" {
            continue;
        }
        idx += 1;
        // Saltar opciones globales de `git` antes del subcomando, revisando alias `-c alias.x=...`.
        while idx < seg.len() {
            let arg = seg[idx].as_str();
            if arg == "--" {
                idx += 1;
                break;
            }
            if matches!(arg, "-C" | "-c" | "--git-dir" | "--work-tree" | "--namespace" | "--super-prefix" | "--config-env") {
                if arg == "-c" {
                    if let Some(val) = seg.get(idx + 1) {
                        let low = val.to_ascii_lowercase();
                        if low.starts_with("alias.")
                            && low
                                .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
                                .any(is_mutating_git_verb)
                        {
                            return Some(DENY_MSG);
                        }
                    }
                }
                idx += 2;
                continue;
            }
            if arg.starts_with("-c") && arg.len() > 2 {
                let low = arg[2..].to_ascii_lowercase();
                if low.starts_with("alias.")
                    && low
                        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
                        .any(is_mutating_git_verb)
                {
                    return Some(DENY_MSG);
                }
                idx += 1;
                continue;
            }
            if arg.starts_with('-') {
                idx += 1;
                continue;
            }
            break;
        }
        if let Some(sub) = seg.get(idx) {
            let sub_low = sub.to_ascii_lowercase();
            if is_mutating_git_verb(&sub_low) {
                return Some(DENY_MSG);
            }
            if sub_low == "reset" && seg[idx + 1..].iter().any(|a| a == "--hard") {
                return Some(DENY_MSG);
            }
        }
    }
    None
}

/// Evalúa la decisión de permisos efectiva teniendo en cuenta si se trata de una subsesión delegada.
pub fn evaluate_for_session(
    mode: Mode,
    cwd: &Path,
    kind: Kind,
    paths: &[String],
    command: Option<&str>,
    is_subsession: bool,
) -> PolicyDecision {
    if is_subsession && kind == Kind::Exec {
        if let Some(reason) = command.and_then(is_subsession_git_mutation) {
            return PolicyDecision::DenyPolicy {
                origin: "política de subsesión",
                reason: reason.into(),
            };
        }
    }
    evaluate(mode, cwd, kind, paths, command)
}

/// Evalúa la decisión de permisos efectiva para cualquier proveedor (Claude, Codex, ACP).
pub fn evaluate(mode: Mode, cwd: &Path, kind: Kind, paths: &[String], command: Option<&str>) -> PolicyDecision {
    let ask = |origin: &'static str, reason: &str| PolicyDecision::Ask { origin, reason: Some(reason.into()) };
    let deny = |reason: &str| PolicyDecision::DenyPolicy { origin: "modo Solo lectura", reason: reason.into() };
    if let Some(cmd) = command {
        if is_catastrophic_command(cmd) {
            return PolicyDecision::DenyPolicy {
                origin: "política de seguridad",
                reason: "Operación destructiva bloqueada por política superior de Filigranas.".into(),
            };
        }
    }
    // Control total: acceso total (lecturas, ediciones y órdenes de cualquier forma y
    // alcance). Solo la publicación remota llega al usuario.
    if mode == Mode::Full {
        return match command.and_then(publishes_remotely) {
            Some(reason) if kind == Kind::Exec => PolicyDecision::Ask { origin: "política Control total", reason: Some(reason.into()) },
            _ => PolicyDecision::Allow,
        };
    }
    // H0 / HALL-058: también en Solo lectura se exige `inside(cwd)` para impedir lectura de `~/.ssh`, `~/.aws` o `filigranas.db`.
    if !paths.iter().all(|p| inside(cwd, p)) {
        if mode == Mode::ReadOnly {
            return deny("La ruta sale de la carpeta autorizada del proyecto.");
        }
        return ask("alcance del proyecto", "La ruta sale de la carpeta autorizada.");
    }
    if kind == Kind::Exec {
        let Some(cmd) = command else {
            return if mode == Mode::ReadOnly { deny("Solo lectura no admite órdenes sin texto verificable.") }
                else { ask("política de Filigranas", "El proveedor no ha informado la orden exacta; requiere una decisión humana.") };
        };
        if let Some(tokens) = simple_tokens(cmd) {
            // Mismo análisis de argumentos que para rutas protegidas (revisión de F02).
            let outside = arg_paths(&tokens[1..]).into_iter().any(|t| !inside(cwd, t));
            if outside {
                if mode == Mode::ReadOnly {
                    return deny("El comando incluye una ruta fuera de la carpeta autorizada del proyecto.");
                }
                return ask("alcance del proyecto", "El comando incluye una ruta fuera del alcance autorizado.");
            }
        }
    }
    match mode {
        Mode::ReadOnly => match kind {
            Kind::Read => PolicyDecision::Allow,
            Kind::Exec if command.is_some_and(is_readonly_command) => PolicyDecision::Allow,
            Kind::Edit => deny("La sesión está en modo Solo lectura: no se permiten modificaciones de archivos."),
            Kind::Exec | Kind::Other => deny("La sesión está en modo Solo lectura: solo se permiten consultas e investigación sin escritura."),
        },
        Mode::Ask => PolicyDecision::Ask { origin: "Filigranas (Con autorización)", reason: None },
        Mode::Full => PolicyDecision::Allow,
        Mode::Auto => {
            let origin = "política Automático";
            match kind {
                Kind::Read => PolicyDecision::Allow,
                Kind::Edit if paths.is_empty() => ask("alcance del proyecto", "El proveedor no ha informado las rutas del cambio; no se puede autorizar su alcance."),
                Kind::Edit if paths.iter().any(|p| guards_execution(cwd, p, true)) =>
                    ask(origin, "El archivo controla Git, los agentes o la ejecución de herramientas; su cambio requiere confirmación."),
                Kind::Edit => PolicyDecision::Allow,
                Kind::Exec => {
                    let cmd = command.unwrap_or_default();
                    let allowed = is_auto_safe_command(cmd);
                    if allowed && writes_protected(cwd, cmd, true) {
                        ask(origin, "La orden escribe en un archivo que controla Git, los agentes o la ejecución de herramientas; requiere confirmación.")
                    } else if allowed { PolicyDecision::Allow }
                    else { ask(origin, protected_operation_reason(cmd).unwrap_or("Comando fuera de la política automática (lectura, build, lint y tests locales).")) }
                }
                Kind::Other => ask(origin, "Herramienta sin clasificar: requiere confirmación."),
            }
        }
    }
}

/// Compatibilidad booleana simple para callers/tests existentes.
#[cfg(all(test, unix))]
pub fn approves(mode: Mode, cwd: &Path, kind: Kind, paths: &[String]) -> bool {
    matches!(evaluate(mode, cwd, kind, paths, None), PolicyDecision::Allow)
}

/// `path` (absoluta o relativa a `cwd`) queda dentro de `cwd`, siguiendo
/// enlaces simbólicos de la parte que ya existe.
pub(crate) fn inside(cwd: &Path, path: &str) -> bool {
    resolve(cwd, path).is_some_and(|(root, real)| real.starts_with(&root))
}

/// Raíz canónica y destino real de `path`, siguiendo enlaces de la parte existente.
/// H0: rechaza rutas que empiezan por `~` o contienen variables de entorno (`$`) para
/// impedir bypass de `inside(cwd)` mediante expansión en shell o proveedor.
fn resolve(cwd: &Path, path: &str) -> Option<(PathBuf, PathBuf)> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.starts_with('~') || trimmed.contains('$') {
        return None;
    }
    let Ok(root) = std::fs::canonicalize(cwd) else { return None };
    let raw = Path::new(trimmed);
    let joined = if raw.is_absolute() { raw.to_path_buf() } else { cwd.join(raw) };
    let mut clean = PathBuf::new();
    for part in joined.components() {
        match part {
            // `..` actúa sobre el destino real: un enlace simbólico se resuelve antes de subir.
            Component::ParentDir => {
                if let Ok(real) = std::fs::canonicalize(&clean) { clean = real; }
                if !clean.pop() { return None; }
            }
            Component::CurDir => {}
            other => clean.push(other),
        }
    }
    let mut existing = clean.clone();
    let mut rest = Vec::new();
    while !existing.exists() {
        let name = existing.file_name().map(|n| n.to_owned())?;
        rest.push(name);
        if !existing.pop() { return None; }
    }
    let Ok(mut real) = std::fs::canonicalize(&existing) else { return None };
    for name in rest.into_iter().rev() {
        real.push(name);
    }
    Some((root, real))
}

/// Petición `can_use_tool` de Claude Code.
pub fn claude_request(request: &Value) -> (Kind, Vec<String>, Option<String>) {
    let tool = request["tool_name"].as_str().unwrap_or("");
    let input = &request["input"];
    let kind = match tool {
        "Read" | "Glob" | "Grep" | "LS" | "NotebookRead" => Kind::Read,
        "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => Kind::Edit,
        "Bash" => Kind::Exec,
        _ => Kind::Other,
    };
    let paths: Vec<String> = ["file_path", "notebook_path", "path"]
        .iter()
        .filter_map(|k| input[*k].as_str().map(str::to_owned))
        .collect();
    let command = if kind == Kind::Exec {
        input["command"].as_str().map(str::to_owned)
    } else {
        None
    };
    (kind, paths, command)
}

/// Petición de aprobación de Codex app-server.
pub fn codex_request(method: &str, params: &Value) -> (Kind, Vec<String>, Option<String>) {
    match method {
        "item/fileChange/requestApproval" => {
            let mut paths = Vec::new();
            if let Some(p) = params["grantRoot"].as_str() {
                paths.push(p.to_string());
            }
            if let Some(arr) = params["changes"].as_array() {
                for ch in arr {
                    if let Some(p) = ch["path"].as_str() {
                        paths.push(p.to_string());
                    }
                }
            }
            if let Some(p) = params["path"].as_str() {
                paths.push(p.to_string());
            }
            (Kind::Edit, paths, None)
        }
        "item/commandExecution/requestApproval" => {
            // Solo una orden normal se puede evaluar. `writeStdin`, `humanCommand`
            // o una orden ausente quedan sin texto y siempre llegan al usuario.
            let plain = params["kind"].as_str().is_none_or(|k| k == "command");
            let cmd = params["command"].as_str().map(str::to_owned)
                .or_else(|| params["command"].as_array().map(|arr| arr.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")))
                .filter(|_| plain);
            let paths = params["cwd"].as_str().map(|s| vec![s.to_string()]).unwrap_or_default();
            (Kind::Exec, paths, cmd)
        }
        "item/permissions/requestApproval" => {
            let paths = params
                .pointer("/permissions/fileSystem/write")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
                .unwrap_or_default();
            (Kind::Other, paths, None)
        }
        _ => (Kind::Other, Vec::new(), None),
    }
}

/// Petición `session/request_permission` de ACP (OpenCode, Antigravity, Devin).
pub fn acp_request(tool_call: &Value) -> (Kind, Vec<String>, Option<String>) {
    let kind = match tool_call["kind"].as_str().unwrap_or("") {
        "read" | "search" => Kind::Read,
        "edit" => Kind::Edit,
        "execute" => Kind::Exec,
        _ => Kind::Other,
    };
    let paths: Vec<String> = tool_call["locations"]
        .as_array()
        .map(|l| l.iter().filter_map(|loc| loc["path"].as_str().map(str::to_owned)).collect())
        .unwrap_or_default();
    // `title` es texto libre para la interfaz, no la orden ejecutada: nunca se evalúa como tal.
    // Sin `rawInput.command` verificable la orden queda sin texto y llega al usuario (CA-04).
    let command = if kind == Kind::Exec {
        tool_call.pointer("/rawInput/command").and_then(Value::as_str).map(str::to_owned)
    } else {
        None
    };
    if kind == Kind::Edit && paths.is_empty() {
        return (Kind::Other, paths, command);
    }
    (kind, paths, command)
}

/// Subsesiones de una sesión, a cualquier profundidad.
fn descendants(conn: &rusqlite::Connection, id: i64) -> CmdResult<Vec<i64>> {
    let mut stmt = conn.prepare("WITH RECURSIVE d(id) AS (SELECT id FROM sessions WHERE parent_session=?1
        UNION SELECT s.id FROM sessions s JOIN d ON s.parent_session=d.id) SELECT id FROM d").map_err(err)?;
    let rows = stmt.query_map([id], |r| r.get(0)).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

#[tauri::command]
pub fn session_permission_mode(state: State<AppState>, id: Option<i64>, project: Option<String>, mode: String) -> CmdResult<String> {
    let parsed = Mode::parse(&mode).ok_or("nivel de permisos no válido")?;
    let conn = state.db.lock().map_err(err)?;
    let path = match (id, project) {
        (Some(_), _) => None,
        (None, Some(project)) => Some(crate::workspace::project_path(&conn, &project)?),
        (None, None) => return Err("falta la sesión o el proyecto".into()),
    };
    Ok(set_mode(&state.permissions, &conn, id, path, parsed)?.as_str().to_string())
}

/// Nivel efectivo guardado de cada sesión: sobrevive al reinicio para que el techo de
/// una sesión padre siga limitando a sus hijas aunque la vista del padre no se monte (D02).
pub fn migrate(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS session_permission_modes (
        session_id INTEGER PRIMARY KEY, mode TEXT NOT NULL)")
}

fn remember(conn: &rusqlite::Connection, session: i64, mode: Mode) -> CmdResult<()> {
    conn.execute("INSERT INTO session_permission_modes(session_id,mode) VALUES(?1,?2)
        ON CONFLICT(session_id) DO UPDATE SET mode=excluded.mode", rusqlite::params![session, mode.as_str()]).map_err(err)?;
    Ok(())
}

/// Techo que impone la cadena de ancestros de la sesión: recorre padres hasta la raíz.
/// H0: si un padre existe sin fila guardada en `session_permission_modes` ni en memoria,
/// su modo efectivo es `Mode::default()` (`Mode::Ask`), nunca sin techo (`None`).
fn ceiling(modes: &Modes, conn: &rusqlite::Connection, session: i64) -> CmdResult<Option<Mode>> {
    use rusqlite::OptionalExtension;
    let mut cur = session;
    let mut roof: Option<Mode> = None;
    for _ in 0..32 {
        let parent: Option<i64> = conn
            .query_row("SELECT parent_session FROM sessions WHERE id=?1", [cur], |r| r.get(0))
            .optional()
            .map_err(err)?
            .flatten();
        let Some(parent) = parent else { break };
        let parent_mode = if modes.has_session(parent) {
            modes.get(parent)
        } else {
            let saved: Option<String> = conn
                .query_row("SELECT mode FROM session_permission_modes WHERE session_id=?1", [parent], |r| r.get(0))
                .optional()
                .map_err(err)?;
            saved.as_deref().and_then(Mode::parse).unwrap_or_default()
        };
        roof = Some(lower(parent_mode, roof));
        cur = parent;
    }
    Ok(roof)
}

fn lower(a: Mode, b: Option<Mode>) -> Mode {
    match b { Some(b) if b.rank() < a.rank() => b, _ => a }
}

/// Aplica el techo `limit` a una hija y lo guarda. Si este proceso aún no la tiene en
/// memoria, parte de su nivel guardado: el valor por defecto (Control total) no debe
/// pisar una elección más restrictiva hecha en otro momento.
fn cap_child(modes: &Modes, conn: &rusqlite::Connection, child: i64, limit: Mode) -> CmdResult<()> {
    use rusqlite::OptionalExtension;
    if !modes.has_session(child) {
        let saved: Option<String> = conn.query_row("SELECT mode FROM session_permission_modes WHERE session_id=?1", [child], |r| r.get(0))
            .optional().map_err(err)?;
        modes.set(Scope::Session(child), saved.as_deref().and_then(Mode::parse).unwrap_or_default())?;
    }
    modes.cap(child, limit)?;
    remember(conn, child, modes.get(child))
}

/// Fija el nivel de una sesión dentro de su techo y lo propaga como techo a sus hijas.
fn apply_session(modes: &Modes, conn: &rusqlite::Connection, id: i64, wanted: Mode) -> CmdResult<Mode> {
    let effective = lower(wanted, ceiling(modes, conn, id)?);
    modes.set(Scope::Session(id), effective)?;
    remember(conn, id, effective)?;
    for child in descendants(conn, id)? { cap_child(modes, conn, child, effective)?; }
    Ok(effective)
}

/// Elegir un nivel (D02): una sesión hija nunca supera el techo de su padre; el PM Claude
/// y el ámbito de su proyecto se mantienen iguales, y las hijas quedan recortadas.
fn set_mode(modes: &Modes, conn: &rusqlite::Connection, id: Option<i64>, project_path: Option<String>, wanted: Mode) -> CmdResult<Mode> {
    match (id, project_path) {
        (Some(id), _) => {
            let effective = apply_session(modes, conn, id, wanted)?;
            if crate::chat::is_project_pm(conn, id).map_err(err)? {
                if let Some(session) = crate::db::session(conn, id).map_err(err)? {
                    modes.set(Scope::Project(session.project), effective)?;
                }
            }
            Ok(effective)
        }
        (None, Some(path)) => {
            modes.set(Scope::Project(path.clone()), wanted)?;
            if let Some(pm) = crate::chat::pm_id(conn, &path).map_err(err)? { apply_session(modes, conn, pm, wanted)?; }
            Ok(wanted)
        }
        (None, None) => Err("falta la sesión o el proyecto".into()),
    }
}

/// Restaura la preferencia guardada de una vista sin elevar un nivel ya reducido (F03).
#[tauri::command]
pub fn session_restore_permission_mode(state: State<AppState>, id: Option<i64>, project: Option<String>, mode: String) -> CmdResult<String> {
    let saved = Mode::parse(&mode).ok_or("nivel de permisos no válido")?;
    let conn = state.db.lock().map_err(err)?;
    let path = match (id, project) {
        (Some(_), _) => None,
        (None, Some(project)) => Some(crate::workspace::project_path(&conn, &project)?),
        (None, None) => return Err("falta la sesión o el proyecto".into()),
    };
    Ok(restore_mode(&state.permissions, &conn, id, path, saved)?.as_str().to_string())
}

/// Igual que al fijar el nivel: los hijos no quedan por encima, y el PM Claude y el
/// ámbito de su proyecto se sincronizan en ambos sentidos, siempre sin elevar lo reducido.
fn restore_mode(modes: &Modes, conn: &rusqlite::Connection, id: Option<i64>, project_path: Option<String>, saved: Mode) -> CmdResult<Mode> {
    match (id, project_path) {
        (Some(id), _) => {
            // Tras reiniciar, el techo guardado del padre también limita la preferencia (D02).
            let effective = lower(modes.restore(Scope::Session(id), saved)?, ceiling(modes, conn, id)?);
            modes.set(Scope::Session(id), effective)?;
            remember(conn, id, effective)?;
            for child in descendants(conn, id)? { cap_child(modes, conn, child, effective)?; }
            if crate::chat::is_project_pm(conn, id).map_err(err)? {
                if let Some(session) = crate::db::session(conn, id).map_err(err)? {
                    modes.restore(Scope::Project(session.project), effective)?;
                }
            }
            Ok(effective)
        }
        (None, Some(path)) => {
            let effective = modes.restore(Scope::Project(path.clone()), saved)?;
            // Tras reiniciar puede montarse solo la vista del proyecto (PM Codex): el PM
            // Claude y sus hijos reciben el mismo nivel efectivo que el setter les daría.
            if let Some(pm) = crate::chat::pm_id(conn, &path).map_err(err)? {
                let pm_mode = modes.restore(Scope::Session(pm), effective)?;
                remember(conn, pm, pm_mode)?;
                for child in descendants(conn, pm)? { cap_child(modes, conn, child, pm_mode)?; }
                // Si el PM ya estaba más reducido, el proyecto (del que heredan las
                // delegaciones nuevas) tampoco queda por encima de él.
                if pm_mode != effective { return modes.restore(Scope::Project(path), pm_mode); }
            }
            Ok(effective)
        }
        (None, None) => Err("falta la sesión o el proyecto".into()),
    }
}

#[tauri::command]
pub fn session_get_permission_mode(state: State<AppState>, id: Option<i64>, project: Option<String>) -> CmdResult<String> {
    let mode = match (id, project) {
        (Some(id), Some(project)) => {
            if state.permissions.has_session(id) {
                state.permissions.get(id)
            } else {
                let path = crate::workspace::project_path(&*state.db.lock().map_err(err)?, &project)?;
                state.permissions.get_project(&path)
            }
        }
        (Some(id), None) => state.permissions.get(id),
        (None, Some(project)) => {
            let path = crate::workspace::project_path(&*state.db.lock().map_err(err)?, &project)?;
            state.permissions.get_project(&path)
        }
        (None, None) => Mode::default(),
    };
    Ok(mode.as_str().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tmp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fili-auto-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        dir
    }

    #[test]
    fn four_modes_enforce_distinct_policies() {
        let dir = tmp();
        let inside_file = dir.join("src/new.rs").to_string_lossy().into_owned();

        // Solo lectura: permite lecturas y consultas sin Git (Git ejecuta su configuración local).
        assert_eq!(evaluate(Mode::ReadOnly, &dir, Kind::Read, std::slice::from_ref(&inside_file), None), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some("ls src")), PolicyDecision::Allow);
        assert!(matches!(evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some("git status")), PolicyDecision::DenyPolicy { .. }));
        assert!(matches!(evaluate(Mode::ReadOnly, &dir, Kind::Edit, std::slice::from_ref(&inside_file), None), PolicyDecision::DenyPolicy { .. }));
        assert!(matches!(evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some("touch a.txt")), PolicyDecision::DenyPolicy { .. }));

        // Con autorización: siempre pregunta salvo operación catastrófica.
        assert!(matches!(evaluate(Mode::Ask, &dir, Kind::Read, std::slice::from_ref(&inside_file), None), PolicyDecision::Ask { .. }));
        assert!(matches!(evaluate(Mode::Ask, &dir, Kind::Edit, std::slice::from_ref(&inside_file), None), PolicyDecision::Ask { .. }));

        // Automático: aprueba lecturas/ediciones dentro del proyecto y tests/build locales seguros.
        assert_eq!(evaluate(Mode::Auto, &dir, Kind::Edit, std::slice::from_ref(&inside_file), None), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some("cargo test")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some("pnpm build")), PolicyDecision::Allow);
        assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Edit, &["../fuera.txt".into()], None), PolicyDecision::Ask { .. }));
        assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some("curl https://example.com")), PolicyDecision::Ask { .. }));

        // H0 / HALL-057: el modo por defecto seguro en host es Con autorización (Ask).
        assert_eq!(Mode::default(), Mode::Ask);
        // Control total (opt-in explícito): acceso total sin preguntar, salvo publicación remota y lo catastrófico.
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Edit, &[inside_file], None), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Edit, &["../fuera.txt".into()], None), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Other, &[], None), PolicyDecision::Allow);
        for cmd in ["npm install", "git add src", "npm install && pnpm test", "cd src && cargo test 2>&1 | tail -20",
            "git merge feat/x", "git reset --hard HEAD~1", "curl https://example.com", "python3 -c 'print(1)'", "gh pr view 3"] {
            assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Allow, "{cmd}");
        }
        assert!(matches!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("git push origin main")), PolicyDecision::Ask { .. }));
        assert!(matches!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("rm -rf /")), PolicyDecision::DenyPolicy { .. }));
    }

    #[cfg(unix)]
    #[test]
    fn auto_follows_symlinks_out_of_the_folder() {
        let dir = tmp();
        let outside = tmp();
        std::os::unix::fs::symlink(&outside, dir.join("link")).unwrap();
        assert!(!approves(Mode::Auto, &dir, Kind::Edit, &["link/x.txt".into()]));
    }

    #[test]
    fn requests_are_classified_across_providers() {
        let (k, p, c) = claude_request(&json!({ "tool_name": "Edit", "input": { "file_path": "/a/b" } }));
        assert_eq!((k, p, c), (Kind::Edit, vec!["/a/b".to_string()], None));
        let (k, _, c) = claude_request(&json!({ "tool_name": "Bash", "input": { "command": "cargo test" } }));
        assert_eq!((k, c.as_deref()), (Kind::Exec, Some("cargo test")));

        let (k, _, c) = codex_request("item/commandExecution/requestApproval", &json!({ "command": "git status" }));
        assert_eq!((k, c.as_deref()), (Kind::Exec, Some("git status")));
        let (k, p, _) = codex_request("item/fileChange/requestApproval", &json!({ "grantRoot": "/repo" }));
        assert_eq!((k, p), (Kind::Edit, vec!["/repo".to_string()]));

        assert_eq!(acp_request(&json!({ "kind": "edit" })).0, Kind::Other);
        assert_eq!(acp_request(&json!({ "kind": "read", "locations": [{ "path": "x" }] })), (Kind::Read, vec!["x".to_string()], None));
    }

    #[test]
    fn f03_restoring_a_saved_preference_never_raises_a_reduced_mode() {
        let modes = Modes::default();
        // Hijo heredado en Full; el padre se reduce a Solo lectura y recorta al hijo.
        modes.set(Scope::Session(10), Mode::Full).unwrap();
        modes.inherit(10, 11);
        modes.cap(11, Mode::ReadOnly).unwrap();
        // Reabrir la vista del hijo con su preferencia Full guardada no eleva el nivel.
        assert_eq!(modes.restore(Scope::Session(11), Mode::Full).unwrap(), Mode::ReadOnly);
        assert_eq!(modes.get(11), Mode::ReadOnly);
        modes.set(Scope::Project("/p".into()), Mode::Ask).unwrap();
        assert_eq!(modes.restore(Scope::Project("/p".into()), Mode::Full).unwrap(), Mode::Ask);
        // Controles: una preferencia más baja se aplica y, tras reiniciar (sin nivel en
        // memoria), la preferencia guardada se restaura.
        assert_eq!(modes.restore(Scope::Session(11), Mode::ReadOnly).unwrap(), Mode::ReadOnly);
        modes.set(Scope::Session(12), Mode::Auto).unwrap();
        assert_eq!(modes.restore(Scope::Session(12), Mode::Ask).unwrap(), Mode::Ask);
        assert_eq!(modes.restore(Scope::Session(99), Mode::Full).unwrap(), Mode::Full);
    }

    #[test]
    fn f03_restore_command_syncs_children_and_the_claude_pm() {
        let dir = tmp();
        let conn = crate::db::open(&dir.join("t.db")).unwrap();
        crate::chat::migrate(&conn).unwrap();
        let project = dir.to_string_lossy().into_owned();
        let pm = crate::db::create_session(&conn, &project, "claude", "pm", &["PM"]).unwrap().id;
        let child = crate::db::create_session(&conn, &project, "claude", "c", &["Hijo"]).unwrap().id;
        conn.execute("UPDATE sessions SET parent_session=?1 WHERE id=?2", [pm, child]).unwrap();
        conn.execute("INSERT INTO project_manager_claude(project,session_id,active) VALUES(?1,?2,1)", rusqlite::params![project, pm]).unwrap();
        // Tras reiniciar solo se monta la vista del proyecto (PM Codex) con Solo lectura:
        // el PM Claude y su hijo no quedan en el nivel por defecto ni por encima.
        let modes = Modes::default();
        modes.set(Scope::Session(child), Mode::Full).unwrap();
        assert_eq!(restore_mode(&modes, &conn, None, Some(project.clone()), Mode::ReadOnly).unwrap(), Mode::ReadOnly);
        assert_eq!(modes.get(pm), Mode::ReadOnly);
        assert_eq!(modes.get(child), Mode::ReadOnly);
        // Desde la sesión PM: recorta al hijo y no eleva el ámbito de proyecto ya reducido.
        let modes = Modes::default();
        modes.set(Scope::Project(project.clone()), Mode::Ask).unwrap();
        modes.set(Scope::Session(child), Mode::Full).unwrap();
        assert_eq!(restore_mode(&modes, &conn, Some(pm), None, Mode::Auto).unwrap(), Mode::Auto);
        assert_eq!(modes.get(child), Mode::Auto);
        assert_eq!(modes.restore(Scope::Project(project.clone()), Mode::Full).unwrap(), Mode::Ask);
        // PM ya reducido en este proceso: restaurar el proyecto no lo deja por encima del PM.
        let modes = Modes::default();
        modes.set(Scope::Session(pm), Mode::ReadOnly).unwrap();
        assert_eq!(restore_mode(&modes, &conn, None, Some(project.clone()), Mode::Full).unwrap(), Mode::ReadOnly);
        assert_eq!(modes.restore(Scope::Project(project.clone()), Mode::Full).unwrap(), Mode::ReadOnly);
    }

    #[test]
    fn f03_parent_ceiling_survives_a_restart_and_limits_child_choices() {
        let dir = tmp();
        let conn = crate::db::open(&dir.join("t.db")).unwrap();
        let project = dir.to_string_lossy().into_owned();
        let parent = crate::db::create_session(&conn, &project, "claude", "p", &["Padre"]).unwrap().id;
        let child = crate::db::create_session(&conn, &project, "claude", "c", &["Hija"]).unwrap().id;
        conn.execute("UPDATE sessions SET parent_session=?1 WHERE id=?2", [parent, child]).unwrap();
        let modes = Modes::default();
        set_mode(&modes, &conn, Some(child), None, Mode::Full).unwrap();
        // Bajar el padre recorta a la hija ya creada.
        assert_eq!(set_mode(&modes, &conn, Some(parent), None, Mode::ReadOnly).unwrap(), Mode::ReadOnly);
        assert_eq!(modes.get(child), Mode::ReadOnly);
        // Tras reiniciar (núcleo vacío), la preferencia Full de la hija no supera al padre
        // aunque la vista del padre no se haya montado todavía.
        let restarted = Modes::default();
        assert_eq!(restore_mode(&restarted, &conn, Some(child), None, Mode::Full).unwrap(), Mode::ReadOnly);
        // Elegir un nivel mayor en la hija tampoco lo supera.
        assert_eq!(set_mode(&restarted, &conn, Some(child), None, Mode::Auto).unwrap(), Mode::ReadOnly);
        // Control: con el padre en Control total, la hija recupera su preferencia.
        set_mode(&restarted, &conn, Some(parent), None, Mode::Full).unwrap();
        assert_eq!(restore_mode(&Modes::default(), &conn, Some(child), None, Mode::Auto).unwrap(), Mode::Auto);
    }

    #[test]
    fn f03_what_runs_after_a_restart_respects_the_saved_ceiling_without_any_view() {
        let dir = tmp();
        let conn = crate::db::open(&dir.join("t.db")).unwrap();
        let project = dir.to_string_lossy().into_owned();
        let mk = |name: &str| crate::db::create_session(&conn, &project, "claude", name, &[name]).unwrap().id;
        let (parent, child, grandchild) = (mk("p"), mk("c"), mk("n"));
        conn.execute("UPDATE sessions SET parent_session=?1 WHERE id=?2", [parent, child]).unwrap();
        conn.execute("UPDATE sessions SET parent_session=?1 WHERE id=?2", [child, grandchild]).unwrap();
        let modes = Modes::default();
        set_mode(&modes, &conn, Some(child), None, Mode::ReadOnly).unwrap();
        // Otro proceso sin la hija en memoria: cambiar al padre no pisa su nivel guardado
        // con el valor por defecto.
        set_mode(&Modes::default(), &conn, Some(parent), None, Mode::Auto).unwrap();
        let stored: String = conn.query_row("SELECT mode FROM session_permission_modes WHERE session_id=?1", [child], |r| r.get(0)).unwrap();
        assert_eq!(stored, "readonly");
        set_mode(&modes, &conn, Some(parent), None, Mode::ReadOnly).unwrap();
        // Reinicio: sin montar vistas, lo que leen los turnos (get) y la herencia ya están limitados.
        let restarted = Modes::load(&conn);
        assert_eq!(restarted.get(parent), Mode::ReadOnly);
        assert_eq!(restarted.get(child), Mode::ReadOnly, "un turno en cola de la hija no arranca en Preguntar");
        assert_eq!(restarted.get(grandchild), Mode::ReadOnly, "el techo llega a la nieta");
        restarted.inherit(parent, 999);
        assert_eq!(restarted.get(999), Mode::ReadOnly, "una subsesión nueva hereda el techo guardado");
        // Control: con el padre en Control total, la hija conserva lo que eligió.
        set_mode(&restarted, &conn, Some(parent), None, Mode::Full).unwrap();
        set_mode(&restarted, &conn, Some(child), None, Mode::Auto).unwrap();
        assert_eq!(Modes::load(&conn).get(child), Mode::Auto);
        assert_eq!(Modes::load(&conn).get(grandchild), Mode::ReadOnly, "la nieta conserva su nivel guardado");
    }

    #[test]
    fn project_and_session_scopes_and_inheritance() {
        let modes = Modes::default();
        assert_eq!(modes.get(1), Mode::Ask, "una sesión sin preferencia arranca en modo seguro Con autorización (H0)");
        assert_eq!(modes.get_project("/otro"), Mode::Ask);
        modes.set(Scope::Project("/repo".into()), Mode::Full).unwrap();
        modes.inherit_project("/repo", 42);
        assert_eq!(modes.get(42), Mode::Full);
        modes.set(Scope::Session(42), Mode::ReadOnly).unwrap();
        modes.inherit(42, 43);
        assert_eq!(modes.get(43), Mode::ReadOnly);
        modes.set(Scope::Session(44), Mode::Full).unwrap();
        modes.cap(44, Mode::ReadOnly).unwrap();
        assert_eq!(modes.get(44), Mode::ReadOnly);
        modes.cap(43, Mode::Full).unwrap();
        assert_eq!(modes.get(43), Mode::ReadOnly, "cap nunca amplía");
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let p = crate::db::create_session(&conn, "/r", "claude", "a", &["p"]).unwrap();
        let c = crate::db::create_session(&conn, "/r", "codex", "b", &["c"]).unwrap();
        let g = crate::db::create_session(&conn, "/r", "claude", "c", &["g"]).unwrap();
        crate::db::set_session_parent(&conn, c.id, p.id, None).unwrap();
        crate::db::set_session_parent(&conn, g.id, c.id, None).unwrap();
        assert_eq!(descendants(&conn, p.id).unwrap().len(), 2);
    }

    #[test]
    fn h0_readonly_blocks_outside_cwd_and_gh_auth_token_requires_approval() {
        let dir = tmp();
        // HALL-058: Solo lectura nunca permite leer archivos fuera de `cwd` (ej. ~/.ssh, filigranas.db).
        assert!(matches!(
            evaluate(Mode::ReadOnly, &dir, Kind::Read, &["/etc/passwd".into()], None),
            PolicyDecision::DenyPolicy { .. }
        ));
        assert!(matches!(
            evaluate(Mode::ReadOnly, &dir, Kind::Read, &["../filigranas.db".into()], None),
            PolicyDecision::DenyPolicy { .. }
        ));
        assert!(matches!(
            evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some("cat /etc/passwd")),
            PolicyDecision::DenyPolicy { .. }
        ));
        // Lecturas dentro del proyecto siguen permitidas en Solo lectura.
        let ok_file = dir.join("README.md").to_string_lossy().into_owned();
        assert_eq!(evaluate(Mode::ReadOnly, &dir, Kind::Read, &[ok_file], None), PolicyDecision::Allow);
        // `gh auth token` exige aprobación incluso en Control total; `gh auth status` sigue permitido.
        assert!(matches!(
            evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("gh auth token")),
            PolicyDecision::Ask { .. }
        ));
        assert_eq!(
            evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("gh auth status")),
            PolicyDecision::Allow
        );
        // Bypass `~` y `$HOME` en ReadOnly y Auto deben rechazarse.
        for secret_path in ["~/.ssh/id_rsa", "$HOME/.aws/credentials", "${HOME}/.kube/config"] {
            assert!(matches!(
                evaluate(Mode::ReadOnly, &dir, Kind::Read, &[secret_path.into()], None),
                PolicyDecision::DenyPolicy { .. }
            ), "ReadOnly debe bloquear {secret_path}");
            assert!(matches!(
                evaluate(Mode::Auto, &dir, Kind::Edit, &[secret_path.into()], None),
                PolicyDecision::Ask { .. }
            ), "Auto debe preguntar en {secret_path}");
        }
        // Bypass `gh` con flags pegados o palabras de lectura en argumentos posicionales.
        for sneaky_gh in [
            "gh api -XPOST repos/o/r/pulls/1/merge",
            "gh api -fbody=ok repos/o/r/issues",
            "gh pr create --title view",
            "gh pr merge 1 --body status",
            "gh release create v1 --notes list",
        ] {
            assert!(matches!(
                evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(sneaky_gh)),
                PolicyDecision::Ask { .. }
            ), "Full debe preguntar en {sneaky_gh}");
        }
        // Variantes catastróficas de `rm` y `find / -delete`.
        for cat_cmd in [
            "rm -rfv /",
            "rm --recursive --force /",
            "rm -rf -- /",
            "rm -rf ~/.ssh",
            "rm -rf /etc",
            "find / -delete",
        ] {
            assert!(matches!(
                evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cat_cmd)),
                PolicyDecision::DenyPolicy { .. }
            ), "debe bloquear catastrófico {cat_cmd}");
        }
        // Padre existente sin fila en `session_permission_modes` limita a la hija al modo por defecto (Ask).
        let conn = crate::db::open(&dir.join("ceiling.db")).unwrap();
        let proj = dir.to_string_lossy().into_owned();
        let p = crate::db::create_session(&conn, &proj, "claude", "p", &["P"]).unwrap().id;
        let c = crate::db::create_session(&conn, &proj, "claude", "c", &["C"]).unwrap().id;
        conn.execute("UPDATE sessions SET parent_session=?1 WHERE id=?2", [p, c]).unwrap();
        let fresh = Modes::default();
        assert_eq!(set_mode(&fresh, &conn, Some(c), None, Mode::Full).unwrap(), Mode::Ask);
        assert_eq!(restore_mode(&Modes::default(), &conn, Some(c), None, Mode::Full).unwrap(), Mode::Ask);
        // H1 / Coordinación OA §6.4: subsesiones delegadas tienen prohibido commit/push/merge/rebase/reset --hard.
        for git_mut in [
            "git commit -m 'feat: x'",
            "git push origin main",
            "git merge feat/x",
            "git rebase main",
            "git reset --hard HEAD~1",
        ] {
            assert!(matches!(
                evaluate_for_session(Mode::Full, &dir, Kind::Exec, &[], Some(git_mut), true),
                PolicyDecision::DenyPolicy { .. }
            ), "subsesión debe denegar {git_mut}");
        }
        assert_eq!(
            evaluate_for_session(Mode::Full, &dir, Kind::Exec, &[], Some("git status"), true),
            PolicyDecision::Allow
        );
    }

    #[test]
    fn auto_never_approves_rewritten_commands_and_full_only_stops_publication() {
        let dir = tmp();
        for cmd in ["true\ngit push origin main", "(git push origin main)", "echo $(git push origin main)", "true & git push origin main",
            "if true; then git push; fi", "git -c alias.p=push p origin main", "git send-pack origin main", "gh -R o/r pr merge 1",
            "gh api -X PUT repos/o/r/pulls/1/merge", "\\rm -rf src", "git branch -d --force main", "cd .. && touch escaped.txt",
            "echo x >~/.zshrc", "cp secret $HOME/x", "git commit -m x", "git checkout main", "rm src", "curl https://example.com",
            "python3 -c print", "awk BEGIN", "make", "npx something", "cp a /etc/x", "mv a ../b", "git status --output=/tmp/x"] {
            assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Ask { .. } | PolicyDecision::DenyPolicy { .. }), "Auto aprobó {cmd:?}");
        }
        // Control total solo frena la publicación remota, también escondida o compuesta.
        for cmd in ["true\ngit push origin main", "(git push origin main)", "echo $(git push origin main)", "true & git push origin main",
            "if true; then git push; fi", "git -c alias.p=push p origin main", "git send-pack origin main", "gh -R o/r pr merge 1",
            "gh api -X PUT repos/o/r/pulls/1/merge", "gh pr create --fill", "cd sub && /usr/bin/git push", "git.exe push"] {
            assert!(matches!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Ask { .. }), "Full aprobó {cmd:?}");
        }
        for cmd in ["\\rm -rf src", "git commit -m x", "git checkout main", "rm src", "make", "npx something", "cp a /etc/x",
            "echo x >~/.zshrc", "gh api repos/o/r/pulls", "git log --oneline | grep fix"] {
            assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Allow, "Full preguntó {cmd:?}");
        }
        for cmd in ["/bin/zsh -lc 'rm -rf /'", "rm -rf $HOME", "rm -rf ~", "sh -c \"rm -fr /*\""] {
            assert!(matches!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::DenyPolicy { .. }), "{cmd:?}");
        }
        // Control total aprueba también los comandos simples dentro del proyecto.
        for cmd in ["cargo test -p x", "pnpm build", "mkdir src/nuevo", "cp src/a.rs src/b.rs", "git diff", "gh pr view 3"] {
            assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Allow, "{cmd}");
        }
    }

    #[test]
    fn edits_that_change_future_execution_need_confirmation() {
        let dir = tmp();
        let p = |rel: &str| dir.join(rel).to_string_lossy().into_owned();
        for rel in [".git/config", ".claude/settings.json", ".codex/config.toml", ".mcp.json", ".git/hooks/pre-push"] {
            assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Edit, &[p(rel)], None), PolicyDecision::Ask { .. }), "{rel}");
            assert_eq!(evaluate(Mode::Full, &dir, Kind::Edit, &[p(rel)], None), PolicyDecision::Allow, "{rel}");
        }
        // Automático tampoco cambia manifiestos ni scripts que ejecutan sus tests y builds.
        for rel in ["package.json", "src-tauri/build.rs", "Cargo.toml", "vite.config.ts", ".github/workflows/ci.yml", ".env"] {
            assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Edit, &[p(rel)], None), PolicyDecision::Ask { .. }), "{rel}");
            assert_eq!(evaluate(Mode::Full, &dir, Kind::Edit, &[p(rel)], None), PolicyDecision::Allow, "{rel}");
        }
        assert_eq!(evaluate(Mode::Auto, &dir, Kind::Edit, &[p("src/main.rs")], None), PolicyDecision::Allow);
    }

    #[cfg(unix)]
    #[test]
    fn f02_alias_to_protected_file_keeps_the_direct_path_decision() {
        let dir = tmp();
        std::fs::create_dir_all(dir.join(".git/hooks")).unwrap();
        std::fs::write(dir.join(".git/config"), "").unwrap();
        // Alias interno: un enlace dentro del proyecto que apunta a .git.
        std::os::unix::fs::symlink(dir.join(".git"), dir.join("meta")).unwrap();
        let direct = dir.join(".git/config").to_string_lossy().into_owned();
        let alias = dir.join("meta/config").to_string_lossy().into_owned();
        let a = evaluate(Mode::Auto, &dir, Kind::Edit, std::slice::from_ref(&direct), None);
        let b = evaluate(Mode::Auto, &dir, Kind::Edit, std::slice::from_ref(&alias), None);
        assert!(matches!(a, PolicyDecision::Ask { .. }), "directo");
        assert_eq!(a, b, "alias y ruta directa deciden igual");
        // Control positivo: un archivo ordinario sigue aprobándose.
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Edit, &[dir.join("src/a.rs").to_string_lossy().into_owned()], None), PolicyDecision::Allow);
    }

    #[test]
    fn f02_exec_writes_to_protected_files_keep_protection() {
        let dir = tmp();
        std::fs::create_dir_all(dir.join(".git/hooks")).unwrap();
        std::fs::write(dir.join("src/a.sh"), "").unwrap();
        for cmd in ["cp src/a.sh .git/hooks/pre-commit", "mv src/a.sh .git/hooks/pre-push", "touch .claude/settings.json", "mkdir .githooks", "cp src/a.sh .mcp.json"] {
            assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Ask { .. } | PolicyDecision::DenyPolicy { .. }), "{cmd}");
            assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Allow, "{cmd}");
        }
        assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some("cp src/a.sh package.json")), PolicyDecision::Ask { .. }));
        // El destino también puede ir dentro de una opción (revisión de F02).
        for cmd in ["cp --target-directory=.git/hooks src/a.sh", "cp -t.git/hooks src/a.sh", "cp -avt.git/hooks src/a.sh", "mv --target-directory=.claude src/a.sh", "cp -t .git/hooks src/a.sh",
            "cp -- src/a.sh --x/../.git/hooks/pre-commit", "mkdir -- --x/../.githooks",
            "cp -t/tmp src/a.sh", "mv -t/tmp src/a.sh", "cp -- src/a.sh --x/../../../tmp/z", "cp --target-directory=/tmp src/a.sh"] {
            assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Ask { .. } | PolicyDecision::DenyPolicy { .. }), "{cmd}");
        }
        // Controles positivos: copias ordinarias dentro del proyecto siguen aprobándose.
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("cp src/a.sh src/b.sh")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("cp -t src src/a.sh")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("cp --target-directory=src src/a.sh")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("cp -- src/a.sh src/c.sh")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("cp -av src/a.sh src/d.sh")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::Full, &dir, Kind::Exec, &[], Some("mkdir src/nuevo")), PolicyDecision::Allow);
    }

    #[test]
    fn f02_readonly_queries_are_checked_by_their_arguments() {
        let dir = tmp();
        for cmd in ["file -C -m magic", "file --compile -m magic", "file -zC -m magic", "file --comp -m magic", "file --co -m magic", "file --compile=x -m magic"] {
            assert!(matches!(evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::DenyPolicy { .. }), "{cmd}");
            assert!(matches!(evaluate(Mode::Auto, &dir, Kind::Exec, &[], Some(cmd)), PolicyDecision::Ask { .. }), "{cmd}");
        }
        // Control positivo: file como consulta sigue admitido.
        assert_eq!(evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some("file src")), PolicyDecision::Allow);
        assert_eq!(evaluate(Mode::ReadOnly, &dir, Kind::Exec, &[], Some("file -b src")), PolicyDecision::Allow);
    }

    #[test]
    fn codex_requests_without_a_plain_command_reach_the_user_below_full_control() {
        let dir = tmp();
        for params in [json!({ "command": null }), json!({ "kind": "humanCommand", "command": "ls" }), json!({ "kind": "writeStdin" })] {
            let (kind, _, cmd) = codex_request("item/commandExecution/requestApproval", &params);
            assert!(cmd.is_none());
            assert!(matches!(evaluate(Mode::Auto, &dir, kind, &[], cmd.as_deref()), PolicyDecision::Ask { .. }));
            assert_eq!(evaluate(Mode::Full, &dir, kind, &[], cmd.as_deref()), PolicyDecision::Allow);
        }
        let (_, _, cmd) = codex_request("item/commandExecution/requestApproval", &json!({ "command": ["cargo", "test"] }));
        assert_eq!(cmd.as_deref(), Some("cargo test"));
    }

    #[cfg(unix)]
    #[test]
    fn parent_segments_are_resolved_after_following_links() {
        let dir = tmp();
        let outside = tmp();
        std::fs::create_dir_all(outside.join("deep")).unwrap();
        std::os::unix::fs::symlink(outside.join("deep"), dir.join("link")).unwrap();
        assert!(!inside(&dir, "link/../x.txt"));
        assert!(inside(&dir, "src/../x.txt"));
    }

    #[test]
    fn h1_subsession_git_mutation_blocks_bypasses_and_avoids_false_positives() {
        let dir = tmp();
        // Bypasses y variantes mutantes que DEBEN denegarse en subsesión:
        for cmd in [
            "git commit -m 'msg'",
            "git -C /tmp/repo push origin main",
            "env FOO=1 git merge feat",
            "g\\it commit -m x",
            "git c\"\"ommit -m x",
            "g''it p''ush",
            "git status && git pull --rebase",
            "git revert HEAD",
            "git am patch.mbox",
            "git reset --hard HEAD~1",
            "git -c alias.x=rebase x",
            "sh -c \"git commit -m nested\"",
            "bash -lc 'git push origin main'",
            "/bin/zsh -c \"FOO=1 git merge feat/x\"",
            "sh -c -- \"git commit -m dashdash\"",
        ] {
            assert!(
                matches!(evaluate_for_session(Mode::Full, &dir, Kind::Exec, &[], Some(cmd), true), PolicyDecision::DenyPolicy { .. }),
                "debería denegar en subsesión: {cmd}"
            );
        }
        // Consultas benignas que NO deben generar falsos positivos:
        for cmd in [
            "git log --grep=commit",
            "git log -S \"cherry-pick\"",
            "git diff origin/merge",
            "git log fix/commit",
            "git status && echo \"ready for commit\"",
            "git diff && rg \"push\" src/",
            "sh -c \"git status\"",
        ] {
            assert!(
                is_subsession_git_mutation(cmd).is_none(),
                "falso positivo en comando benigno: {cmd}"
            );
        }
    }
}

#[cfg(test)]
#[path = "../tests/autonomia_cola/autoapprove.rs"]
mod autonomia_cola_tests;

#[cfg(test)]
#[path = "../tests/h1_brain_policies/autoapprove_policy.rs"]
mod h1_autoapprove_policy;
