//! RF-12 / CA-04: proyección de grafo de Brain con dos proyectos (A/B).
//!
//! Submódulo de `brain_graph` (enlazado con `#[cfg(test)] #[path]`): usa `read` y `Filter`
//! privados. Base SQLite en un directorio temporal propio; sin perfiles reales ni red.
use rusqlite::Connection;

use super::*;

const A: &str = "/tmp-rf12/proyecto-a";
const B: &str = "/tmp-rf12/proyecto-b";

fn fixture(dir: &std::path::Path) -> Connection {
    let conn = crate::db::open(&dir.join("filigranas.db")).unwrap();
    conn.execute_batch(&format!(
        "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status,updated_at) VALUES
         (1,'{A}','Catálogo A','g','c','normal','normal','ready',100),
         (2,'{B}','Catálogo B','g','c','normal','normal','ready',100);
         INSERT INTO task_dependencies(task_id,requires_id) VALUES(2,1);
         INSERT INTO brain_entries(id,project,task,kind,title,body,source,share,updated) VALUES
         (1,'{A}',1,'decision','Árbol de A','privado de A','acta A',1,110),
         (2,'{A}',NULL,'decision','Árbol nuevo de A','privado de A','acta A',1,111),
         (3,'{B}',NULL,'decision','Árbol de B','de B','acta B',1,110),
         (4,NULL,NULL,'preference','Árbol global','común','acta',1,110),
         (5,'{B}',1,'fact','Mal vinculado','tarea de A','acta B',1,110);
         INSERT INTO brain_links(project,from_entry,to_entry,kind) VALUES('{A}',2,4,'sustituye');"
    )).unwrap();
    conn
}

fn of(project: &str) -> Filter {
    Filter { project: Some(project.into()), ..Filter::default() }
}

fn keys(graph: &Graph) -> Vec<&str> {
    graph.nodes.iter().map(|n| n.key.as_str()).collect()
}

#[test]
fn ca04_el_grafo_de_b_no_muestra_nodos_aristas_ni_vigencias_de_a() {
    let dir = std::env::temp_dir().join(format!("filigranas-brain-rf12-grafo-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let conn = fixture(&dir);
    for filter in [of(B), Filter { memory_only: true, ..of(B) }, Filter { query: Some("arbol".into()), ..of(B) },
        Filter { focus_id: Some(1), ..of(B) }, Filter { kind: Some("task".into()), ..of(B) }] {
        let graph = read(&conn, &filter).unwrap();
        for node in &graph.nodes {
            assert!(node.project.as_deref() == Some(B), "{} se filtra a B", node.key);
            assert!(!node.body.as_deref().unwrap_or_default().contains("privado de A"));
        }
        let visible = keys(&graph);
        for edge in &graph.edges {
            assert!(visible.contains(&edge.from.as_str()) && visible.contains(&edge.to.as_str()), "{} → {}", edge.from, edge.to);
        }
    }
    // Un recuerdo de B con una tarea de A (dato heredado incoherente) no genera arista entre proyectos.
    let graph = read(&conn, &Filter { memory_only: false, ..of(B) }).unwrap();
    assert!(keys(&graph).contains(&"m:5"));
    assert!(!graph.edges.iter().any(|e| e.from == "m:5" && e.to.starts_with("t:")));
    // «sustituido» depende de la relación del proyecto consultado.
    let global = read(&conn, &Filter { memory_only: true, ..Filter::default() }).unwrap();
    assert_eq!(global.nodes.iter().find(|n| n.key == "m:4").unwrap().validity.as_deref(), Some("sustituido"));
    let a = read(&conn, &Filter { memory_only: true, ..of(A) }).unwrap();
    assert!(!keys(&a).contains(&"m:4"), "el grafo de un proyecto no incluye globales");
    let b = read(&conn, &Filter { validity: Some("sustituido".into()), memory_only: true, ..of(B) }).unwrap();
    assert!(b.nodes.iter().all(|n| n.validity.as_deref() != Some("sustituido")));
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn ca08_filtros_hostiles_del_grafo_no_rompen_la_consulta() {
    let dir = std::env::temp_dir().join(format!("filigranas-brain-rf12-grafo-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let conn = fixture(&dir);
    for query in ["\"", "*", "NEAR(a b)", "' OR 1=1 --", "%", "_", "title:arbol", "\u{0}", "árbol\" OR \"x"] {
        let graph = read(&conn, &Filter { query: Some(query.into()), ..of(B) }).unwrap_or_else(|e| panic!("{query:?}: {e}"));
        assert!(graph.nodes.iter().all(|n| n.project.as_deref() == Some(B)), "{query:?}");
    }
    assert!(read(&conn, &Filter { query: Some("x".repeat(301)), ..of(B) }).is_err());
    assert!(read(&conn, &Filter { kind: Some("x' OR 1=1".into()), ..of(B) }).is_err());
    assert!(read(&conn, &Filter { validity: Some("todo".into()), ..of(B) }).is_err());
    assert!(read(&conn, &Filter { from: Some(10), until: Some(10), ..of(B) }).is_err());
    assert!(read(&conn, &Filter { from: Some(i64::MIN), until: Some(i64::MAX), ..of(B) }).is_ok());
    assert!(read(&conn, &Filter { focus_id: Some(i64::MAX), ..of(B) }).is_ok());
    // Un proyecto que no existe no devuelve nada de otros.
    assert!(read(&conn, &of("/tmp-rf12/inexistente")).unwrap().nodes.is_empty());
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
}
