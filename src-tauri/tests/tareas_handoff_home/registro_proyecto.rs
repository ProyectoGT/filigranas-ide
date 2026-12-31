//! Registro del proyecto: lista única, enlace con issues y creación sin duplicados. Submódulo de
//! `registro_proyecto` vía `#[path]`. Ninguna prueba llama a GitHub.
use super::*;
use std::path::Path;

const P: &str = "/repo/a";
const SLUG: &str = "demo/a";

fn open() -> Connection {
    db::open(Path::new(":memory:")).unwrap()
}

fn nota(conn: &Connection, project: &str, title: &str, kind: &str) -> InboxItem {
    inbox::save(conn, InboxInput { title: title.into(), kind: Some(kind.into()), ..Default::default() }, Some(project.into())).unwrap()
}

fn id(item: &InboxItem) -> String {
    format!("nota:{}", item.id)
}

fn entrada(conn: &Connection, id: &str) -> Entrada {
    listar(conn, P).unwrap().into_iter().find(|e| e.id == id).unwrap()
}

fn estado(conn: &Connection, id: &str) -> Option<String> {
    entrada(conn, id).issue.map(|i| i.estado)
}

fn issue(number: u64, title: &str, state: &str, labels: &[&str]) -> IssueDetail {
    IssueDetail {
        id: format!("I_{number}"), number, title: title.into(), state: state.into(), state_reason: None,
        url: format!("https://github.com/{SLUG}/issues/{number}"), author: None, body: Some("Texto\n\n<!-- filigranas-issue:0123456789abcdef -->".into()),
        labels: labels.iter().map(|l| l.to_string()).collect(), milestone: None, comments_count: 0,
        created_at: String::new(), updated_at: String::new(), closed_at: None,
    }
}

fn resultado(number: Option<u64>) -> IssueMutationResult {
    IssueMutationResult {
        project: P.into(), repository: SLUG.into(), action: "create".into(),
        outcome: if number.is_some() { "created" } else { "uncertain" }.into(), confirmed: number.is_some(), number,
        url: number.map(|n| format!("https://github.com/{SLUG}/issues/{n}")), issue: None,
        error: number.is_none().then(|| "sin respuesta".into()), error_kind: None, observed_at: 0,
    }
}

fn enviar(conn: &Connection, id: &str) -> CmdResult<(i64, bool, IssueCreateInput)> {
    let d = destino(conn, P, id)?;
    let (input, _) = borrador(conn, P, SLUG, d)?;
    let (fila, repite) = reclamar(conn, P, d, SLUG, &input)?;
    Ok((fila, repite, input))
}

