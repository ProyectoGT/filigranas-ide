//! RF-21 / FE-13 (CA-04, CA-08): proyección del DTO de contenedores y estados.
//!
//! Submódulo de `containers` enlazado con `#[cfg(test)] #[path]`: Cargo no lo
//! compila como prueba de integración aparte. Las consultas usan una CLI
//! inyectada, así que no hacen falta daemon, binario `docker` ni red.

use super::*;
use serde_json::json;
use std::cell::RefCell;
use std::path::PathBuf;

/// CLI de Docker falsa: responde con la tabla de la prueba y registra cada
/// invocación para poder comprobar el orden y el ámbito de las consultas.
struct Fake<F>(F);

impl<F: Fn(&[String]) -> DockerReply> DockerCli for Fake<F> {
    async fn call(&self, args: &[String]) -> DockerReply {
        (self.0)(args)
    }
}

fn ok(body: &str) -> DockerReply {
    Ok(body.as_bytes().to_vec())
}

fn project_with_compose(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-rf21-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("compose.yml"), "services: {}\n").unwrap();
    canonical(&dir)
}

fn inspect_fixture(project: &Path) -> Vec<Value> {
    let p = |name: &str| project.join(name).to_string_lossy().into_owned();
    vec![
        json!({ "Id": "aaaaaaaaaaaa1111", "Name": "/bitacola-db-1", "Config": { "Image": "pgvector/pgvector:pg16",
            "Env": ["POSTGRES_PASSWORD=secreto"], "Labels": {
                "com.docker.compose.project.working_dir": project.to_string_lossy(),
                "com.docker.compose.service": "db" } },
            "State": { "Status": "running", "Health": { "Status": "healthy" } },
            "NetworkSettings": { "Ports": { "5432/tcp": [{ "HostIp": "127.0.0.1", "HostPort": "5433" }], "9000/tcp": null } } }),
        // Archivo de Compose dentro del proyecto, aunque la carpeta de trabajo no se publique.
        json!({ "Id": "bbbbbbbbbbbb2222", "Name": "/redis", "Config": { "Image": "redis", "Labels": {
            "com.docker.compose.project.config_files": format!("{},{}", p("otro/compose.yml"), p("infra/compose.yml")) } },
            "State": { "Status": "exited" }, "NetworkSettings": { "Ports": {} } }),
        // Mismo nombre y servicio, otro proyecto: nunca se mezcla.
        json!({ "Id": "cccccccccccc3333", "Name": "/bitacola-db-1-copia", "Config": { "Image": "postgres", "Labels": {
            "com.docker.compose.project.working_dir": p("../Bitacola2"), "com.docker.compose.service": "db" } },
            "State": { "Status": "running" }, "NetworkSettings": { "Ports": {} } }),
        // Suelto asociado a mano a este proyecto.
        json!({ "Id": "dddddddddddd4444", "Name": "/vantia-local", "Config": { "Image": "postgis", "Labels": {} },
            "State": { "Status": "exited" }, "NetworkSettings": { "Ports": {} } }),
        // Sueltos globales: se ofrecen para asociar, no son del proyecto.
        json!({ "Id": "eeeeeeeeeeee5555", "Name": "/suelto", "Config": { "Image": "nginx", "Labels": null },
            "State": { "Status": "running" }, "NetworkSettings": { "Ports": {} } }),
        json!({ "Id": "ffffffffffff6666", "Name": "/suelto-2", "Config": { "Image": "caddy", "Labels": {} },
            "State": { "Status": "exited" }, "NetworkSettings": { "Ports": {} } }),
    ]
}

