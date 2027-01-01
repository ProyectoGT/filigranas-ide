//! Recorrido completo sobre SQLite real con destinos simulados: ninguna prueba sale a la red.
use std::collections::{BTreeMap, VecDeque};

use super::*;
use crate::integrations::HealthState;

const P: &str = "/repo/h4";
const HEAD: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW_HEAD: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

type Hook = Box<dyn FnOnce(&Context, &Invocation) + Send>;

/// Destino simulado: respuestas programadas por operación y recuento de efectos.
struct Fake {
    id: &'static str,
    ops: &'static [Operation],
    gate: Option<&'static str>,
    execute: Mutex<VecDeque<Outcome>>,
    reconcile: Mutex<VecDeque<Outcome>>,
    calls: Mutex<BTreeMap<&'static str, usize>>,
    during: Mutex<Option<Hook>>,
}

impl Fake {
    fn count(&self, what: &str) -> usize {
        self.calls.lock().unwrap().get(what).copied().unwrap_or(0)
    }
    fn hit(&self, what: &'static str) {
        *self.calls.lock().unwrap().entry(what).or_default() += 1;
    }
}

impl ExternalCapability for Fake {
    fn id(&self) -> &'static str { self.id }
    fn health_check(&self, _: &Context) -> Health { Health { state: HealthState::Ready, detail: "simulado".into() } }
    fn capabilities(&self) -> &'static [Operation] { self.ops }
    fn jev_gate(&self) -> Option<&'static str> { self.gate }
    fn revoke_and_stop(&self, _: &Context, _: &str) -> CmdResult<StopReport> {
        self.hit("stop");
        match self.id {
            "github" => Err("sin conexión".into()),
            "remote" => panic!("fallo simulado"),
            "browser_qa" => { std::thread::sleep(Duration::from_secs(3)); Ok(StopReport::default()) }
            _ => Ok(StopReport { stopped: 1, uncertain: 0 }),
        }
    }
    fn execute(&self, ctx: &Context, call: &Invocation) -> Outcome {
        self.hit("execute");
        if let Some(f) = self.during.lock().unwrap().take() { f(ctx, call); }
        self.execute.lock().unwrap().pop_front().unwrap_or_else(|| Outcome::Succeeded(json!({ "op": call.operation })))
    }
    fn reconcile(&self, _: &Context, _: &Invocation) -> Outcome {
        self.hit("reconcile");
        self.reconcile.lock().unwrap().pop_front().unwrap_or_else(|| Outcome::Uncertain("sin respuesta".into()))
    }
}

