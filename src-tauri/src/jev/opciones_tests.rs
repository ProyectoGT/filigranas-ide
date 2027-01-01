use super::*;
use crate::jev::fijaciones::Fijacion;

fn base() -> Connection { db::open(std::path::Path::new(":memory:")).unwrap() }
fn hija(c: &Connection, padre: i64, engine: &str, rol: Role) -> i64 {
    hija_en(c, "/a", padre, engine, rol)
}
fn hija_en(c: &Connection, project: &str, padre: i64, engine: &str, rol: Role) -> i64 {
    let s = db::create_session(c, project, engine, &uuid::Uuid::new_v4().to_string(), &["a", "b", "c", "d"]).unwrap();
    db::set_session_delegated_by_pm(c, s.id, Some(padre), Some("Hija")).unwrap();
    crate::skills::assign_session(c, s.id, rol).unwrap();
    s.id
}
fn turno(c: &Connection, sesion: i64, engine: &str, tokens: i64) {
    c.execute("INSERT INTO task_runs(scope,project,provider,session_id,started_ms,ended_ms,retry,outcome,input_tokens,output_tokens,context_tokens)
        VALUES('s','/a',?1,?2,0,1,0,'completed',?3,0,?3)", params![engine, sesion, tokens]).unwrap();
}
fn con(c: &Connection, padre: i64, riesgo: &str, f: &Fijaciones, args: &Value) -> CmdResult<Lista> {
    con_en(c, "/a", padre, riesgo, f, args)
}
fn con_en(c: &Connection, project: &str, padre: i64, riesgo: &str, f: &Fijaciones, args: &Value) -> CmdResult<Lista> {
    let proveedores = ["claude".to_string(), "codex".to_string()];
    preparar(&Entorno { conn: c, project, parent: Some(padre), riesgo, proveedores: &proveedores, fijaciones: f,
        modelos: &|e| Some(if e == "claude" { vec!["claude-sonnet".into()] } else { vec![] }),
        modelos_codex: &|| Some(vec![
            crate::routing::Model { id: "gpt-6-luna".into(), efforts: vec!["low".into()], current: false },
            crate::routing::Model { id: "gpt-6.2-sol".into(), efforts: vec!["medium".into(), "high".into()], current: false },
        ]) }, args)
}
fn encargo(opciones: Value) -> Value { json!({"tarea": "Corrige SECRETO en /privado/x.rs", "titulo": "T", "opciones": opciones}) }
fn motivo(l: &Lista, n: usize) -> &str { &l.descartadas.iter().find(|(i, _)| *i == n).unwrap().1 }

#[test]
fn descarta_lo_que_no_se_puede_y_nunca_rebaja_el_minimo() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let nada = Fijaciones::default();
    let l = con(&c, padre, "normal", &nada, &encargo(json!([
        {"agentes": [{"agente": "codex", "nivel": "barato"}]},
        {"agentes": [{"agente": "agy"}]},
        {"agentes": [{"agente": "codex", "modelo": "inventado"}]},
        {"agentes": [{"agente": "codex", "nivel": "barato"}]}]))).unwrap();
    assert_eq!(l.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [1]);
    assert!(motivo(&l, 2).contains("no está disponible") && motivo(&l, 3).contains("no está disponible") && motivo(&l, 4).contains("repite"));

    // Riesgo alto o crítico y revisión: ni nivel, ni modelo ligero, ni esfuerzo bajo.
    let dos = |a: Value| encargo(json!([{"agentes": [{"nivel": "maximo", "agente": "claude"}]}, {"agentes": [a]}]));
    assert!(motivo(&con(&c, padre, "critical", &nada, &dos(json!({"nivel": "medio"}))).unwrap(), 2).contains("nivel mínimo"));
    assert!(motivo(&con(&c, padre, "high", &nada, &dos(json!({"nivel": "fuerte", "agente": "codex", "modelo": "gpt-6-luna"}))).unwrap(), 2).contains("ligero"));
    assert!(motivo(&con(&c, padre, "high", &nada, &dos(json!({"nivel": "fuerte", "esfuerzo": "low"}))).unwrap(), 2).contains("esfuerzo bajo"));
    assert!(motivo(&con(&c, padre, "normal", &nada, &dos(json!({"rol": "auditor", "nivel": "barato"}))).unwrap(), 2).contains("nivel mínimo"));

    // El trabajo pedido no desaparece y lo fijado en el encargo no cambia.
    let mut a = dos(json!({"tipo": "implementacion"})); a["tipo"] = json!("verificacion");
    assert!(motivo(&con(&c, padre, "normal", &nada, &a).unwrap(), 2).contains("quita el trabajo"));
    let mut a = dos(json!({"agente": "codex"})); a["agente"] = json!("claude");
    assert!(motivo(&con(&c, padre, "normal", &nada, &a).unwrap(), 2).contains("ya fija"));

    // Lista mal formada o sin nada utilizable: error claro.
    assert!(con(&c, padre, "normal", &nada, &encargo(json!([{"agentes": [{}]}]))).is_err());
    let error = con(&c, padre, "normal", &nada, &encargo(json!([{"agentes": [{"agente": "agy"}]}, {"agentes": []}]))).unwrap_err();
    assert!(error.contains("Opción 1") && error.contains("Opción 2"), "{error}");
}