#[test]
fn an_older_profile_gains_the_new_kinds_without_losing_or_rewriting_its_notes() {
    let conn = open();
    conn.execute_batch("DROP TABLE registro_issues; ALTER TABLE inbox_items DROP COLUMN registro;
        INSERT INTO inbox_items(id,project,title,body,kind) VALUES(7,'/repo/a','Antigua','texto','idea');").unwrap();
    migrate(&conn).unwrap();
    migrate(&conn).unwrap();
    assert_eq!(entrada(&conn, "nota:7").tipo, "idea");
    let bug = nota(&conn, P, "Falla", "bug");
    assert_eq!(bug.kind, "bug");
    // Una versión anterior sigue viendo un tipo que conoce.
    let base: String = conn.query_row("SELECT kind FROM inbox_items WHERE id=?1", [bug.id], |r| r.get(0)).unwrap();
    assert_eq!(base, "todo");
    let cambiada = inbox::save(&conn, InboxInput { id: Some(bug.id), title: "Falla".into(), kind: Some("idea".into()), ..Default::default() }, Some(P.into())).unwrap();
    assert_eq!(cambiada.kind, "idea");
}

#[test]
fn the_list_joins_notes_and_tasks_once_and_never_crosses_projects() {
    let mut conn = open();
    let idea = nota(&conn, P, "Plantillas", "idea");
    nota(&conn, P, "Guía", "doc");
    nota(&conn, "/repo/b", "Ajena", "bug");
    let promovida = inbox::promote_to_task(&mut conn, idea.id, None, Some("Se puede elegir una"), None).unwrap();
    conn.execute("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(90,'/repo/a','Suelta','g','c','high','normal','ready')", []).unwrap();
    let mut vistas: Vec<_> = listar(&conn, P).unwrap().into_iter().map(|e| (e.id, e.tipo, e.phase)).collect();
    vistas.sort();
    assert_eq!(vistas, [
        ("nota:1".into(), "tarea".into(), Some("pending".into())),
        ("nota:2".into(), "doc".into(), None),
        ("tarea:90".to_string(), "tarea".to_string(), Some("pending".to_string())),
    ]);
    // La tarea que salió de una nota apunta a la misma entrada.
    assert_eq!(destino(&conn, P, &format!("tarea:{}", promovida.task_id)).unwrap(), destino(&conn, P, "nota:1").unwrap());
    assert!(destino(&conn, P, "nota:3").is_err());
    assert!(destino(&conn, "/repo/b", "tarea:90").is_err());
    for mala in ["nota", "nota:x", "otra:1", ""] { assert!(destino(&conn, P, mala).is_err()); }
}

#[test]
fn automatic_mode_starts_off_and_only_schedules_new_publishable_entries() {
    let mut conn = open();
    let guardar = |conn: &Connection, antes: Option<&InboxItem>, item: &InboxItem| tras_guardar(conn, antes, item).unwrap();
    let vieja = nota(&conn, P, "Antigua", "todo");
    assert_eq!(guardar(&conn, None, &vieja), None, "apagado de serie");
    db::set_setting(&conn, &clave_auto(P), "1").unwrap();
    // Editar algo que ya estaba no lo publica.
    assert_eq!(guardar(&conn, Some(&vieja), &vieja), None);
    // Ni ideas, ni notas, ni otro proyecto, ni una nota sin proyecto.
    for item in [nota(&conn, P, "i", "idea"), nota(&conn, P, "n", "note"), nota(&conn, "/repo/b", "b", "bug")] {
        assert_eq!(guardar(&conn, None, &item), None);
    }
    let bug = nota(&conn, P, "Falla", "bug");
    let fila = guardar(&conn, None, &bug).expect("programada");
    assert_eq!(estado(&conn, &id(&bug)).as_deref(), Some("programada"));
    assert!(vigente(&conn, fila).unwrap().is_some());
    // Una idea convertida en tarea sí.
    let idea = nota(&conn, P, "Idea", "idea");
    let tarea = inbox::promote_to_task(&mut conn, idea.id, None, None, None).unwrap();
    assert!(guardar(&conn, Some(&idea), &tarea.item).is_some());
    // Deshacer es definitivo para el modo automático, pero no impide crearla a mano.
    soltar(&conn, destino(&conn, P, &id(&bug)).unwrap(), &["programada", "fallida"]).unwrap();
    assert!(vigente(&conn, fila).unwrap().is_none());
    assert_eq!(guardar(&conn, None, &bug), None);
    assert!(enviar(&conn, &id(&bug)).is_ok());
}

#[test]
fn a_scheduled_issue_is_dropped_when_it_no_longer_applies() {
    let conn = open();
    db::set_setting(&conn, &clave_auto(P), "1").unwrap();
    let programar = |titulo: &str| { let i = nota(&conn, P, titulo, "bug"); let f = tras_guardar(&conn, None, &i).unwrap().unwrap(); (i, f) };
    let editar = |i: &InboxItem, kind: &str, status: &str| inbox::save(&conn, InboxInput { id: Some(i.id), title: i.title.clone(), kind: Some(kind.into()), status: Some(status.into()), ..Default::default() }, Some(P.into())).unwrap();
    let (a, fa) = programar("a");
    editar(&a, "idea", "open");
    assert!(vigente(&conn, fa).unwrap().is_none());
    let (b, fb) = programar("b");
    editar(&b, "bug", "archived");
    assert!(vigente(&conn, fb).unwrap().is_none());
    let (c, fc) = programar("c");
    inbox::delete(&conn, c.id).unwrap();
    assert!(vigente(&conn, fc).unwrap().is_none());
    let (_, fd) = programar("d");
    assert_eq!(recuperar(&conn).unwrap(), [fd], "al reiniciar vuelve a esperar");
    crate::automation::set_global_paused(&conn, true).unwrap();
    assert!(vigente(&conn, fd).is_err(), "con todo en pausa no sale nada");
    crate::automation::set_global_paused(&conn, false).unwrap();
    db::set_setting(&conn, &clave_auto(P), "0").unwrap();
    assert!(vigente(&conn, fd).unwrap().is_none());
}

#[test]
fn issue_review_rejects_ideas_and_personal_notes() {
    let conn = open();
    for kind in ["idea", "note"] {
        let item = nota(&conn, P, "Privada", kind);
        let d = destino(&conn, P, &id(&item)).unwrap();
        let error = borrador(&conn, P, SLUG, d).err().expect("la revisión debe rechazar este tipo");
        assert!(error.contains("pueden publicarse"));
        assert!(fila(&conn, d).unwrap().is_none());
    }
}

#[test]
fn issue_creation_rejects_an_entry_turned_into_an_idea_after_review() {
    let conn = open();
    let bug = nota(&conn, P, "Falla", "bug");
    let d = destino(&conn, P, &id(&bug)).unwrap();
    let (input, _) = borrador(&conn, P, SLUG, d).unwrap();
    inbox::save(&conn, InboxInput { id: Some(bug.id), title: bug.title, kind: Some("idea".into()), ..Default::default() }, Some(P.into())).unwrap();

    let error = reclamar(&conn, P, d, SLUG, &input).unwrap_err();
    assert!(error.contains("pueden publicarse"));
    assert!(fila(&conn, d).unwrap().is_none());
}

#[test]
fn an_entry_is_claimed_once_and_an_uncertain_result_repeats_the_same_text() {
    let conn = open();
    let bug = nota(&conn, P, "Falla", "bug");
    let (fila, repite, enviado) = enviar(&conn, &id(&bug)).unwrap();
    assert!(!repite);
    assert!(enviar(&conn, &id(&bug)).is_err(), "no se reclama dos veces");
    assert!(inbox::delete(&conn, bug.id).is_err(), "no se borra a medio crear");
    // La app se cierra a mitad: queda la duda, no un fallo.
    assert!(recuperar(&conn).unwrap().is_empty());
    assert_eq!(estado(&conn, &id(&bug)).as_deref(), Some("sin_confirmar"));
    // Aunque la entrada cambie, se repite lo enviado para encontrar su marcador.
    inbox::save(&conn, InboxInput { id: Some(bug.id), title: "Otro título".into(), kind: Some("bug".into()), ..Default::default() }, Some(P.into())).unwrap();
    let (misma, repite, otra_vez) = enviar(&conn, &id(&bug)).unwrap();
    assert_eq!((misma, repite, &otra_vez), (fila, true, &enviado));
    // Un error al repetir conserva la duda y el texto.
    liquidar(&conn, fila, true, &Err("sin red".into())).unwrap();
    assert_eq!(enviar(&conn, &id(&bug)).unwrap().2, enviado);
    liquidar(&conn, fila, true, &Ok(resultado(Some(12)))).unwrap();
    let e = entrada(&conn, &id(&bug)).issue.unwrap();
    assert_eq!((e.estado.as_str(), e.number, e.issue_state.as_deref()), ("enlazada", Some(12), Some("OPEN")));
    assert!(enviar(&conn, &id(&bug)).is_err(), "ya tiene issue");
    // Con otro remoto no se repite un envío dudoso.
    let otro = nota(&conn, P, "Otro", "todo");
    let (f, _, _) = enviar(&conn, &id(&otro)).unwrap();
    liquidar(&conn, f, false, &Ok(resultado(None))).unwrap();
    assert!(borrador(&conn, P, "demo/otro", destino(&conn, P, &id(&otro)).unwrap()).is_err());
}

#[test]
fn a_failure_is_retried_with_the_current_text_and_a_shared_issue_is_not_linked_twice() {
    let conn = open();
    let a = nota(&conn, P, "Falla", "bug");
    let (fila, _, _) = enviar(&conn, &id(&a)).unwrap();
    liquidar(&conn, fila, false, &Err("sin permiso".into())).unwrap();
    assert_eq!(entrada(&conn, &id(&a)).issue.unwrap().error.as_deref(), Some("sin permiso"));
    inbox::save(&conn, InboxInput { id: Some(a.id), title: "Corregida".into(), kind: Some("bug".into()), ..Default::default() }, Some(P.into())).unwrap();
    let (fila, repite, input) = enviar(&conn, &id(&a)).unwrap();
    assert_eq!((repite, input.title.as_str()), (false, "Corregida"));
    liquidar(&conn, fila, repite, &Ok(resultado(Some(5)))).unwrap();
    let b = nota(&conn, P, "Corregida", "bug");
    let (fila, repite, _) = enviar(&conn, &id(&b)).unwrap();
    liquidar(&conn, fila, repite, &Ok(resultado(Some(5)))).unwrap();
    assert_eq!(estado(&conn, &id(&b)).as_deref(), Some("fallida"));
    assert_eq!(estado(&conn, &id(&a)).as_deref(), Some("enlazada"));
}

#[test]
fn credentials_never_reach_an_issue_and_labels_only_if_the_repository_has_them() {
    let conn = open();
    for body in ["usa ghp_abcdefghijklmnopqrstuvwxyz0123", "PASSWORD=hunter2", "-----BEGIN RSA PRIVATE KEY-----"] {
        let i = inbox::save(&conn, InboxInput { title: "Clave".into(), body: Some(body.into()), kind: Some("bug".into()), ..Default::default() }, Some(P.into())).unwrap();
        assert!(enviar(&conn, &id(&i)).unwrap_err().contains("credencial"), "{body}");
        assert_eq!(estado(&conn, &id(&i)), None);
    }
    let gh = |args: &[&str]| { assert_eq!(args[..2], ["label", "list"]); Ok(r#"[{"name":"Bug"},{"name":"bug-menor"}]"#.to_string()) };
    assert_eq!(etiquetas(&gh, SLUG, "bug").unwrap(), ["Bug"]);
    assert!(etiquetas(&gh, SLUG, "doc").unwrap().is_empty());
    let nunca = |_: &[&str]| -> Result<String, crate::delivery::api::ApiError> { panic!("una tarea no consulta etiquetas") };
    assert!(etiquetas(&nunca, SLUG, "tarea").unwrap().is_empty());
}

#[test]
fn existing_issues_can_be_linked_imported_refreshed_and_released() {
    let mut conn = open();
    let traida = traer(&conn, P, SLUG, &issue(8, &"ñ".repeat(200), "OPEN", &["Bug"])).unwrap();
    assert_eq!(traer(&conn, P, "Demo/A", &issue(8, "otra vez", "OPEN", &[])).unwrap(), traida, "no se repite");
    let e = entrada(&conn, &traida);
    assert_eq!((e.tipo.as_str(), e.body.as_str()), ("bug", "Texto"));
    assert!(e.title.ends_with('…') && e.title.len() <= MAX_TITULO);

    let otra = nota(&conn, P, "Mía", "todo");
    let d = destino(&conn, P, &id(&otra)).unwrap();
    assert!(enlazar(&conn, P, d, SLUG, &issue(8, "x", "OPEN", &[])).is_err(), "la #8 ya tiene entrada");
    enlazar(&conn, P, d, SLUG, &issue(9, "x", "OPEN", &[])).unwrap();
    assert!(enlazar(&conn, P, d, SLUG, &issue(10, "x", "OPEN", &[])).is_err());
    assert!(inbox::save(&conn, InboxInput { id: Some(otra.id), title: "Mía".into(), ..Default::default() }, Some("/repo/b".into())).is_err());

    // Con el cierre conjunto apagado, que GitHub cierre la issue no cambia la entrada.
    db::set_setting(&conn, &clave_cierre(P), "0").unwrap();
    assert_eq!(refrescar(&conn, P, SLUG, r#"[{"number":9,"state":"CLOSED"},{"number":77,"state":"CLOSED"}]"#).unwrap(), 1);
    let e = entrada(&conn, &id(&otra));
    assert_eq!((e.status.as_str(), e.issue.unwrap().issue_state.as_deref()), ("open", Some("CLOSED")));

    // Al borrar una nota promovida, su issue sigue con la tarea.
    let t = inbox::promote_to_task(&mut conn, otra.id, None, None, None).unwrap().task_id;
    inbox::delete(&conn, otra.id).unwrap();
    assert_eq!(entrada(&conn, &format!("tarea:{t}")).issue.unwrap().number, Some(9));
    soltar(&conn, destino(&conn, P, &format!("tarea:{t}")).unwrap(), &["enlazada", "sin_confirmar"]).unwrap();
    assert_eq!(estado(&conn, &format!("tarea:{t}")).as_deref(), Some("descartada"));
}

#[test]
fn the_orchestrator_reads_only_its_project_and_can_filter() {
    let conn = open();
    inbox::save(&conn, InboxInput { title: "Falla larga".into(), body: Some("ñ".repeat(700)), kind: Some("bug".into()), ..Default::default() }, Some(P.into())).unwrap();
    nota(&conn, P, "Plantillas", "idea");
    nota(&conn, "/repo/b", "Ajena", "bug");
    let titulos = |f: Value| para_agente(&conn, P, &f).unwrap()["entradas"].as_array().unwrap().iter().map(|e| e["titulo"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(titulos(Value::Null).len(), 2);
    assert_eq!(titulos(json!({"tipo": "bug"})), ["Falla larga"]);
    assert_eq!(titulos(json!({"buscar": "PLANT"})), ["Plantillas"]);
    assert!(titulos(json!({"estado": "done"})).is_empty());
    let corta = para_agente(&conn, P, &json!({"tipo": "bug"})).unwrap();
    assert_eq!((corta["entradas"][0]["recortado"].as_bool(), corta["entradas"][0]["texto"].as_str().unwrap().chars().count()), (Some(true), 600));
    let entera = para_agente(&conn, P, &json!({"id": "nota:1"})).unwrap();
    assert_eq!(entera["entradas"][0]["texto"].as_str().unwrap().chars().count(), 700);
    assert!(para_agente(&conn, P, &json!({"id": "nota:3"})).is_err());
    assert!(para_agente(&conn, P, &json!({"tipo": "otro"})).is_err());
    assert!(!entera.to_string().contains(P), "sin rutas locales");
}

fn input(id: Option<&str>, tipo: &str, title: &str, status: &str) -> EntradaInput {
    EntradaInput { id: id.map(Into::into), tipo: tipo.into(), title: title.into(), body: "Texto".into(), criteria: "Uno\nDos".into(), priority: "urgent".into(), status: status.into() }
}

#[test]
fn an_entry_is_edited_in_one_place_with_or_without_a_flow_task() {
    let mut conn = open();
    let (id, _) = guardar(&conn, P, input(None, "idea", "Plantillas", "open")).unwrap();
    let e = entrada(&conn, &id);
    assert_eq!((e.tipo.as_str(), e.criteria.as_str(), e.priority.as_str()), ("idea", "Uno\nDos", "urgent"));
    // Convertir una idea en bug es cambiarle el tipo.
    guardar(&conn, P, input(Some(&id), "bug", "Plantillas", "open")).unwrap();
    assert_eq!(entrada(&conn, &id).tipo, "bug");
    let d = destino(&conn, P, &id).unwrap();
    assert!(contenido(&conn, P, d).unwrap().0.body.ends_with("- [ ] Uno\n- [ ] Dos"));

    // Al empezarla nace una sola tarea, lista y con sus condiciones; sigue siendo un bug.
    let (task, _) = empezar(&mut conn, P, &id).unwrap();
    assert_eq!(empezar(&mut conn, P, &id).unwrap().0, task);
    let (status, criteria): (String, String) = conn.query_row("SELECT status,criteria FROM tasks WHERE id=?1", [task], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((status.as_str(), criteria.as_str()), ("ready", "Uno\nDos"));
    guardar(&conn, P, input(Some(&id), "bug", "Otro nombre", "open")).unwrap();
    let titulo: String = conn.query_row("SELECT title FROM tasks WHERE id=?1", [task], |r| r.get(0)).unwrap();
    assert_eq!((titulo.as_str(), entrada(&conn, &id).tipo.as_str()), ("Otro nombre", "bug"));
    // Una tarea de Flow no se da por hecha sin pasar por su verificación.
    assert!(guardar(&conn, P, input(Some(&id), "bug", "Otro nombre", "done")).is_err());
    conn.execute("UPDATE tasks SET status='done' WHERE id=?1", [task]).unwrap();
    assert_eq!(entrada(&conn, &id).status, "done");
    guardar(&conn, P, input(Some(&id), "bug", "Retocada", "done")).unwrap();
    assert_eq!(entrada(&conn, &id).status, "done");
    assert!(guardar(&conn, "/repo/b", input(Some(&id), "bug", "x", "open")).is_err());
    assert!(guardar(&conn, P, input(None, "otro", "x", "open")).is_err());
}

#[test]
fn a_finished_entry_closes_with_its_issue_unless_the_project_turns_it_off() {
    let conn = open();
    let nueva = |titulo: &str, number: u64| {
        let id = guardar(&conn, P, input(None, "tarea", titulo, "open")).unwrap().0;
        enlazar(&conn, P, destino(&conn, P, &id).unwrap(), SLUG, &issue(number, titulo, "OPEN", &[])).unwrap();
        id
    };
    let a = nueva("a", 1);
    let pendiente = |id: &str| por_cerrar(&conn, P, destino(&conn, P, id).unwrap()).unwrap().map(|p| p.2);
    assert_eq!(pendiente(&a), None, "abierta");
    guardar(&conn, P, input(Some(&a), "tarea", "a", "done")).unwrap();
    assert_eq!(pendiente(&a), Some(1));
    db::set_setting(&conn, &clave_cierre(P), "0").unwrap();
    assert_eq!(pendiente(&a), None, "apagado");
    db::set_setting(&conn, &clave_cierre(P), "1").unwrap();

    // Y al revés: cerrarla en GitHub da por hecha la entrada, pero no una tarea de Flow.
    let (b, c) = (nueva("b", 2), nueva("c", 3));
    let task: i64 = { conn.execute("INSERT INTO tasks(project,title,goal,criteria,priority,risk,status) VALUES(?1,'c','c','','normal','normal','ready')", [P]).unwrap(); conn.last_insert_rowid() };
    conn.execute("UPDATE inbox_items SET task_id=?1 WHERE id=?2", params![task, c.trim_start_matches("nota:")]).unwrap();
    refrescar(&conn, P, SLUG, r#"[{"number":2,"state":"CLOSED"},{"number":3,"state":"CLOSED"}]"#).unwrap();
    assert_eq!((entrada(&conn, &b).status.as_str(), entrada(&conn, &c).status.as_str()), ("done", "open"));
    // Reabrirla a mano no la vuelve a cerrar en la siguiente lectura.
    guardar(&conn, P, input(Some(&b), "tarea", "b", "open")).unwrap();
    refrescar(&conn, P, SLUG, r#"[{"number":2,"state":"CLOSED"}]"#).unwrap();
    assert_eq!(entrada(&conn, &b).status, "open");
}