const fn op(id: &'static str, effect: Effect, needs_approval: bool) -> Operation { Operation { id, effect, needs_approval } }
static SANDBOX: [Operation; 1] = [op("sandbox.create", Effect::Mutation, false)];
static QA: [Operation; 1] = [op("browser_qa.run", Effect::Read, false)];
static GITHUB: [Operation; 1] = [op("github.ci", Effect::Read, false)];
static COOLIFY: [Operation; 1] = [op("coolify.deploy_staging", Effect::Mutation, false)];
static CLOUDFLARE: [Operation; 2] = [op("cloudflare.apply_dns", Effect::Mutation, true), op("cloudflare.verify", Effect::Read, false)];

struct World {
    db: Mutex<Connection>,
    fakes: BTreeMap<&'static str, &'static Fake>,
    caps: Vec<&'static dyn ExternalCapability>,
    approvals: approval::Approvals,
    encargo: i64,
}

impl World {
    /// Encargo admitido, con su tarea y las cinco capacidades habilitadas por el usuario.
    fn new() -> Self {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO tasks(id, project, title, goal, criteria, priority, risk, status) VALUES(1, '{P}', 'H4', 'g', 'c', 'normal', 'low', 'ready');
             INSERT INTO engineering_contracts(id, project, title) VALUES(1, '{P}', 'H4');
             INSERT INTO engineering_revisions(id, contract_id, revision_no, status) VALUES(1, 1, 1, 'approved');
             INSERT INTO engineering_envelopes(id, project, revision_id, task_id, role, checkout_path, user_instruction, status, admission_status)
               VALUES(7, '{P}', 1, 1, 'implementer', '{P}', 'entrega', 'dispatched', 'admitted');
             INSERT INTO engineering_autonomy_policies(project, max_budget_cents) VALUES('{P}', 1000);"
        )).unwrap();
        crate::jev::orquestacion::fijar_modo(&conn, P, "on").unwrap();
        let mut fakes = BTreeMap::new();
        for (id, ops) in [("sandbox", &SANDBOX[..]), ("browser_qa", &QA[..]), ("github", &GITHUB[..]), ("coolify", &COOLIFY[..]), ("cloudflare", &CLOUDFLARE[..])] {
            let fake: &'static Fake = Box::leak(Box::new(Fake {
                id, ops, gate: Some("fixture"), execute: Default::default(), reconcile: Default::default(), calls: Default::default(), during: Default::default(),
            }));
            set_enabled_for_jev(&conn, P, fake, true).unwrap();
            fakes.insert(id, fake);
        }
        prepare_delivery(&conn, P, 7).unwrap();
        let caps = fakes.values().map(|f| *f as &'static dyn ExternalCapability).collect();
        Self { db: Mutex::new(conn), fakes, caps, approvals: Default::default(), encargo: 7 }
    }
    fn ctx(&self) -> Context<'_> { Context::new(&self.db, None) }
    fn sql(&self, sql: &str) { self.db.lock().unwrap().execute_batch(sql).unwrap(); }
    fn run(&self, operation: &str, head: Option<&str>) -> CmdResult<AutomationAction> {
        let (target, input) = match operation {
            "coolify.deploy_staging" => (
                "coolify:staging:app-h4".into(),
                json!({ "environment": "staging", "appId": "app-h4" }),
            ),
            "cloudflare.apply_dns" => (
                "cloudflare:staging:app.example.test".into(),
                json!({
                    "environment": "staging",
                    "zoneId": "zone-h4",
                    "recordName": "app.example.test",
                    "recordType": "A",
                    "beforeValue": "203.0.113.1",
                    "afterValue": "203.0.113.2",
                    "planId": 42
                }),
            ),
            _ => (format!("t-{operation}"), json!({})),
        };
        request(&self.ctx(), &self.caps, P, Proposal {
            encargo_id: self.encargo, operation: operation.into(), target, head_sha: head.map(Into::into), input,
        })
    }
    fn resume(&self, id: i64) -> CmdResult<AutomationAction> { resume(&self.ctx(), &self.caps, P, id) }
    fn build(&self) {
        self.sql(&format!("INSERT INTO task_runs(project, scope, provider, task_id, started_ms, ended_ms, outcome, retry) VALUES('{P}', 's', 'claude', 1, 1, 2, 'completed', 0);"));
    }
    /// Deja confirmados todos los pasos anteriores a staging.
    fn until_staging(&self, head: &str) {
        assert_eq!(self.run("sandbox.create", None).unwrap().status, "succeeded");
        self.build();
        for step in ["browser_qa.run", "github.ci"] {
            assert_eq!(self.run(step, Some(head)).unwrap().status, "succeeded");
        }
    }
    fn statuses(&self) -> Vec<String> {
        journey(&self.db.lock().unwrap(), &self.caps, P, self.encargo).unwrap().into_iter().map(|s| format!("{}={}", s.step, s.status)).collect()
    }
}

fn fails<T: std::fmt::Debug>(result: CmdResult<T>, code: &str) {
    let error = result.unwrap_err();
    assert!(error.starts_with(code), "esperado {code}, recibido {error}");
}

