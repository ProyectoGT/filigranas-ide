-- Perfil histórico generado por db::open de 5e2106775527d3c663e6b4037e4dbe5b56dbc390 (v0.2.70-dev.0).
-- Datos sintéticos de scripts/recuperacion/datos-sinteticos-perfil.sql, sin tokens; actualizaciones CLI desactivadas.
-- Volcado SQLite con índice FTS regenerado a partir de las filas de Brain.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE acp_transcripts (
        session_id INTEGER PRIMARY KEY REFERENCES sessions(id), events TEXT NOT NULL, config TEXT NOT NULL
    );
CREATE TABLE automation_actions (
           id            INTEGER PRIMARY KEY,
           root_id       TEXT NOT NULL REFERENCES automation_roots(root_id),
           kind          TEXT NOT NULL CHECK(kind IN ('repair','staging_deploy','external_mutation')),
           provider      TEXT NOT NULL,
           target_key    TEXT NOT NULL,
           head_sha      TEXT,
           intent_json   TEXT NOT NULL,
           status        TEXT NOT NULL DEFAULT 'reserved'
                         CHECK(status IN ('reserved','running','succeeded','failed','cancelled','uncertain')),
           observed      TEXT,
           created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE automation_revocations (
           scope_kind    TEXT NOT NULL CHECK(scope_kind IN ('provider','target')),
           scope_value   TEXT NOT NULL,
           reason        TEXT NOT NULL DEFAULT '',
           revoked_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY(scope_kind, scope_value)
         );
CREATE TABLE automation_roots (
           root_id       TEXT PRIMARY KEY,
           project       TEXT NOT NULL,
           incident_key  TEXT NOT NULL,
           objective     TEXT NOT NULL DEFAULT '',
           policy        TEXT NOT NULL DEFAULT 'manual',
           auth_rev      INTEGER NOT NULL DEFAULT 1,
           status        TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','cancelled')),
           created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, incident_key)
         );
CREATE TABLE brain_entries (
           id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, task INTEGER REFERENCES tasks(id),
           kind TEXT NOT NULL CHECK(kind IN ('fact','decision','preference','constraint','evidence','outcome')),
           title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL,
           source_task INTEGER REFERENCES tasks(id), source_run INTEGER REFERENCES task_runs(id),
           share INTEGER NOT NULL, valid_until INTEGER, version INTEGER NOT NULL DEFAULT 1,
           created INTEGER NOT NULL DEFAULT(unixepoch()), updated INTEGER NOT NULL DEFAULT(unixepoch()),
           CHECK(project IS NOT NULL OR (task IS NULL AND source_task IS NULL AND source_run IS NULL)),
           CHECK(source_task IS NULL OR source_run IS NULL)
         );
INSERT INTO "brain_entries" VALUES(1,'/sintetico/proyecto-a',NULL,'fact','Recuerdo sintético','Cuerpo sintético','fixture',NULL,NULL,1,NULL,1,1797447948,1797447948);
CREATE TABLE brain_inferences (
           id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, title TEXT NOT NULL,
           draft TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()), UNIQUE(project,title)
         );
CREATE TABLE brain_links (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           project TEXT NOT NULL,
           from_entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           to_entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           kind TEXT NOT NULL CHECK(kind IN ('depende','refina','sustituye','contradice','relacionado')),
           note TEXT NOT NULL DEFAULT '',
           created INTEGER NOT NULL DEFAULT(unixepoch()),
           CHECK(from_entry <> to_entry),
           UNIQUE(project, from_entry, to_entry, kind)
         );
CREATE TABLE brain_recall (
           run INTEGER NOT NULL REFERENCES task_runs(id), entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           position INTEGER NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL,
           PRIMARY KEY(run,position)
         );
CREATE VIRTUAL TABLE brain_search USING fts5(
           title, body, source, content='brain_entries', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
         );