#[test]
fn an_empty_catalog_is_a_valid_ok_listing_but_the_daemon_is_never_queried_for_it_twice() {
    let project = project_with_compose("vacio");
    let calls = RefCell::new(Vec::<String>::new());
    let cli = Fake(|args: &[String]| -> DockerReply {
        calls.borrow_mut().push(args.join(" "));
        match args[0].as_str() {
            "ps" => ok(""),
            "version" => ok("27.5.1\n"),
            "compose" => ok("v2.32.4\n"),
            "images" => ok(""),
            other => panic!("consulta inesperada: {other}"),
        }
    });
    let view = tauri::async_runtime::block_on(list_with(&project, &HashMap::new(), &cli, true));
    assert_eq!(view.status, "ok");
    assert!(view.message.is_none());
    assert_eq!(view.engine.as_deref(), Some("Docker 27.5.1 · Compose 2.32.4"));
    assert_eq!(view.compose_files, ["compose.yml"]);
    assert!(view.compose.is_empty() && view.linked.is_empty() && view.unlinked.is_empty());
    assert!(view.images.is_empty() && view.stats.is_empty());
    let calls = calls.borrow();
    assert!(!calls.iter().any(|call| call.starts_with("inspect") || call.starts_with("stats")), "{calls:?}");
    let _ = std::fs::remove_dir_all(&project);
}

#[test]
fn disconnection_absence_denial_and_timeout_are_distinct_states_never_an_empty_ok() {
    let project = project_with_compose("estados");
    let cases: Vec<(&str, String, String)> = vec![
        ("desconectado", "stopped".into(), "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?".into()),
        ("sin_cli", "absent".into(), "No such file or directory (os error 2)".into()),
        ("sin_permiso", "denied".into(), "permission denied while trying to connect to the Docker daemon socket".into()),
        ("raro", "error".into(), "algo raro".into()),
    ];
    for (name, expected, stderr) in &cases {
        let cli = Fake(move |args: &[String]| -> DockerReply {
            assert_eq!(args[0], "ps", "tras un fallo no se consulta nada más");
            // `failure` traduce los errores de la CLI; el ausente llega del runner.
            Err(if *expected == "absent" { command_failure(stderr.to_string()) } else { failure(stderr) })
        });
        let view = tauri::async_runtime::block_on(list_with(&project, &HashMap::new(), &cli, true));
        assert_eq!(&view.status, expected, "{name}");
        assert_ne!(view.status, "ok", "{name}: un error no es un listado vacío");
        assert!(view.message.as_deref().is_some_and(|message| !message.trim().is_empty()), "{name}");
        assert!(view.compose.is_empty() && view.linked.is_empty() && view.unlinked.is_empty(), "{name}");
        assert_eq!(view.compose_files, ["compose.yml"], "{name}: la detección local se conserva");
        assert!(view.engine.is_none(), "{name}: no se inventa un motor");
    }
    let timeout = Fake(|_args: &[String]| -> DockerReply { Err(("timeout".into(), "Docker no respondió".into())) });
    let view = tauri::async_runtime::block_on(list_with(&project, &HashMap::new(), &timeout, true));
    assert_eq!(view.status, "timeout");
    assert_ne!(view.status, "ok");
    let _ = std::fs::remove_dir_all(&project);
}

#[test]
fn a_runner_limit_or_containment_failure_is_an_error_not_a_missing_cli() {
    assert_eq!(command_failure("process_timeout: 30000ms".into()).0, "timeout");
    for limit in [
        "process_output_limit",
        "process_containment_failed: sin job object",
        "process_stdout_missing",
        "process_stderr_missing",
    ] {
        let (status, message) = command_failure(limit.into());
        assert_eq!(status, "error", "{limit}");
        assert!(message.starts_with("No se pudo leer Docker:"), "{message}");
    }
    let (status, message) = command_failure("No such file or directory (os error 2)".into());
    assert_eq!(status, "absent");
    assert!(message.contains("El resto del IDE sigue disponible"), "{message}");
}

#[test]
fn a_failed_or_malformed_inspect_after_listing_ids_is_an_error_not_an_empty_listing() {
    let project = project_with_compose("inspect");
    for (name, reply) in [
        ("fallo", Err(failure("Cannot connect to the Docker daemon. Is the docker daemon running?"))),
        ("json_roto", Ok(b"no es json".to_vec())),
        ("forma_inesperada", Ok(b"{\"Id\":\"x\"}".to_vec())),
    ] {
        let cli = Fake(move |args: &[String]| -> DockerReply {
            match args[0].as_str() {
                "ps" => ok("aaaaaaaaaaaa1111\n"),
                "inspect" => match &reply {
                    Ok(body) => Ok(body.clone()),
                    Err((status, message)) => Err((status.clone(), message.clone())),
                },
                other => panic!("consulta inesperada: {other}"),
            }
        });
        let view = tauri::async_runtime::block_on(list_with(&project, &HashMap::new(), &cli, true));
        assert_ne!(view.status, "ok", "{name}");
        assert_eq!(view.status, if name == "fallo" { "stopped" } else { "error" }, "{name}");
        assert!(view.compose.is_empty() && view.linked.is_empty() && view.unlinked.is_empty(), "{name}");
        if name != "fallo" {
            assert!(view.message.as_deref().unwrap_or("").contains("inspect"), "{name}: {:?}", view.message);
        }
    }
    let _ = std::fs::remove_dir_all(&project);
}