#[test]
fn full_journey_follows_the_recipe_and_waits_for_the_dns_approval() {
    let w = World::new();
    fails(w.run("coolify.deploy_staging", Some(HEAD)), "integration_step_pending");
    assert_eq!(w.run("sandbox.create", None).unwrap().status, "succeeded");
    fails(w.run("browser_qa.run", Some(HEAD)), "integration_step_pending");
    w.build();
    fails(w.run("browser_qa.run", None), "integration_head_required");
    assert_eq!(w.run("browser_qa.run", Some(HEAD)).unwrap().status, "succeeded");

    // CI tarda: queda en curso y se consulta, sin volver a lanzarla.
    w.fakes["github"].execute.lock().unwrap().push_back(Outcome::Running(json!({"run": 1})));
    w.fakes["github"].reconcile.lock().unwrap().extend([Outcome::Running(json!({"run": 1})), Outcome::Succeeded(json!({"checks": "ok"}))]);
    let ci = w.run("github.ci", Some(HEAD)).unwrap();
    assert_eq!(ci.status, "running");
    fails(w.run("coolify.deploy_staging", Some(HEAD)), "integration_step_pending");
    assert_eq!(w.resume(ci.id).unwrap().status, "running");
    assert_eq!(w.resume(ci.id).unwrap().status, "succeeded");
    assert_eq!((w.fakes["github"].count("execute"), w.fakes["github"].count("reconcile")), (1, 2));

    assert_eq!(w.run("coolify.deploy_staging", Some(HEAD)).unwrap().status, "succeeded");

    // DNS: reservada hasta que el usuario aprueba; ni Jev ni una reanudación la saltan.
    let dns = w.run("cloudflare.apply_dns", Some(HEAD)).unwrap();
    assert_eq!(dns.status, "reserved");
    fails(w.resume(dns.id), "integration_approval_required");
    assert_eq!(w.run("cloudflare.apply_dns", Some(HEAD)).unwrap().id, dns.id);
    assert_eq!(w.fakes["cloudflare"].count("execute"), 0);
    let approve_with = |id: &str, typed: &str| {
        let proof = serde_json::from_value(json!({ "id": id, "typed": typed })).unwrap();
        approve(&w.ctx(), &w.approvals, &w.caps, P, dns.id, &proof)
    };
    let review = serde_json::to_value(review(&w.ctx(), &w.approvals, &w.caps, P, dns.id).unwrap()).unwrap();
    let (id, code) = (review["id"].as_str().unwrap(), review["code"].as_str().unwrap());
    assert!(approve_with(id, "otro").is_err());
    assert_eq!(approve_with(id, code).unwrap().status, "succeeded");
    assert!(approve_with(id, code).is_err(), "la aprobación es de un solo uso");
    assert_eq!(w.fakes["cloudflare"].count("execute"), 1);

    assert_eq!(w.run("cloudflare.verify", Some(HEAD)).unwrap().status, "succeeded");
    println!("H4_JOURNEY (destinos simulados) {}", w.statuses().join(" -> "));
    assert_eq!(w.statuses(), ["aislar=succeeded", "implementar=completed", "qa=succeeded", "ci=succeeded", "staging=succeeded", "dns=succeeded", "verificar=succeeded"]);

    // Un commit nuevo invalida lo comprobado para el anterior.
    fails(w.run("coolify.deploy_staging", Some(NEW_HEAD)), "integration_step_pending");
}

#[test]
fn uncertain_effects_are_reconciled_and_never_repeated() {
    let w = World::new();
    w.until_staging(HEAD);
    let coolify = w.fakes["coolify"];
    coolify.execute.lock().unwrap().push_back(Outcome::Uncertain("sin respuesta en el plazo".into()));
    let deploy = w.run("coolify.deploy_staging", Some(HEAD)).unwrap();
    assert_eq!(deploy.status, "uncertain");
    // Pedirlo otra vez devuelve la misma acción; otro paso del Encargo queda bloqueado.
    assert_eq!(w.run("coolify.deploy_staging", Some(HEAD)).unwrap().id, deploy.id);
    fails(w.run("browser_qa.run", Some(NEW_HEAD)), "automation_uncertain_pending");
    assert_eq!(w.resume(deploy.id).unwrap().status, "uncertain");
    // La pausa global impide actuar, no comprobar qué ocurrió.
    automation::set_global_paused(&w.db.lock().unwrap(), true).unwrap();
    coolify.reconcile.lock().unwrap().push_back(Outcome::Succeeded(json!({"deployment": "d1"})));
    assert_eq!(w.resume(deploy.id).unwrap().status, "succeeded");
    assert_eq!((coolify.count("execute"), coolify.count("reconcile")), (1, 2));
}

