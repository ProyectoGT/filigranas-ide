//! RF-11: precedencia global → proyecto de los métodos internos y aislamiento
//! entre proyectos A/B. Enlazado desde `skills.rs` con `#[path]`.

use super::*;

#[test]
fn project_overrides_win_over_global_and_never_cross_projects() {
    let db = crate::db::open(Path::new(":memory:")).unwrap();
    let names = |p: &str| methods(&db, p, Role::Senior, None).unwrap().into_iter().map(|(n, _)| n).collect::<Vec<_>>();
    assert_eq!(names("/repo/a"), ["implement", "debug"]);
    set_assignment(&db, "/repo/a", Role::Senior, "implement", Some(false)).unwrap();
    assert_eq!(names("/repo/a"), ["debug"]);
    assert_eq!(names("/repo/b"), ["implement", "debug"], "A no afecta a B");
    assert_eq!(names("/repo/ab"), ["implement", "debug"], "el ámbito es la ruta exacta, no un prefijo");
    set_assignment(&db, "", Role::Senior, "debug", Some(false)).unwrap();
    assert_eq!(names("/repo/a"), Vec::<&str>::new());
    assert_eq!(names("/repo/b"), ["implement"], "la regla global llega a todos los proyectos");
    set_assignment(&db, "/repo/b", Role::Senior, "debug", Some(true)).unwrap();
    assert_eq!(names("/repo/b"), ["implement", "debug"], "el proyecto prevalece sobre la regla global");
    assert_eq!(names("/repo/a"), Vec::<&str>::new());
    // Otro rol del mismo proyecto no hereda la asignación.
    let junior = methods(&db, "/repo/a", Role::Junior, None).unwrap().into_iter().map(|(n, _)| n).collect::<Vec<_>>();
    assert_eq!(junior, ["implement", "debug"]);
    // Volver a heredar quita solo la excepción del proyecto.
    set_assignment(&db, "/repo/b", Role::Senior, "debug", None).unwrap();
    assert_eq!(names("/repo/b"), ["implement"]);
}