#[test]
fn conserva_los_suelos_altos_de_routing_para_roles_y_tipos() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let nada = Fijaciones::default();
    for (tipo, rol) in [
        ("arquitectura", "senior"),
        ("threat_model", "senior"),
        ("planificacion", "senior"),
        ("estadistica", "senior"),
        ("implementacion", "security"),
        ("implementacion", "data"),
        ("implementacion", "architect"),
    ] {
        let args = json!({"tarea":"x", "tipo":tipo, "opciones":[
            {"agentes":[{"nivel":"maximo"}]},
            {"agentes":[{"rol":rol,"nivel":"fuerte"}]},
        ]});
        let lista = con(&c, padre, "normal", &nada, &args).unwrap();
        assert_eq!(lista.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [1], "{tipo}/{rol}");
        assert!(motivo(&lista, 2).contains("nivel mínimo"), "{tipo}/{rol}: {}", motivo(&lista, 2));
    }
}

#[test]
fn descarta_el_modelo_si_el_catalogo_no_se_pudo_confirmar() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let proveedores = ["claude".to_string(), "codex".to_string()];
    let args = encargo(json!([
        {"agentes":[{"agente":"codex","modelo":"gpt-6.2-sol"}]},
        {"agentes":[{"agente":"claude"}]},
    ]));
    let lista = preparar(&Entorno {
        conn: &c, project: "/a", parent: Some(padre), riesgo: "normal", proveedores: &proveedores,
        fijaciones: &Fijaciones::default(), modelos: &|_| None, modelos_codex: &|| None,
    }, &args).unwrap();
    assert_eq!(lista.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [2]);
    assert!(motivo(&lista, 1).contains("no se pudo confirmar"));
    let enviado = json!(pregunta(&lista, json!({}))).to_string();
    assert!(!enviado.contains("gpt-6.2-sol"), "un modelo no confirmado no llega a Jev");
}

#[test]
fn descarta_codex_si_el_modelo_no_admite_texto_o_el_esfuerzo_no_es_compatible() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let opciones = encargo(json!([
        {"agentes": [{"agente": "codex", "modelo": "gpt-vision-only"}]},
        {"agentes": [{"agente": "codex", "modelo": "gpt-6.2-sol", "esfuerzo": "low"}]},
        {"agentes": [{"agente": "codex", "modelo": "gpt-6.2-sol", "esfuerzo": "high"}]},
    ]));
    let lista = con(&c, padre, "normal", &Fijaciones::default(), &opciones).unwrap();
    assert_eq!(lista.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [3]);
    assert!(motivo(&lista, 1).contains("no está disponible"));
    assert!(motivo(&lista, 2).contains("esfuerzo low no está disponible"));
    assert!(!json!(pregunta(&lista, json!({}))).to_string().contains("gpt-vision-only"));
}

#[test]
fn lo_fijado_por_el_usuario_prevalece() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let pin = |k: &str, v: &str| Fijacion { scope_kind: "project".into(), target_kind: k.into(), value: json!({"valor": v}), ..Default::default() };
    let args = encargo(json!([{"agentes": [{"agente": "codex"}]}, {"agentes": [{}]}, {"agentes": [{"esfuerzo": "low"}]}]));
    let l = con(&c, padre, "normal", &Fijaciones::new(vec![pin("proveedor", "claude"), pin("esfuerzo", "high")]), &args).unwrap();
    assert!(motivo(&l, 1).contains("fijado otro proveedor") && motivo(&l, 3).contains("fijado otro esfuerzo"));
    assert_eq!((l.validas[0].agentes[0].engine.as_str(), &l.validas[0].agentes[0].args["esfuerzo"]), ("claude", &json!("high")));
    let l = con(&c, padre, "normal", &Fijaciones::new(vec![pin("veto_proveedor", "codex")]), &args).unwrap();
    assert!(motivo(&l, 1).contains("vetado"));
}