#[test]
fn resume_after_a_crash_reconciles_started_work_and_runs_only_what_never_left() {
    let w = World::new();
    w.until_staging(HEAD);
    let coolify = w.fakes["coolify"];
    // Cierre durante la llamada: la fila quedó en `running` sin nada observado.
    let deploy = w.run("coolify.deploy_staging", Some(HEAD)).unwrap();
    w.sql(&format!("UPDATE automation_actions SET status='running', observed=NULL WHERE id={}", deploy.id));
    assert_eq!(w.resume(deploy.id).unwrap().status, "uncertain");
    assert_eq!(coolify.count("execute"), 1);
    // Cierre entre la reserva y el envío: es seguro ejecutarla, una sola vez.
    w.sql(&format!("UPDATE automation_actions SET status='reserved', observed=NULL WHERE id={}", deploy.id));
    assert_eq!(w.resume(deploy.id).unwrap().status, "succeeded");
    assert_eq!(w.resume(deploy.id).unwrap().status, "succeeded");
    assert_eq!(coolify.count("execute"), 2);
}

#[test]
fn a_resume_during_the_call_does_not_reconcile_it() {
    let w = World::new();
    w.until_staging(HEAD);
    let caps = w.caps.clone();
    *w.fakes["coolify"].during.lock().unwrap() = Some(Box::new(move |ctx, _| {
        let id = ctx.db(|c| c.query_row("SELECT max(id) FROM automation_actions", [], |r| r.get(0)).map_err(err)).unwrap();
        assert_eq!(resume(ctx, &caps, P, id).unwrap().status, "running");
    }));
    assert_eq!(w.run("coolify.deploy_staging", Some(HEAD)).unwrap().status, "succeeded");
    assert_eq!(w.fakes["coolify"].count("reconcile"), 0);
}

#[test]
fn the_reservation_check_accepts_only_the_exact_active_operation() {
    let w = World::new();
    *w.fakes["sandbox"].during.lock().unwrap() = Some(Box::new(|ctx, call| {
        let check = |c: &Invocation| ctx.db(|conn| c.check_reservation(conn));
        check(call).unwrap();
        for other in [
            Invocation { action_id: call.action_id + 1, ..*call }, Invocation { project: "/otro", ..*call }, Invocation { target: "otro", ..*call },
            Invocation { operation: "sandbox.remove", ..*call }, Invocation { head_sha: Some(HEAD), ..*call }, Invocation { input: &json!({"plan": 2}), ..*call },
        ] {
            fails(check(&other), "integration_reservation_invalid");
        }
        ctx.db(|conn| automation::set_global_paused(conn, true)).unwrap();
        fails(check(call), "automation_global_paused");
        ctx.db(|conn| automation::set_global_paused(conn, false)).unwrap();
        cancel(ctx, call.project, call.encargo_id).unwrap();
        fails(check(call), "integration_reservation_invalid");
    }));
    w.run("sandbox.create", None).unwrap();
}

#[test]
fn cancellation_stops_pending_steps_and_keeps_sent_effects_reconcilable() {
    let w = World::new();
    w.until_staging(HEAD);
    // Se cancela mientras el despliegue está en vuelo.
    *w.fakes["coolify"].during.lock().unwrap() = Some(Box::new(|ctx, call| cancel(ctx, call.project, call.encargo_id).unwrap()));
    w.fakes["coolify"].execute.lock().unwrap().push_back(Outcome::Running(json!({"deployment": "d1"})));
    let deploy = w.run("coolify.deploy_staging", Some(HEAD)).unwrap();
    assert_eq!(deploy.status, "running");
    fails(w.run("cloudflare.apply_dns", Some(HEAD)), "encargo_not_admitted");
    w.fakes["coolify"].reconcile.lock().unwrap().push_back(Outcome::Succeeded(json!({"deployment": "d1"})));
    assert_eq!(w.resume(deploy.id).unwrap().status, "succeeded");

    // Una reserva a la espera de aprobación se cancela sin llegar al destino.
    let w = World::new();
    w.until_staging(HEAD);
    w.run("coolify.deploy_staging", Some(HEAD)).unwrap();
    let dns = w.run("cloudflare.apply_dns", Some(HEAD)).unwrap();
    cancel(&w.ctx(), P, w.encargo).unwrap();
    assert_eq!(w.resume(dns.id).unwrap().status, "cancelled");
    assert!(review(&w.ctx(), &w.approvals, &w.caps, P, dns.id).is_err());
    assert_eq!(w.fakes["cloudflare"].count("execute"), 0);
}