#[test]
fn compose_linked_and_unlinked_are_scoped_to_the_project_and_no_env_reaches_the_dto() {
    let project = project_with_compose("proyeccion");
    let inspect = inspect_fixture(&project);
    let links = HashMap::from([
        ("dddddddddddd".to_string(), project.to_string_lossy().into_owned()),
        ("eeeeeeeeeeee".to_string(), "/otro/proyecto".to_string()),
    ]);
    let calls = RefCell::new(Vec::<String>::new());
    let cli = Fake(|args: &[String]| -> DockerReply {
        calls.borrow_mut().push(args.join(" "));
        match args[0].as_str() {
            "ps" => ok("aaaaaaaaaaaa1111\nbbbbbbbbbbbb2222\ncccccccccccc3333\ndddddddddddd4444\neeeeeeeeeeee5555\nffffffffffff6666\n"),
            "inspect" => Ok(serde_json::to_vec(&inspect).unwrap()),
            "version" => ok("27.5.1\n"),
            "compose" => ok("2.32.4\n"),
            "images" => ok("{\"ID\":\"1111222233334444\",\"Repository\":\"postgres\",\"Tag\":\"16\",\"Size\":\"242MB\",\"CreatedSince\":\"2 weeks ago\"}\n"),
            "stats" => ok("{\"ID\":\"aaaaaaaaaaaa1111\",\"CPUPerc\":\"1.42%\",\"MemUsage\":\"48.2MiB / 7.65GiB\",\"MemPerc\":\"0.62%\"}\n"),
            other => panic!("consulta inesperada: {other}"),
        }
    });
    let view = tauri::async_runtime::block_on(list_with(&project, &links, &cli, true));
    assert_eq!(view.status, "ok");
    let names = |list: &[Container]| list.iter().map(|c| c.name.clone()).collect::<Vec<_>>();
    assert_eq!(names(&view.compose), ["bitacola-db-1", "redis"]);
    assert_eq!(names(&view.linked), ["vantia-local"]);
    // `suelto` está asociado a otro proyecto: ni aparece aquí ni como suelto global.
    assert_eq!(names(&view.unlinked), ["suelto-2"]);
    let db = &view.compose[0];
    assert_eq!(
        (db.health.as_deref(), db.service.as_deref(), db.ports.as_slice()),
        (Some("healthy"), Some("db"), &["127.0.0.1:5433→5432/tcp".to_string()][..])
    );
    assert_eq!(view.compose[1].service, None);
    assert_eq!(view.images.len(), 1);
    // Solo el contenedor en marcha del proyecto se consulta para estadísticas.
    assert!(calls.borrow().iter().any(|call| call == "stats --no-stream --format {{json .}} aaaaaaaaaaaa"), "{:?}", calls.borrow());
    assert!(!calls.borrow().iter().any(|call| call.starts_with("stats") && call.contains("eeeeeeeeeeee")), "{:?}", calls.borrow());
    let stats = view.stats.get("aaaaaaaaaaaa").expect("clave por id corto");
    assert_eq!(stats.mem_percent, "0.62%");
    let dto = serde_json::to_string(&view).unwrap();
    assert!(!dto.contains("secreto") && !dto.contains("POSTGRES_PASSWORD"), "{dto}");
    for key in ["\"composeFiles\"", "\"cpuPercent\"", "\"memUsage\"", "\"linked\"", "\"unlinked\""] {
        assert!(dto.contains(key), "falta {key}: {dto}");
    }
    let _ = std::fs::remove_dir_all(&project);
}