#[test]
fn sesiones_abiertas_solo_si_son_suyas_estan_libres_y_no_revisan_lo_propio() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let nada = Fijaciones::default();
    let libre = hija(&c, padre, "claude", Role::Senior);
    let otra = db::create_session(&c, "/a", "claude", "x", &["X"]).unwrap().id;
    let l = con(&c, padre, "normal", &nada, &encargo(json!([
        {"agentes": [{"sesion": libre.to_string()}]}, {"agentes": [{"sesion": otra.to_string()}]},
        {"agentes": [{"sesion": libre.to_string(), "agente": "codex"}]},
        {"agentes": [{"sesion": libre.to_string(), "rol": "auditor2"}]}]))).unwrap();
    assert_eq!(l.validas[0].agentes[0].sesion, Some(libre));
    assert!(l.validas[0].agentes[0].args["sesion"].is_null(), "no se confunde con retomar un intento");
    assert!(motivo(&l, 2).contains("no la creó") && motivo(&l, 3).contains("proveedor") && motivo(&l, 4).contains("sesión nueva"));
    c.execute("INSERT INTO task_runs(scope,project,provider,session_id,started_ms,retry,outcome) VALUES('s','/a','claude',?1,0,0,'running')", [libre]).unwrap();
    let l = con(&c, padre, "normal", &nada, &encargo(json!([{"agentes": [{"sesion": libre.to_string()}]}, {"agentes": [{}]}]))).unwrap();
    assert!(motivo(&l, 1).contains("sigue trabajando"));
}