#[test]
fn retries_are_bounded_per_operation_and_staging_keeps_its_own_limit() {
    let w = World::new();
    w.until_staging(HEAD);
    for (operation, fake, limit) in [("coolify.deploy_staging", "coolify", 2), ("github.ci", "github", 4)] {
        let used = w.fakes[fake].count("execute");
        for _ in used..limit {
            w.fakes[fake].execute.lock().unwrap().push_back(Outcome::Failed("rechazado".into()));
            let head = if fake == "github" { NEW_HEAD } else { HEAD };
            if fake == "github" { w.run("browser_qa.run", Some(head)).unwrap(); }
            assert_eq!(w.run(operation, Some(head)).unwrap().status, "failed");
        }
        fails(w.run(operation, Some(if fake == "github" { NEW_HEAD } else { HEAD })), "automation_budget_exhausted");
        assert_eq!(w.fakes[fake].count("execute"), limit);
    }
}

#[test]
fn every_authority_can_block_an_operation() {
    let blocked = |sql: &str, code: &str| {
        let w = World::new();
        w.sql(sql);
        fails(w.run("sandbox.create", None), code);
        assert_eq!(w.fakes["sandbox"].count("execute"), 0);
    };
    blocked("INSERT INTO settings VALUES('automation.global-paused','1')", "automation_global_paused");
    blocked(&format!("UPDATE settings SET value='sombra' WHERE key='orquestacion.v2:{P}'"), "jev_not_active");
    blocked("INSERT INTO settings VALUES('jev_autonomy_mode','disabled')", "jev_not_active");
    blocked(&format!("UPDATE engineering_autonomy_policies SET paused = 1 WHERE project = '{P}'"), "jev_not_active");
    blocked("UPDATE engineering_envelopes SET admission_status='blocked_policy'", "encargo_not_admitted");
    let waiting = World::new();
    waiting.sql("UPDATE engineering_envelopes SET admission_status='blocked_sandbox_runtime'");
    assert_eq!(waiting.run("sandbox.create", None).unwrap().status, "succeeded");
    waiting.build();
    fails(waiting.run("browser_qa.run", Some(HEAD)), "encargo_not_admitted");
    blocked("UPDATE engineering_envelopes SET recipe='correccion'", "integration_out_of_recipe");
    blocked("INSERT INTO automation_revocations(scope_kind, scope_value) VALUES('provider','sandbox')", "automation_revoked");
    blocked(&format!("UPDATE settings SET value='off' WHERE key='integrations.jev:sandbox:{P}'"), "integration_disabled");
    blocked(
        &format!("UPDATE engineering_autonomy_policies SET max_budget_cents = 100 WHERE project = '{P}';
            INSERT INTO budget_ledger(project, encargo_id, cost_cents) VALUES('{P}', 7, 100)"),
        "encargo_budget_exhausted",
    );
    let w = World::new();
    assert!(request(&w.ctx(), &w.caps, "/otro", Proposal { encargo_id: 7, operation: "sandbox.create".into(), target: "t".into(), head_sha: None, input: json!({}) }).is_err());
}

#[test]
fn registered_capabilities_stay_disabled_for_jev_until_their_gate_passes() {
    let conn = db::open(std::path::Path::new(":memory:")).unwrap();
    for cap in crate::integrations::registry() {
        assert!(!enabled_for_jev(&conn, P, cap), "{}", cap.id());
        if cap.jev_gate().is_none() {
            fails(set_enabled_for_jev(&conn, P, cap, true), "integration_gate_pending");
        }
        for op in cap.capabilities() {
            assert!(op.id.starts_with(&format!("{}.", cap.id())), "{}", op.id);
        }
    }
}

#[test]
fn kill_switch_stops_every_capability_even_if_one_fails_panics_or_hangs() {
    let fake = |id| -> &'static Fake {
        Box::leak(Box::new(Fake { id, ops: &[], gate: None, execute: Default::default(), reconcile: Default::default(), calls: Default::default(), during: Default::default() }))
    };
    let fakes: Vec<&'static Fake> = ["sandbox", "remote", "browser_qa", "github", "coolify", "cloudflare"].into_iter().map(fake).collect();
    let started = Instant::now();
    let results = stop_until(fakes.iter().map(|f| *f as &'static dyn ExternalCapability).collect(), started + Duration::from_millis(700), |cap| {
        let db = Mutex::new(Connection::open_in_memory().unwrap());
        cap.revoke_and_stop(&Context::new(&db, None), "kill-switch")
    });
    assert!(started.elapsed() < Duration::from_secs(3));
    assert!(fakes.iter().all(|f| f.count("stop") == 1));
    let ok: Vec<_> = results.iter().filter(|r| r.error.is_none()).map(|r| r.id).collect();
    assert_eq!(ok, ["sandbox", "coolify", "cloudflare"]);
}