#[test]
fn engine_detection_failure_keeps_the_container_listing_valid() {
    let project = project_with_compose("motor");
    let cli = Fake(|args: &[String]| -> DockerReply {
        match args[0].as_str() {
            "ps" => ok(""),
            "version" => Err(("absent".into(), "sin docker".into())),
            "compose" => Err(("absent".into(), "sin docker".into())),
            "images" => Err(("error".into(), "imágenes no disponibles".into())),
            other => panic!("consulta inesperada: {other}"),
        }
    });
    let view = tauri::async_runtime::block_on(list_with(&project, &HashMap::new(), &cli, true));
    assert_eq!(view.status, "ok", "el catálogo de contenedores sí se leyó");
    assert!(view.engine.is_none());
    assert!(view.images.is_empty(), "un enriquecimiento fallido no inventa imágenes");
    let _ = std::fs::remove_dir_all(&project);
}

#[test]
fn images_are_capped_deduplicated_and_sorted_and_stats_ignore_invalid_lines() {
    let mut images = String::new();
    for index in 0..45 {
        images.push_str(&format!(
            "{{\"ID\":\"{index:016x}\",\"Repository\":\"repo{index:02}\",\"Tag\":\"latest\",\"Size\":\"1MB\",\"CreatedSince\":\"now\"}}\n"
        ));
    }
    images.push_str("basura\n{\"ID\":\"ffffffffffffffff\",\"Repository\":\"repo00\",\"Tag\":\"latest\",\"Size\":\"1MB\",\"CreatedSince\":\"now\"}\n");
    let parsed = parse_images(images.as_bytes());
    assert_eq!(parsed.len(), MAX_IMAGES);
    assert!(parsed.windows(2).all(|pair| (&pair[0].repository, &pair[0].tag) <= (&pair[1].repository, &pair[1].tag)));
    let stats = parse_stats(b"basura\n{\"ID\":\"aaaaaaaaaaaa1111\",\"CPUPerc\":\"1.42%\"}\n{\"ID\":\"\"}\n");
    assert_eq!(stats.len(), 1);
    assert_eq!(stats["aaaaaaaaaaaa"].cpu_percent, "1.42%");
}

#[test]
fn log_truncation_respects_utf8_boundaries() {
    let sample = format!("inicio\n{}\nfinal: ñ 🧵\n", "á".repeat(200));
    let cut = truncate_tail_utf8(&sample, 32);
    assert!(cut.starts_with("… (salida recortada"));
    assert!(cut.ends_with("final: ñ 🧵\n"), "{cut}");
    assert_eq!(truncate_tail_utf8(&sample, sample.len()), sample);
}

#[cfg(unix)]
#[test]
fn a_cancelled_runner_kills_its_whole_process_group() {
    use std::time::{Duration, Instant};

    fn process_dead(pid: u32) -> bool {
        let out = crate::cli::command("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output();
        match out {
            Ok(out) => {
                let state = String::from_utf8_lossy(&out.stdout).trim().to_ascii_lowercase();
                state.is_empty() || state.starts_with('z')
            }
            Err(_) => true,
        }
    }

    let dir = std::env::temp_dir().join(format!("filigranas-rf21-cancel-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let pid_file = dir.join("hijo.pid");
    let mut cmd = crate::cli::command("sh");
    cmd.args(["-c", &format!("sleep 30 & echo $! > {}; wait", pid_file.display())]);
    let task = tauri::async_runtime::spawn(run_command(cmd, Duration::from_secs(60)));
    let deadline = Instant::now() + Duration::from_secs(5);
    let pid = loop {
        if let Ok(text) = std::fs::read_to_string(&pid_file) {
            if let Ok(pid) = text.trim().parse::<u32>() {
                break pid;
            }
        }
        assert!(Instant::now() < deadline, "el hijo no publicó su pid");
        std::thread::sleep(Duration::from_millis(10));
    };
    task.abort();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !process_dead(pid) {
        assert!(Instant::now() < deadline, "el grupo de procesos sobrevivió a la cancelación: {pid}");
        std::thread::sleep(Duration::from_millis(10));
    }
    let _ = std::fs::remove_dir_all(&dir);
}