#[test]
fn paralelismo_necesita_rutas_validas_y_sin_solapamiento() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let nada = Fijaciones::default();
    let root = std::env::temp_dir().join(format!("jev-opciones-{}", uuid::Uuid::new_v4()));
    for path in ["Src/Config", "src/config", "src/a", "src/ab"] {
        std::fs::create_dir_all(root.join(path)).unwrap();
    }
    std::fs::write(root.join("src/config/settings.rs"), "").unwrap();
    let project = root.to_string_lossy().into_owned();
    let par = |a: Value, b: Value| json!({"en_paralelo":true,"agentes":[
        {"parte":"uno","archivos":a}, {"parte":"dos","archivos":b},
    ]});
    let lista = con_en(&c, &project, padre, "normal", &nada, &encargo(json!([
        {"en_paralelo":true,"agentes":[{"parte":"uno"},{"parte":"dos"}]},
        par(json!(["../privado"]), json!(["src/b"])),
        par(json!(["Src/Config"]), json!(["src/config/settings.rs"])),
        par(json!(["src/a"]), json!(["src/ab"])),
    ]))).unwrap();
    assert_eq!(lista.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [4]);
    assert!(motivo(&lista, 1).contains("rutas relativas fiables"));
    assert!(motivo(&lista, 2).contains("rutas relativas fiables"));
    assert!(motivo(&lista, 3).contains("mismos archivos"));
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn paralelismo_descarta_aliases_de_enlaces_y_rutas_no_comprobables_sin_work_git() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let nada = Fijaciones::default();
    let root = std::env::temp_dir().join(format!("jev-opciones-symlinks-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("src/shared")).unwrap();
    std::os::unix::fs::symlink(root.join("src/shared"), root.join("vendor")).unwrap();
    std::os::unix::fs::symlink(root.join("missing-target"), root.join("broken")).unwrap();
    let project = root.to_string_lossy().into_owned();
    let paralelo = |a: &str, b: &str| json!({"en_paralelo":true,"agentes":[
        {"parte":"uno","archivos":[a]}, {"parte":"dos","archivos":[b]},
    ]});
    let lista = con_en(&c, &project, padre, "normal", &nada, &encargo(json!([
        paralelo("src/shared", "vendor"),
        paralelo("src/shared", "broken/file.rs"),
        {"agentes":[{"rol":"researcher"}]},
        {"agentes":[{"rol":"auditor"}]},
    ]))).unwrap();
    assert_eq!(lista.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [3, 4]);
    assert!(motivo(&lista, 1).contains("mismos archivos"));
    assert!(motivo(&lista, 2).contains("rutas relativas fiables"));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn varios_agentes_necesitan_parte_y_areas_separadas() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let root = std::env::temp_dir().join(format!("jev-opciones-parts-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("src/a")).unwrap();
    std::fs::create_dir_all(root.join("src/ab")).unwrap();
    std::fs::write(root.join("src/a/b.rs"), "").unwrap();
    let project = root.to_string_lossy().into_owned();
    let par = |x: &str, y: &str| json!({"en_paralelo": true, "agentes": [{"parte": "uno", "archivos": [x]}, {"parte": "dos", "archivos": [y]}]});
    let l = con_en(&c, &project, padre, "normal", &Fijaciones::default(), &encargo(json!([
        par("src/a", "src/a/b.rs"), par("src/a", "src/ab"), {"agentes": [{"parte": "uno"}, {}]}, {"agentes": [{"contexto": "Mira el registro"}]}]))).unwrap();
    assert!(motivo(&l, 1).contains("mismos archivos") && motivo(&l, 3).contains("parte"));
    assert_eq!(l.validas.iter().map(|o| o.numero).collect::<Vec<_>>(), [2, 4]);
    assert!(l.validas[0].agentes[1].args["tarea"].as_str().unwrap().ends_with("dos"));
    assert!(l.validas[1].agentes[0].args["tarea"].as_str().unwrap().contains("Mira el registro"));
    assert_eq!(l.mas_barata().numero, 4, "un agente gasta menos que dos del mismo nivel");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn compara_medidas_solo_si_las_hay_de_todas_y_no_inventa() {
    let c = base();
    let padre = db::create_session(&c, "/a", "claude", "pm", &["PM"]).unwrap().id;
    let nada = Fijaciones::default();
    let args = encargo(json!([{"agentes": [{"agente": "claude"}]}, {"agentes": [{"agente": "codex", "contexto": "más texto"}]}]));
    for _ in 0..8 { turno(&c, hija(&c, padre, "claude", Role::Senior), "claude", 90_000); }
    let l = con(&c, padre, "normal", &nada, &args).unwrap();
    assert_eq!((l.validas[0].medido(), l.validas[1].medido()), (Some(90_000), None));
    assert_eq!(l.validas[1].senales()["measuredTokens"], "unknown");
    assert_eq!(l.mas_barata().numero, 1, "sin medidas de todas manda el reparto, no una cifra supuesta");
    for _ in 0..8 { turno(&c, hija(&c, padre, "codex", Role::Senior), "codex", 30_000); }
    let l = con(&c, padre, "normal", &nada, &args).unwrap();
    assert_eq!(l.mas_barata().numero, 2);
    // Sin medidas, continuar compensa con contexto corto, no con uno muy lleno.
    for (contexto, esperada) in [(20_000, 2), (180_000, 1)] {
        let s = hija(&c, padre, "claude", Role::Researcher); turno(&c, s, "claude", contexto);
        let l = con(&c, padre, "normal", &nada, &encargo(json!([{"agentes": [{"rol": "researcher"}]},
            {"agentes": [{"rol": "researcher", "sesion": s.to_string()}]}]))).unwrap();
        assert_eq!(l.mas_barata().numero, esperada, "{contexto}");
    }
}

#[test]
fn jev_recibe_solo_categorias() {
    let c = base();
    let root = std::env::temp_dir().join(format!("jev-opciones-signals-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("privado")).unwrap();
    let project = root.to_string_lossy().into_owned();
    let padre = db::create_session(&c, &project, "claude", "pm", &["PM"]).unwrap().id;
    let s = hija_en(&c, &project, padre, "claude", Role::Senior);
    turno(&c, s, "claude", 30_000);
    let l = con_en(&c, &project, padre, "normal", &Fijaciones::default(), &encargo(json!([
        {"agentes": [{"sesion": s.to_string(), "contexto": "SECRETO largo"}]},
        {"en_paralelo": true, "agentes": [
            {"agente": "codex", "modelo": "gpt-6.2-sol", "archivos": ["privado/x.rs"], "parte": "SECRETO"},
            {"agente": "codex", "archivos": ["privado/y.rs"], "parte": "CONTENIDO PRIVADO"},
        ]}]))).unwrap();
    let enviado = json!(pregunta(&l, json!({"risk": "normal"}))).to_string();
    for no in ["SECRETO", "CONTENIDO PRIVADO", "privado", "x.rs", "y.rs", "Hija", "\"T\"", "6.2"] { assert!(!enviado.contains(no), "{no}: {enviado}"); }
    assert!(enviado.contains("option_1") && enviado.contains("existing") && enviado.contains("few") && enviado.contains("parallel"));
    assert!(enviado.contains("existingContext") && enviado.contains("20k_60k") && !enviado.contains("30000"), "{enviado}");
    assert!(l.validas[1].senales()["parallel"].as_bool().unwrap());
    assert_eq!(l.validas[1].senales()["agents"][0]["files"], "few");
    std::fs::remove_dir_all(root).unwrap();
}