#[test]
fn review_approve_and_dispatch_reject_incomplete_unclassified_or_mutated_plans() {
    let w = World::new();
    w.until_staging(HEAD);
    assert_eq!(w.run("coolify.deploy_staging", Some(HEAD)).unwrap().status, "succeeded");

    // 1. Plan DNS vacío (`intent_json = {}`) -> review y approve rechazados.
    let empty_dns = request(&w.ctx(), &w.caps, P, Proposal {
        encargo_id: w.encargo,
        operation: "cloudflare.apply_dns".into(),
        target: "cloudflare:staging:empty.example.test".into(),
        head_sha: Some(HEAD.into()),
        input: json!({}),
    }).unwrap();
    let err_empty = review(&w.ctx(), &w.approvals, &w.caps, P, empty_dns.id).err().unwrap();
    assert!(err_empty.starts_with("integration_plan_incomplete"), "{err_empty}");

    // 2. Destino genérico -> rechazado.
    let generic_dns = request(&w.ctx(), &w.caps, P, Proposal {
        encargo_id: w.encargo,
        operation: "cloudflare.apply_dns".into(),
        target: "default".into(),
        head_sha: Some(HEAD.into()),
        input: json!({
            "environment": "staging",
            "zoneId": "z1",
            "recordName": "app.example.test",
            "recordType": "A",
            "afterValue": "203.0.113.2",
            "planId": 99
        }),
    }).unwrap();
    let err_gen = review(&w.ctx(), &w.approvals, &w.caps, P, generic_dns.id).err().unwrap();
    assert!(err_gen.starts_with("integration_plan_incomplete"), "{err_gen}");

    // 3. Entorno sin clasificar -> rechazado.
    let unclassified_dns = request(&w.ctx(), &w.caps, P, Proposal {
        encargo_id: w.encargo,
        operation: "cloudflare.apply_dns".into(),
        target: "app.example.test".into(),
        head_sha: Some(HEAD.into()),
        input: json!({
            "zoneId": "z1",
            "recordName": "app.example.test",
            "recordType": "A",
            "afterValue": "203.0.113.2",
            "planId": 100
        }),
    }).unwrap();
    let err_env = review(&w.ctx(), &w.approvals, &w.caps, P, unclassified_dns.id).err().unwrap();
    assert!(err_env.starts_with("integration_environment_unclassified"), "{err_env}");

    // 4. Plan completo revisado y luego mutado antes de aprobar -> rechazado.
    let valid_dns = w.run("cloudflare.apply_dns", Some(HEAD)).unwrap();
    let rev = serde_json::to_value(review(&w.ctx(), &w.approvals, &w.caps, P, valid_dns.id).unwrap()).unwrap();
    assert!(rev["message"].as_str().unwrap().contains("entorno: staging"));
    w.sql(&format!(
        "UPDATE automation_actions SET intent_json = '{{\"environment\":\"staging\",\"zoneId\":\"zone-h4\",\"recordName\":\"app.example.test\",\"recordType\":\"A\",\"afterValue\":\"198.51.100.9\",\"planId\":42}}' WHERE id = {}",
        valid_dns.id
    ));
    let proof = serde_json::from_value(json!({ "id": rev["id"], "typed": rev["code"] })).unwrap();
    assert!(approve(&w.ctx(), &w.approvals, &w.caps, P, valid_dns.id, &proof).is_err());
    assert_eq!(w.fakes["cloudflare"].count("execute"), 0);
}