CREATE TABLE browser_bookmarks (
             url TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             created_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE browser_history (
             url TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             visited_at INTEGER NOT NULL DEFAULT (unixepoch()),
             visits INTEGER NOT NULL DEFAULT 1
         );
CREATE TABLE browser_sessions (
             scope TEXT PRIMARY KEY, url TEXT NOT NULL
         );
CREATE TABLE capability_context (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
           provider_key TEXT NOT NULL, hash TEXT NOT NULL, turns INTEGER NOT NULL DEFAULT 0
         , run_id INTEGER);
CREATE TABLE capability_evidence (
           run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, state TEXT NOT NULL, notes TEXT NOT NULL, revision TEXT,
           contract TEXT, evaluated_ms INTEGER NOT NULL, PRIMARY KEY(run_id, ext)
         );
CREATE TABLE capability_requests (
           session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY(session_id, ext)
         );
CREATE TABLE capability_runs (
           run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, name TEXT NOT NULL, version TEXT, commit_sha TEXT, policy TEXT NOT NULL,
           origin TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, hash TEXT, tokens INTEGER,
           kind TEXT, role TEXT, PRIMARY KEY(run_id, ext)
         );
CREATE TABLE capability_tools (
           id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
           at INTEGER NOT NULL DEFAULT (unixepoch()), name TEXT NOT NULL, detail TEXT
         );
CREATE TABLE capability_verifications (
           run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, verdict TEXT NOT NULL, note TEXT, revision TEXT,
           at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY(run_id, ext)
         );
CREATE TABLE chat_history (
             scope TEXT PRIMARY KEY, items TEXT NOT NULL, context_run INTEGER REFERENCES task_runs(id)
         );
CREATE TABLE checkout_writer_leases (
             host_id     TEXT NOT NULL,
             checkout    TEXT NOT NULL,
             run_id      INTEGER NOT NULL UNIQUE REFERENCES task_runs(id),
             session_id  INTEGER,
             generation  INTEGER NOT NULL DEFAULT 1,
             uncertain   INTEGER NOT NULL DEFAULT 0,
             acquired_at INTEGER NOT NULL DEFAULT (unixepoch()),
             updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
             PRIMARY KEY (host_id, checkout)
         );
CREATE TABLE cloudflare_dns_plans (
           id                 INTEGER PRIMARY KEY,
           zone_id            TEXT NOT NULL REFERENCES cloudflare_zones(zone_id) ON DELETE CASCADE,
           record_type        TEXT NOT NULL CHECK(record_type IN ('A','AAAA','CNAME')),
           record_name        TEXT NOT NULL,
           before_value       TEXT,
           after_value        TEXT NOT NULL,
           provider_record_id TEXT,
           status             TEXT NOT NULL DEFAULT 'planned'
                              CHECK(status IN ('planned','approved','applied','uncertain','reconciled','cancelled')),
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
INSERT INTO "cloudflare_dns_plans" VALUES(1,'zona-delegada','A','app.delegada.example.invalid',NULL,'192.0.2.10',NULL,'applied',1797447948,1797447948);
INSERT INTO "cloudflare_dns_plans" VALUES(2,'zona-directa','CNAME','www.directa.example.invalid',NULL,'directa.example.invalid',NULL,'planned',1797447948,1797447948);
CREATE TABLE cloudflare_zones (
           zone_id     TEXT PRIMARY KEY,
           project     TEXT NOT NULL,
           zone_name   TEXT NOT NULL,
           dns_writer  TEXT NOT NULL CHECK(dns_writer IN ('cloudflare_direct','dokploy_delegated')),
           tls_mode    TEXT NOT NULL DEFAULT 'full_strict' CHECK(tls_mode IN ('full_strict','full')),
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
INSERT INTO "cloudflare_zones" VALUES('zona-delegada','/sintetico/proyecto-a','delegada.example.invalid','dokploy_delegated','full_strict',1797447948);
INSERT INTO "cloudflare_zones" VALUES('zona-directa','/sintetico/proyecto-a','directa.example.invalid','cloudflare_direct','full_strict',1797447948);
CREATE TABLE composer_usage (
           id INTEGER PRIMARY KEY, at INTEGER NOT NULL DEFAULT (unixepoch()), kind TEXT NOT NULL,
           provider TEXT NOT NULL, model TEXT, input_tokens INTEGER, output_tokens INTEGER,
           cost_usd REAL, outcome TEXT NOT NULL
         );
CREATE TABLE container_links (
             container_id TEXT PRIMARY KEY,
             project      TEXT NOT NULL,
             name         TEXT NOT NULL
         );
CREATE TABLE context_compactions (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           scope              TEXT NOT NULL,
           version            INTEGER NOT NULL CHECK(version > 0),
           source_sha256      TEXT NOT NULL,
           original_chars     INTEGER NOT NULL,
           compacted_chars    INTEGER NOT NULL,
           criteria_preserved TEXT NOT NULL,
           summary_text       TEXT NOT NULL,
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, scope, version)
         );
CREATE TABLE cross_review_comments (
           id          INTEGER PRIMARY KEY,
           review_id   INTEGER NOT NULL REFERENCES cross_reviews(id) ON DELETE CASCADE,
           file_path   TEXT NOT NULL,
           line_number INTEGER,
           severity    TEXT NOT NULL DEFAULT 'medium' CHECK(severity IN ('info','low','medium','high')),
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE cross_reviews (
           id              INTEGER PRIMARY KEY,
           project         TEXT NOT NULL,
           head_sha        TEXT NOT NULL,
           reviewer_engine TEXT NOT NULL,
           reviewer_model  TEXT,
           status          TEXT NOT NULL DEFAULT 'open'
                           CHECK(status IN ('open','approved','changes_requested','stale')),
           summary         TEXT NOT NULL DEFAULT '',
           created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE delivery_archives (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           project TEXT NOT NULL,
           pr_number INTEGER,
           branch TEXT NOT NULL,
           base TEXT NOT NULL,
           head_oid TEXT NOT NULL,
           merge_commit_oid TEXT,
           cleaned_at INTEGER NOT NULL DEFAULT (unixepoch()),
           notes TEXT
         );
CREATE TABLE delivery_automation_policy (
           project TEXT PRIMARY KEY,
           mode TEXT NOT NULL DEFAULT 'manual',
           allow_auto_diagnose INTEGER NOT NULL DEFAULT 1,
           allow_auto_fix INTEGER NOT NULL DEFAULT 0,
           allow_auto_commit INTEGER NOT NULL DEFAULT 0,
           allow_auto_push INTEGER NOT NULL DEFAULT 0,
           allow_auto_cleanup INTEGER NOT NULL DEFAULT 0,
           max_retries INTEGER NOT NULL DEFAULT 3,
           updated_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE design_component_maps (
           shot INTEGER PRIMARY KEY REFERENCES design_shots(id) ON DELETE CASCADE, components TEXT NOT NULL
         );
CREATE TABLE design_references (
           id INTEGER PRIMARY KEY, screen INTEGER NOT NULL REFERENCES design_screens(id) ON DELETE CASCADE,
           name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
         );
CREATE TABLE design_screens (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
           constraints TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
           approved INTEGER REFERENCES design_shots(id), UNIQUE(project,name)
         );
CREATE TABLE design_shots (
           id INTEGER PRIMARY KEY, screen INTEGER NOT NULL REFERENCES design_screens(id),
           png BLOB NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, source TEXT NOT NULL,
           url TEXT, note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'candidate',
           observed INTEGER NOT NULL DEFAULT(unixepoch()), approved_constraints TEXT
         );
CREATE TABLE dokploy_approvals (
           token_hash   TEXT PRIMARY KEY,
           link_id      INTEGER NOT NULL REFERENCES dokploy_links(id) ON DELETE CASCADE,
           action       TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           revision_sha TEXT NOT NULL,
           expires_at   INTEGER NOT NULL,
           consumed_at  INTEGER
         );
CREATE TABLE dokploy_deployments (
           id                       INTEGER PRIMARY KEY,
           link_id                  INTEGER NOT NULL REFERENCES dokploy_links(id) ON DELETE CASCADE,
           revision_sha             TEXT NOT NULL,
           image_digest             TEXT,
           action                   TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           status                   TEXT NOT NULL DEFAULT 'planned'
                                    CHECK(status IN ('planned','running','verified','failed','uncertain')),
           production_gate_approved INTEGER NOT NULL DEFAULT 0,
           provider_deployment_id   TEXT,
           created_at               INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE dokploy_links (
           id                   INTEGER PRIMARY KEY,
           project              TEXT NOT NULL,
           environment          TEXT NOT NULL CHECK(environment IN ('staging','production')),
           app_id               TEXT NOT NULL,
           endpoint_url         TEXT NOT NULL,
           auto_deploy_detected INTEGER NOT NULL DEFAULT 0,
           created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, environment)
         );
INSERT INTO "dokploy_links" VALUES(1,'/sintetico/proyecto-a','staging','app-sintetica','https://dokploy.example.invalid',0,1797447948);
CREATE TABLE extension_log (
           id INTEGER PRIMARY KEY, at INTEGER NOT NULL DEFAULT (unixepoch()), ext TEXT NOT NULL,
           action TEXT NOT NULL, detail TEXT
         );
CREATE TABLE extension_policies (
           scope TEXT NOT NULL, role TEXT NOT NULL, ext TEXT NOT NULL, policy TEXT NOT NULL,
           PRIMARY KEY(scope, role, ext)
         );
CREATE TABLE extensions (
           id TEXT PRIMARY KEY, manifest TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
           approved TEXT NOT NULL DEFAULT '[]', previous TEXT, installed_at INTEGER NOT NULL DEFAULT (unixepoch()),
           error TEXT
         );
CREATE TABLE github_publications (
           project TEXT NOT NULL, repository TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL, oid TEXT NOT NULL,
           pending_create INTEGER NOT NULL, PRIMARY KEY(project,repository,branch,base,oid)
         );
CREATE TABLE github_pulls (
           project TEXT NOT NULL, repository TEXT NOT NULL, branch TEXT NOT NULL, number INTEGER NOT NULL,
           snapshot TEXT NOT NULL, observed_at INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY(project,repository,number)
         );
CREATE TABLE groups (
             id       INTEGER PRIMARY KEY,
             name     TEXT NOT NULL UNIQUE,
             position INTEGER NOT NULL DEFAULT 0
         );
CREATE TABLE handoff_transactions (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           logical_thread     TEXT NOT NULL,
           from_provider      TEXT NOT NULL,
           to_provider        TEXT NOT NULL,
           checkout           TEXT NOT NULL,
           permission_ceiling TEXT NOT NULL CHECK(permission_ceiling IN ('read_only','ask','auto','full')),
           checkpoint_json    TEXT,
           origin_stopped     INTEGER NOT NULL DEFAULT 0,
           state              TEXT NOT NULL DEFAULT 'requested'
                              CHECK(state IN ('requested','stopping_origin','checkpoint_ready','target_ready','transferring','resumed','aborted')),
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE health_findings (
            run INTEGER NOT NULL REFERENCES health_runs(id) ON DELETE CASCADE, fingerprint TEXT NOT NULL,
            path TEXT, line INTEGER, rule TEXT NOT NULL, severity TEXT NOT NULL, title TEXT,
            PRIMARY KEY(run,fingerprint)
         );
CREATE TABLE health_resolution (
            project TEXT NOT NULL, scope INTEGER NOT NULL, fingerprint TEXT NOT NULL,
            status TEXT NOT NULL, resolution TEXT NOT NULL, PRIMARY KEY(project,scope,fingerprint)
         );
CREATE TABLE health_runs (
            id INTEGER PRIMARY KEY, project TEXT NOT NULL, session INTEGER REFERENCES sessions(id),
            task INTEGER REFERENCES tasks(id), tool TEXT NOT NULL, version TEXT, source TEXT NOT NULL,
            revision TEXT, digest TEXT, outcome TEXT NOT NULL, observed INTEGER NOT NULL DEFAULT(unixepoch())
         );
CREATE TABLE inbox_items (
           id         INTEGER PRIMARY KEY,
           project    TEXT,
           title      TEXT NOT NULL,
           body       TEXT NOT NULL DEFAULT '',
           kind       TEXT NOT NULL DEFAULT 'idea' CHECK(kind IN ('idea','todo','note')),
           priority   TEXT CHECK(priority IS NULL OR priority IN ('low','normal','high','urgent')),
           status     TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','archived')),
           origin_ref TEXT,
           work_id    INTEGER REFERENCES work_sessions(id) ON DELETE SET NULL,
           task_id    INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE jev_ambiguous_runs (
           run_id INTEGER PRIMARY KEY REFERENCES task_runs(id) ON DELETE CASCADE
         );
CREATE TABLE jev_attempts (at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE jev_codex_baselines (
           thread TEXT PRIMARY KEY, model TEXT NOT NULL
         );
CREATE TABLE jev_routes (
           run_id INTEGER PRIMARY KEY REFERENCES task_runs(id) ON DELETE CASCADE,
           data TEXT NOT NULL
         );
CREATE TABLE larry_commits (
           project TEXT NOT NULL, branch TEXT NOT NULL, oid TEXT NOT NULL, subject TEXT NOT NULL,
           PRIMARY KEY(project,branch,oid)
         );
CREATE TABLE pr_autofix_attempts (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           project TEXT NOT NULL,
           pr_number INTEGER NOT NULL,
           head_sha TEXT NOT NULL,
           failure_signature TEXT NOT NULL,
           attempt_no INTEGER NOT NULL,
           status TEXT NOT NULL,
           pm_session_id INTEGER,
           summary TEXT,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE project_manager_claude (
             project TEXT PRIMARY KEY, session_id INTEGER NOT NULL UNIQUE REFERENCES sessions(id), active INTEGER NOT NULL
         );
CREATE TABLE projects (
             path     TEXT PRIMARY KEY,
             group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
             archived INTEGER NOT NULL DEFAULT 0
         , coordinator_thread TEXT, coordinator_profile TEXT NOT NULL DEFAULT 'hansi', coordinator_tools INTEGER NOT NULL DEFAULT 0, project_id TEXT);
INSERT INTO "projects" VALUES('/sintetico/proyecto-a',NULL,0,NULL,'hansi',0,NULL);
CREATE TABLE provider_assignments (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), parent_scope TEXT NOT NULL, trace TEXT NOT NULL);
CREATE TABLE qa_mutation_approvals (
           token_hash       TEXT PRIMARY KEY,
           session_id       INTEGER NOT NULL REFERENCES qa_sessions(id) ON DELETE CASCADE,
           lease_generation INTEGER NOT NULL DEFAULT 1,
           origin           TEXT NOT NULL,
           actor_id         TEXT NOT NULL DEFAULT '',
           action_kind      TEXT NOT NULL DEFAULT '',
           target_selector  TEXT NOT NULL DEFAULT '',
           params_hash      TEXT NOT NULL DEFAULT '',
           action_summary   TEXT NOT NULL,
           expires_at       INTEGER NOT NULL,
           consumed_at      INTEGER
         );
CREATE TABLE qa_sessions (
           id            INTEGER PRIMARY KEY,
           project       TEXT NOT NULL,
           workspace_id  TEXT NOT NULL,
           page_key      TEXT NOT NULL,
           lease_holder  TEXT NOT NULL DEFAULT 'none' CHECK(lease_holder IN ('none','agent','user')),
           status        TEXT NOT NULL DEFAULT 'idle'
                         CHECK(status IN ('idle','running','paused','user_control','stopped')),
           allowlist        TEXT NOT NULL DEFAULT '[]',
           lease_generation INTEGER NOT NULL DEFAULT 1,
           updated_at       INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, workspace_id, page_key)
         );
CREATE TABLE quota_policies (
           project    TEXT NOT NULL,
           scope      TEXT NOT NULL DEFAULT '*',
           policy     TEXT NOT NULL DEFAULT 'manual'
                      CHECK(policy IN ('manual','wait_resume','auto_handoff','handoff_or_wait')),
           updated_ms INTEGER NOT NULL,
           PRIMARY KEY(project, scope)
         );
CREATE TABLE quota_waits (
           id            INTEGER PRIMARY KEY,
           project       TEXT NOT NULL,
           scope         TEXT NOT NULL,
           provider      TEXT NOT NULL,
           reason        TEXT NOT NULL,
           policy        TEXT NOT NULL,
           attempt       INTEGER NOT NULL CHECK(attempt > 0),
           max_attempts  INTEGER NOT NULL CHECK(max_attempts > 0),
           next_retry_ms INTEGER NOT NULL,
           paused        INTEGER NOT NULL DEFAULT 0,
           status        TEXT NOT NULL DEFAULT 'waiting'
                         CHECK(status IN ('waiting','paused','resumed','exhausted','cancelled')),
           created_ms    INTEGER NOT NULL,
           updated_ms    INTEGER NOT NULL
         );
CREATE TABLE remote_command_queue (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           device_id    INTEGER NOT NULL REFERENCES remote_devices(id),
           project      TEXT NOT NULL,
           target_kind  TEXT NOT NULL,
           target_id    TEXT NOT NULL,
           action       TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           status       TEXT NOT NULL DEFAULT 'queued',
           created_at   INTEGER NOT NULL
         );
CREATE TABLE remote_device_projects (
           device_id  INTEGER NOT NULL REFERENCES remote_devices(id),
           project    TEXT NOT NULL,
           role       TEXT NOT NULL DEFAULT 'control',
           granted_at INTEGER NOT NULL,
           PRIMARY KEY(device_id, project)
         );
CREATE TABLE remote_devices (
           id           INTEGER PRIMARY KEY,
           device_name  TEXT NOT NULL,
           token_hash   TEXT NOT NULL UNIQUE,
           host_id      TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           last_seen_at INTEGER NOT NULL,
           revoked_at   INTEGER
         );
CREATE TABLE remote_events (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           project      TEXT NOT NULL,
           kind         TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           created_at   INTEGER NOT NULL
         );
CREATE TABLE remote_invites (
           id               INTEGER PRIMARY KEY,
           code_hash        TEXT NOT NULL UNIQUE,
           host_id          TEXT NOT NULL,
           host_fingerprint TEXT NOT NULL,
           created_at       INTEGER NOT NULL,
           expires_at       INTEGER NOT NULL,
           consumed_at      INTEGER
         );
CREATE TABLE remote_leases (
           host_id      TEXT NOT NULL,
           resource_key TEXT NOT NULL,
           device_id    INTEGER NOT NULL REFERENCES remote_devices(id),
           generation   INTEGER NOT NULL DEFAULT 1,
           acquired_at  INTEGER NOT NULL,
           PRIMARY KEY(host_id, resource_key)
         );
CREATE TABLE remote_used_nonces (
           nonce_hash TEXT PRIMARY KEY,
           expires_at INTEGER NOT NULL
         );
CREATE TABLE sandbox_environments (
           runtime_id   TEXT PRIMARY KEY,
           host_id      TEXT NOT NULL,
           project      TEXT NOT NULL,
           workspace_id TEXT NOT NULL,
           backend      TEXT NOT NULL CHECK(backend IN ('sbx')),
           status       TEXT NOT NULL DEFAULT 'created'
                        CHECK(status IN ('created','running','stopped','removed','failed')),
           created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE session_capabilities (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
           kind TEXT, origin TEXT NOT NULL
         );
CREATE TABLE session_permission_modes (
        session_id INTEGER PRIMARY KEY, mode TEXT NOT NULL);
CREATE TABLE sessions (
             id               INTEGER PRIMARY KEY,
             project          TEXT NOT NULL,
             engine           TEXT NOT NULL,
             name             TEXT NOT NULL,
             provider_session TEXT NOT NULL,
             effort           TEXT,
             closed           INTEGER NOT NULL DEFAULT 0,
             created_at       INTEGER NOT NULL DEFAULT (unixepoch())
         , worktree TEXT, branch TEXT, base TEXT, base_commit TEXT, integrated TEXT, task TEXT, handoff_from INTEGER, handoff_context TEXT, paused TEXT, skill_role TEXT, options TEXT, other_options TEXT, other_effort TEXT, parent_session INTEGER, title TEXT, delegated_by_pm INTEGER NOT NULL DEFAULT 0);
INSERT INTO "sessions" VALUES(1,'/sintetico/proyecto-a','claude','Sesión sintética','prov-sintetico-1',NULL,0,1797447948,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0);
CREATE TABLE settings (
             key   TEXT PRIMARY KEY,
             value TEXT NOT NULL
         );
INSERT INTO "settings" VALUES('ui.sintetico','conservar');
INSERT INTO "settings" VALUES('cli_auto_update','0');
CREATE TABLE skill_assignments (
            scope TEXT NOT NULL, role TEXT NOT NULL, skill TEXT NOT NULL, enabled INTEGER NOT NULL,
            PRIMARY KEY(scope, role, skill)
         );
CREATE TABLE studio_artifact_comments (
           id          INTEGER PRIMARY KEY,
           artifact_id INTEGER NOT NULL REFERENCES studio_artifacts(id) ON DELETE CASCADE,
           region_json TEXT,
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE studio_artifacts (
           id          INTEGER PRIMARY KEY,
           project     TEXT NOT NULL,
           logical_key TEXT NOT NULL,
           version     INTEGER NOT NULL CHECK(version > 0),
           title       TEXT NOT NULL,
           mime        TEXT NOT NULL,
           sha256      TEXT NOT NULL,
           bytes       INTEGER NOT NULL,
           blob_path   TEXT NOT NULL,
           work_id     INTEGER REFERENCES work_sessions(id) ON DELETE SET NULL,
           session_id  INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
           run_id      INTEGER REFERENCES task_runs(id) ON DELETE SET NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, logical_key, version)
         );
CREATE TABLE task_dependencies (
           task_id INTEGER NOT NULL REFERENCES tasks(id), requires_id INTEGER NOT NULL REFERENCES tasks(id),
           PRIMARY KEY (task_id, requires_id)
         );
CREATE TABLE task_plans (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, title TEXT NOT NULL,
           goal TEXT NOT NULL, criteria TEXT NOT NULL,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at INTEGER NOT NULL DEFAULT (unixepoch()), UNIQUE(id, project)
         );
CREATE TABLE task_runs (
           id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id), session_id INTEGER REFERENCES sessions(id),
           scope TEXT NOT NULL, project TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, turn TEXT,
           started_ms INTEGER NOT NULL, ended_ms INTEGER, outcome TEXT NOT NULL DEFAULT 'running',
           retry INTEGER NOT NULL, input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER,
           cost_estimate_usd REAL, quota_short_percent REAL, quota_long_percent REAL,
           quota_short_minutes INTEGER, quota_long_minutes INTEGER, context_tokens INTEGER
         , attempt INTEGER CHECK(attempt IS NULL OR attempt > 0), prompt TEXT, result TEXT, dispatched_ms INTEGER, queue_effort TEXT, error TEXT, coordinator INTEGER NOT NULL DEFAULT 0, waiting_permissions INTEGER NOT NULL DEFAULT 0);
CREATE TABLE task_sessions (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id), task_id INTEGER NOT NULL REFERENCES tasks(id)
         );
CREATE TABLE tasks (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, parent_id INTEGER REFERENCES tasks(id),
           title TEXT NOT NULL, goal TEXT NOT NULL, criteria TEXT NOT NULL,
           priority TEXT NOT NULL, risk TEXT NOT NULL, status TEXT NOT NULL,
           verification TEXT NOT NULL DEFAULT '', tests TEXT,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
         , plan_id INTEGER REFERENCES task_plans(id), prompt TEXT, agent TEXT, role TEXT);
CREATE TABLE work_agents (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id),
           work_id INTEGER NOT NULL REFERENCES work_sessions(id),
           paths TEXT NOT NULL DEFAULT '["."]'
         );
CREATE TABLE work_sessions (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, objective TEXT NOT NULL,
           branch TEXT NOT NULL, base_commit TEXT, state TEXT NOT NULL DEFAULT 'active',
           tests TEXT, evidence TEXT, reviewed_head TEXT, pr_url TEXT,
           created_at INTEGER NOT NULL DEFAULT (unixepoch())
         , checkout TEXT, project_id TEXT REFERENCES projects(project_id));
CREATE INDEX sessions_project ON sessions(project, closed);
CREATE INDEX task_plans_project ON task_plans(project);
CREATE INDEX tasks_project ON tasks(project);
CREATE INDEX task_sessions_task ON task_sessions(task_id);
CREATE INDEX tasks_plan ON tasks(plan_id);
CREATE TRIGGER tasks_plan_project_insert BEFORE INSERT ON tasks
         WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS
           (SELECT 1 FROM task_plans WHERE id=NEW.plan_id AND project=NEW.project)
         BEGIN SELECT RAISE(ABORT, 'plan fuera del proyecto'); END;
CREATE TRIGGER tasks_plan_project_update BEFORE UPDATE OF plan_id,project ON tasks
         WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS
           (SELECT 1 FROM task_plans WHERE id=NEW.plan_id AND project=NEW.project)
         BEGIN SELECT RAISE(ABORT, 'plan fuera del proyecto'); END;
CREATE UNIQUE INDEX task_runs_active ON task_runs(scope) WHERE ended_ms IS NULL;
CREATE INDEX task_runs_task ON task_runs(task_id,id);
CREATE INDEX task_runs_session ON task_runs(session_id,ended_ms);
CREATE UNIQUE INDEX task_runs_turn ON task_runs(scope,turn) WHERE turn IS NOT NULL;
CREATE UNIQUE INDEX work_checkout_active
             ON work_sessions(project, COALESCE(checkout, project)) WHERE state != 'finished';
CREATE INDEX brain_scope ON brain_entries(project,task,updated);
CREATE INDEX brain_recall_entry ON brain_recall(entry);
CREATE TRIGGER brain_index_insert AFTER INSERT ON brain_entries BEGIN
           INSERT INTO brain_search(rowid,title,body,source) VALUES(new.id,new.title,new.body,new.source);
         END;
CREATE TRIGGER brain_index_delete AFTER DELETE ON brain_entries BEGIN
           INSERT INTO brain_search(brain_search,rowid,title,body,source) VALUES('delete',old.id,old.title,old.body,old.source);
         END;
CREATE TRIGGER brain_index_edit AFTER UPDATE OF title,body,source ON brain_entries BEGIN
           INSERT INTO brain_search(brain_search,rowid,title,body,source) VALUES('delete',old.id,old.title,old.body,old.source);
           INSERT INTO brain_search(rowid,title,body,source) VALUES(new.id,new.title,new.body,new.source);
         END;
CREATE INDEX brain_links_scope ON brain_links(project);
CREATE INDEX brain_links_target_kind ON brain_links(to_entry,kind,project);
CREATE INDEX jev_attempts_at ON jev_attempts(at);
CREATE INDEX health_scope ON health_runs(project,session,id);
CREATE UNIQUE INDEX health_import ON health_runs(project,ifnull(session,0),digest) WHERE digest IS NOT NULL;
CREATE INDEX design_shots_screen ON design_shots(screen,id);
CREATE INDEX design_references_screen ON design_references(screen,id);
CREATE INDEX capability_tools_run ON capability_tools(run_id);
CREATE INDEX github_pulls_branch ON github_pulls(project,branch,observed_at);
CREATE INDEX pr_autofix_lookup
           ON pr_autofix_attempts(project, pr_number, head_sha, failure_signature);
CREATE INDEX composer_usage_at ON composer_usage(at);
CREATE INDEX inbox_items_project_status ON inbox_items(project, status, updated_at DESC);
CREATE UNIQUE INDEX automation_target_active
           ON automation_actions(target_key)
           WHERE status IN ('reserved','running','uncertain');
CREATE INDEX automation_actions_root
           ON automation_actions(root_id, kind, status);
CREATE INDEX studio_artifacts_project
           ON studio_artifacts(project, logical_key, version DESC);
CREATE INDEX quota_waits_due ON quota_waits(status, paused, next_retry_ms);
CREATE INDEX sandbox_env_project ON sandbox_environments(project, status);
CREATE INDEX qa_mutation_approvals_session
           ON qa_mutation_approvals(session_id, consumed_at);
CREATE INDEX context_compactions_scope
           ON context_compactions(project, scope, version DESC);
CREATE INDEX handoff_tx_project ON handoff_transactions(project, state, updated_at DESC);
CREATE INDEX cross_reviews_project_sha ON cross_reviews(project, head_sha);
CREATE INDEX remote_events_project_id
           ON remote_events(project, id);
CREATE INDEX checkout_writer_leases_host
             ON checkout_writer_leases(host_id, uncertain);
CREATE UNIQUE INDEX projects_identity ON projects(project_id);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('brain_entries',1);
INSERT INTO brain_search(brain_search) VALUES('rebuild');
PRAGMA user_version=2;
COMMIT;