#[test]
fn missing_zero_or_unknown_budget_blocks_automatic_ops_but_allows_cancel_and_reconcile() {
    // 1. Sin tope fijado (`max_budget_cents IS NULL`): bloqueado fail-closed.
    let w = World::new();
    w.sql(&format!("UPDATE engineering_autonomy_policies SET max_budget_cents = NULL WHERE project = '{P}'"));
    fails(w.run("sandbox.create", None), "encargo_budget_cap_required");

    // 2. Tope 0: bloqueado.
    w.sql(&format!("UPDATE engineering_autonomy_policies SET max_budget_cents = 0 WHERE project = '{P}'"));
    fails(w.run("sandbox.create", None), "encargo_budget_exhausted");

    // 3. Coste desconocido (tokens > 0 con cost_cents = 0): no cuenta como cero.
    w.sql(&format!(
        "UPDATE engineering_autonomy_policies SET max_budget_cents = 1000 WHERE project = '{P}';
         INSERT INTO budget_ledger(project, encargo_id, tokens_in, tokens_out, cost_cents) VALUES('{P}', 7, 500, 100, 0)"
    ));
    fails(w.run("sandbox.create", None), "encargo_budget_cost_unknown");

    // 4. Reconciliar una acción incierta y cancelar nunca quedan bloqueados por presupuesto.
    let w2 = World::new();
    w2.fakes["sandbox"].execute.lock().unwrap().push_back(Outcome::Uncertain("corte".into()));
    let unc = w2.run("sandbox.create", None).unwrap();
    assert_eq!(unc.status, "uncertain");
    w2.sql(&format!("UPDATE engineering_autonomy_policies SET max_budget_cents = NULL WHERE project = '{P}'"));
    w2.fakes["sandbox"].reconcile.lock().unwrap().push_back(Outcome::Succeeded(json!({ "ok": true })));
    assert_eq!(w2.resume(unc.id).unwrap().status, "succeeded");
    cancel(&w2.ctx(), P, w2.encargo).unwrap();
}

#[test]
fn halt_integration_rejects_an_expired_or_replaced_stop_before_any_effect() {
    let db = std::sync::Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
    let gate = crate::automation::DispatchGate::default();
    let deadline = Instant::now() + Duration::from_secs(2);
    gate.set_halted(&db, true, deadline).unwrap();
    let generation = gate.generation();
    let expired = Context::new(&db, None).stopping(Instant::now(), Some((&gate, generation)));
    assert!(expired.db::<()>(|_| panic!("una parada vencida no puede escribir")).is_err());
    let pending = Context::new(&db, None).stopping(deadline, Some((&gate, generation)));
    assert_eq!(pending.stop_effect(|| Ok(42)).unwrap(), 42);
    gate.set_halted(&db, false, deadline).unwrap();
    assert!(pending.stop_effect::<()>(|| panic!("no puede parar tras reanudar")).is_err());
    gate.set_halted(&db, true, deadline).unwrap();
    assert!(pending.db::<()>(|_| panic!("no puede parar con una generación antigua")).is_err());
}
