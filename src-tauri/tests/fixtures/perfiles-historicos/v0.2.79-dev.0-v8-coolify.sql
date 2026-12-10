-- Perfil histórico generado por db::open de 490e10d907aa0a91eed4a3545899d77a4a064f76 (v0.2.79-dev.0)
-- con scripts/recuperacion/generar-perfil-historico.sh y datos-sinteticos-perfil-coolify.sql.
-- SQLite 3.54.0. No editar a mano: regenerar.
/* WARNING: Script requires that SQLITE_DBCONFIG_DEFENSIVE be disabled */
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE settings (
             key   TEXT PRIMARY KEY,
             value TEXT NOT NULL
         );
INSERT INTO settings VALUES('db.h4_schema_rev','v8-h4:automation,sandbox-v2,remote,browser_qa,coolify,cloudflare,studio');
INSERT INTO settings VALUES('ui.sintetico','conservar');
INSERT INTO settings VALUES('coolify.api_token','SINTETICO-NO-ES-UN-SECRETO');
CREATE TABLE groups (
             id       INTEGER PRIMARY KEY,
             name     TEXT NOT NULL UNIQUE,
             position INTEGER NOT NULL DEFAULT 0
         );
CREATE TABLE projects (
             path     TEXT PRIMARY KEY,
             group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
             archived INTEGER NOT NULL DEFAULT 0
         , coordinator_thread TEXT, coordinator_profile TEXT NOT NULL DEFAULT 'hansi', coordinator_tools INTEGER NOT NULL DEFAULT 0, project_id TEXT);
INSERT INTO projects VALUES('/sintetico/proyecto-a',NULL,0,NULL,'hansi',0,NULL);
CREATE TABLE sessions (
             id               INTEGER PRIMARY KEY,
             project          TEXT NOT NULL,
             engine           TEXT NOT NULL,
             name             TEXT NOT NULL,
             provider_session TEXT NOT NULL,
             effort           TEXT,
             closed           INTEGER NOT NULL DEFAULT 0,
             created_at       INTEGER NOT NULL DEFAULT (unixepoch())
         , worktree TEXT, branch TEXT, base TEXT, base_commit TEXT, integrated TEXT, task TEXT, handoff_from INTEGER, handoff_context TEXT, paused TEXT, skill_role TEXT, options TEXT, other_options TEXT, other_effort TEXT, parent_session INTEGER, title TEXT, delegated_by_pm INTEGER NOT NULL DEFAULT 0, role_v2 TEXT, especializacion TEXT);
INSERT INTO sessions VALUES(1,'/sintetico/proyecto-a','claude','Sesión sintética','prov-sintetico-1',NULL,0,1796854011,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,NULL,NULL);
CREATE TABLE container_links (
             container_id TEXT PRIMARY KEY,
             project      TEXT NOT NULL,
             name         TEXT NOT NULL
         );
CREATE TABLE browser_sessions (
             scope TEXT PRIMARY KEY, url TEXT NOT NULL
         );
CREATE TABLE browser_history (
             url TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             visited_at INTEGER NOT NULL DEFAULT (unixepoch()),
             visits INTEGER NOT NULL DEFAULT 1
         );
CREATE TABLE browser_bookmarks (
             url TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             created_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE task_plans (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, title TEXT NOT NULL,
           goal TEXT NOT NULL, criteria TEXT NOT NULL,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at INTEGER NOT NULL DEFAULT (unixepoch()), UNIQUE(id, project)
         );
CREATE TABLE tasks (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, parent_id INTEGER REFERENCES tasks(id),
           title TEXT NOT NULL, goal TEXT NOT NULL, criteria TEXT NOT NULL,
           priority TEXT NOT NULL, risk TEXT NOT NULL, status TEXT NOT NULL,
           verification TEXT NOT NULL DEFAULT '', tests TEXT,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
         , plan_id INTEGER REFERENCES task_plans(id), prompt TEXT, agent TEXT, role TEXT);
CREATE TABLE task_dependencies (
           task_id INTEGER NOT NULL REFERENCES tasks(id), requires_id INTEGER NOT NULL REFERENCES tasks(id),
           PRIMARY KEY (task_id, requires_id)
         );
CREATE TABLE task_sessions (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id), task_id INTEGER NOT NULL REFERENCES tasks(id)
         );
CREATE TABLE acp_transcripts (
        session_id INTEGER PRIMARY KEY REFERENCES sessions(id), events TEXT NOT NULL, config TEXT NOT NULL
    );
CREATE TABLE task_runs (
           id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id), session_id INTEGER REFERENCES sessions(id),
           scope TEXT NOT NULL, project TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, turn TEXT,
           started_ms INTEGER NOT NULL, ended_ms INTEGER, outcome TEXT NOT NULL DEFAULT 'running',
           retry INTEGER NOT NULL, input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER,
           cost_estimate_usd REAL, quota_short_percent REAL, quota_long_percent REAL,
           quota_short_minutes INTEGER, quota_long_minutes INTEGER, context_tokens INTEGER
         , attempt INTEGER CHECK(attempt IS NULL OR attempt > 0), prompt TEXT, result TEXT, dispatched_ms INTEGER, queue_effort TEXT, error TEXT, coordinator INTEGER NOT NULL DEFAULT 0, waiting_permissions INTEGER NOT NULL DEFAULT 0, queue_blocks_json TEXT, queue_order INTEGER NOT NULL DEFAULT 0, queue_revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE work_sessions (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, objective TEXT NOT NULL,
           branch TEXT NOT NULL, base_commit TEXT, state TEXT NOT NULL DEFAULT 'active',
           tests TEXT, evidence TEXT, reviewed_head TEXT, pr_url TEXT,
           created_at INTEGER NOT NULL DEFAULT (unixepoch())
         , checkout TEXT, project_id TEXT REFERENCES projects(project_id));
CREATE TABLE work_agents (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id),
           work_id INTEGER NOT NULL REFERENCES work_sessions(id),
           paths TEXT NOT NULL DEFAULT '["."]'
         );
CREATE TABLE chat_history (
             scope TEXT PRIMARY KEY, items TEXT NOT NULL, context_run INTEGER REFERENCES task_runs(id)
         );
CREATE TABLE project_manager_claude (
             project TEXT PRIMARY KEY, session_id INTEGER NOT NULL UNIQUE REFERENCES sessions(id), active INTEGER NOT NULL
         );
CREATE TABLE brain_entries (
           id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, task INTEGER REFERENCES tasks(id),
           kind TEXT NOT NULL CHECK(kind IN ('fact','decision','preference','constraint','evidence','outcome')),
           title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL,
           source_task INTEGER REFERENCES tasks(id), source_run INTEGER REFERENCES task_runs(id),
           share INTEGER NOT NULL, valid_until INTEGER, version INTEGER NOT NULL DEFAULT 1,
           created INTEGER NOT NULL DEFAULT(unixepoch()), updated INTEGER NOT NULL DEFAULT(unixepoch()), regla INTEGER NOT NULL DEFAULT 0,
           CHECK(project IS NOT NULL OR (task IS NULL AND source_task IS NULL AND source_run IS NULL)),
           CHECK(source_task IS NULL OR source_run IS NULL)
         );
INSERT INTO brain_entries VALUES(1,'/sintetico/proyecto-a',NULL,'fact','Recuerdo sintético','Cuerpo sintético','fixture',NULL,NULL,1,NULL,1,1796854011,1796854011,0);
CREATE TABLE brain_inferences (
           id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, title TEXT NOT NULL,
           draft TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()), UNIQUE(project,title)
         );
CREATE TABLE brain_recall (
           run INTEGER NOT NULL REFERENCES task_runs(id), entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           position INTEGER NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL,
           PRIMARY KEY(run,position)
         );
PRAGMA writable_schema=ON;
INSERT INTO sqlite_schema(type,name,tbl_name,rootpage,sql)VALUES('table','brain_search','brain_search',0,'CREATE VIRTUAL TABLE brain_search USING fts5(
           title, body, source, content=''brain_entries'', content_rowid=''id'', tokenize=''unicode61 remove_diacritics 2''
         )');
CREATE TABLE IF NOT EXISTS 'brain_search_data'(id INTEGER PRIMARY KEY, block BLOB);
INSERT INTO brain_search_data VALUES(1,x'01020201');
INSERT INTO brain_search_data VALUES(10,x'000000010101010001010101');
INSERT INTO brain_search_data VALUES(137438953473,x'0000003d073063756572706f010601010201076669787475726501060102020108726563756572646f010202010973696e74657469636f010803010103040d0e0d');
CREATE TABLE IF NOT EXISTS 'brain_search_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;
INSERT INTO brain_search_idx VALUES(1,x'',2);
CREATE TABLE IF NOT EXISTS 'brain_search_docsize'(id INTEGER PRIMARY KEY, sz BLOB);
INSERT INTO brain_search_docsize VALUES(1,x'020201');
CREATE TABLE IF NOT EXISTS 'brain_search_config'(k PRIMARY KEY, v) WITHOUT ROWID;
INSERT INTO brain_search_config VALUES('secure-delete',1);
INSERT INTO brain_search_config VALUES('version',4);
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
CREATE TABLE provider_assignments (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), parent_scope TEXT NOT NULL, trace TEXT NOT NULL);
CREATE TABLE jev_attempts (at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE jev_ambiguous_runs (
           run_id INTEGER PRIMARY KEY REFERENCES task_runs(id) ON DELETE CASCADE
         );
CREATE TABLE jev_codex_baselines (
           thread TEXT PRIMARY KEY, model TEXT NOT NULL
         );
CREATE TABLE jev_routes (
           run_id INTEGER PRIMARY KEY REFERENCES task_runs(id) ON DELETE CASCADE,
           data TEXT NOT NULL
         );
CREATE TABLE health_runs (
            id INTEGER PRIMARY KEY, project TEXT NOT NULL, session INTEGER REFERENCES sessions(id),
            task INTEGER REFERENCES tasks(id), tool TEXT NOT NULL, version TEXT, source TEXT NOT NULL,
            revision TEXT, digest TEXT, outcome TEXT NOT NULL, observed INTEGER NOT NULL DEFAULT(unixepoch())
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
CREATE TABLE session_permission_modes (
        session_id INTEGER PRIMARY KEY, mode TEXT NOT NULL);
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
         , sha256 TEXT, blob_path TEXT, size_bytes INTEGER);
CREATE TABLE design_component_maps (
           shot INTEGER PRIMARY KEY REFERENCES design_shots(id) ON DELETE CASCADE, components TEXT NOT NULL
         );
CREATE TABLE design_references (
           id INTEGER PRIMARY KEY, screen INTEGER NOT NULL REFERENCES design_screens(id) ON DELETE CASCADE,
           name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
         , sha256 TEXT, blob_path TEXT, size_bytes INTEGER);
CREATE TABLE skill_assignments (
            scope TEXT NOT NULL, role TEXT NOT NULL, skill TEXT NOT NULL, enabled INTEGER NOT NULL,
            PRIMARY KEY(scope, role, skill)
         );
CREATE TABLE extensions (
           id TEXT PRIMARY KEY, manifest TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
           approved TEXT NOT NULL DEFAULT '[]', previous TEXT, installed_at INTEGER NOT NULL DEFAULT (unixepoch()),
           error TEXT
         );
CREATE TABLE extension_policies (
           scope TEXT NOT NULL, role TEXT NOT NULL, ext TEXT NOT NULL, policy TEXT NOT NULL,
           PRIMARY KEY(scope, role, ext)
         );
CREATE TABLE extension_log (
           id INTEGER PRIMARY KEY, at INTEGER NOT NULL DEFAULT (unixepoch()), ext TEXT NOT NULL,
           action TEXT NOT NULL, detail TEXT
         );
CREATE TABLE session_capabilities (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
           kind TEXT, origin TEXT NOT NULL
         );
CREATE TABLE capability_requests (
           session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY(session_id, ext)
         );
CREATE TABLE capability_context (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
           provider_key TEXT NOT NULL, hash TEXT NOT NULL, turns INTEGER NOT NULL DEFAULT 0
         , run_id INTEGER);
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
CREATE TABLE capability_evidence (
           run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, state TEXT NOT NULL, notes TEXT NOT NULL, revision TEXT,
           contract TEXT, evaluated_ms INTEGER NOT NULL, PRIMARY KEY(run_id, ext)
         );
CREATE TABLE capability_verifications (
           run_id INTEGER NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
           ext TEXT NOT NULL, verdict TEXT NOT NULL, note TEXT, revision TEXT,
           at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY(run_id, ext)
         );
CREATE TABLE larry_commits (
           project TEXT NOT NULL, branch TEXT NOT NULL, oid TEXT NOT NULL, subject TEXT NOT NULL,
           PRIMARY KEY(project,branch,oid)
         );
CREATE TABLE github_pulls (
           project TEXT NOT NULL, repository TEXT NOT NULL, branch TEXT NOT NULL, number INTEGER NOT NULL,
           snapshot TEXT NOT NULL, observed_at INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY(project,repository,number)
         );
CREATE TABLE github_publications (
           project TEXT NOT NULL, repository TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL, oid TEXT NOT NULL,
           pending_create INTEGER NOT NULL, PRIMARY KEY(project,repository,branch,base,oid)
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
CREATE TABLE composer_usage (
           id INTEGER PRIMARY KEY, at INTEGER NOT NULL DEFAULT (unixepoch()), kind TEXT NOT NULL,
           provider TEXT NOT NULL, model TEXT, input_tokens INTEGER, output_tokens INTEGER,
           cost_usd REAL, outcome TEXT NOT NULL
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
         , encargo_id INTEGER, operation TEXT, idempotency_key TEXT);
CREATE TABLE automation_revocations (
           scope_kind    TEXT NOT NULL CHECK(scope_kind IN ('provider','target')),
           scope_value   TEXT NOT NULL,
           reason        TEXT NOT NULL DEFAULT '',
           revoked_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY(scope_kind, scope_value)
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
           created_at  INTEGER NOT NULL DEFAULT (unixepoch()), origin_kind TEXT, origin_ref TEXT, parent_artifact_id INTEGER, status TEXT NOT NULL DEFAULT 'ready', review_state TEXT NOT NULL DEFAULT 'draft', approved_at INTEGER,
           UNIQUE(project, logical_key, version)
         );
CREATE TABLE studio_artifact_comments (
           id          INTEGER PRIMARY KEY,
           artifact_id INTEGER NOT NULL REFERENCES studio_artifacts(id) ON DELETE CASCADE,
           region_json TEXT,
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         , author TEXT NOT NULL DEFAULT 'user', origin_session_id INTEGER, capture_sha256 TEXT);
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
CREATE TABLE sandbox_ownership (
           runtime_id TEXT PRIMARY KEY REFERENCES sandbox_environments(runtime_id),
           project TEXT NOT NULL, workspace_id TEXT NOT NULL, host_id TEXT NOT NULL,
           policy_version INTEGER NOT NULL DEFAULT 1,
           operation TEXT, uncertain INTEGER NOT NULL DEFAULT 1,
           revoked INTEGER NOT NULL DEFAULT 0,
           retired INTEGER NOT NULL DEFAULT 0,
           guest_checkout TEXT NOT NULL DEFAULT '/home/agent/workspace',
           base_sha TEXT NOT NULL DEFAULT '',
           external_id TEXT,
           task_id INTEGER, session_id INTEGER,
           checked_at INTEGER, policy_verified INTEGER NOT NULL DEFAULT 0,
           unexported INTEGER NOT NULL DEFAULT 1,
           created_at INTEGER NOT NULL DEFAULT (unixepoch())
         , provider TEXT NOT NULL DEFAULT 'shell', guest_base_sha TEXT NOT NULL DEFAULT '');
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
CREATE TABLE qa_runs (
      id TEXT PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES qa_sessions(id), actor TEXT NOT NULL,
      head_sha TEXT NOT NULL, action_id INTEGER NOT NULL, evidence_dir TEXT NOT NULL,
      sequence INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'running', created_at INTEGER NOT NULL DEFAULT (unixepoch()));
CREATE TABLE qa_evidence (
      run_id TEXT NOT NULL REFERENCES qa_runs(id), sequence INTEGER NOT NULL, status TEXT NOT NULL,
      path TEXT NOT NULL, PRIMARY KEY(run_id,sequence));
CREATE TABLE qa_public_origin_grants (
      session_id INTEGER PRIMARY KEY REFERENCES qa_sessions(id), origin TEXT NOT NULL,
      actor TEXT NOT NULL, lease_generation INTEGER NOT NULL, expires_at INTEGER NOT NULL);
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
CREATE TABLE cross_review_comments (
           id          INTEGER PRIMARY KEY,
           review_id   INTEGER NOT NULL REFERENCES cross_reviews(id) ON DELETE CASCADE,
           file_path   TEXT NOT NULL,
           line_number INTEGER,
           severity    TEXT NOT NULL DEFAULT 'medium' CHECK(severity IN ('info','low','medium','high')),
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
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
CREATE TABLE remote_devices (
           id           INTEGER PRIMARY KEY,
           device_name  TEXT NOT NULL,
           token_hash   TEXT NOT NULL UNIQUE,
           host_id      TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           last_seen_at INTEGER NOT NULL,
           revoked_at   INTEGER
         );
CREATE TABLE remote_leases (
           host_id      TEXT NOT NULL,
           resource_key TEXT NOT NULL,
           device_id    INTEGER NOT NULL REFERENCES remote_devices(id),
           generation   INTEGER NOT NULL DEFAULT 1,
           acquired_at  INTEGER NOT NULL,
           PRIMARY KEY(host_id, resource_key)
         );
CREATE TABLE remote_device_projects (
           device_id  INTEGER NOT NULL REFERENCES remote_devices(id),
           project    TEXT NOT NULL,
           role       TEXT NOT NULL DEFAULT 'control',
           granted_at INTEGER NOT NULL,
           PRIMARY KEY(device_id, project)
         );
CREATE TABLE remote_events (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           project      TEXT NOT NULL,
           kind         TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           created_at   INTEGER NOT NULL
         );
CREATE TABLE remote_command_queue (
           id               INTEGER PRIMARY KEY AUTOINCREMENT,
           device_id        INTEGER NOT NULL REFERENCES remote_devices(id),
           project          TEXT NOT NULL,
           target_kind      TEXT NOT NULL,
           target_id        TEXT NOT NULL,
           action           TEXT NOT NULL,
           payload_json     TEXT NOT NULL,
           resource_key     TEXT,
           lease_generation INTEGER,
           result_json      TEXT,
           status           TEXT NOT NULL DEFAULT 'queued',
           created_at       INTEGER NOT NULL
         , client_key TEXT);
CREATE TABLE remote_used_nonces (
           nonce_hash TEXT PRIMARY KEY,
           expires_at INTEGER NOT NULL
         );
CREATE TABLE coolify_links (
           id                   INTEGER PRIMARY KEY,
           project              TEXT NOT NULL,
           environment          TEXT NOT NULL CHECK(environment IN ('staging','production')),
           app_id               TEXT NOT NULL,
           endpoint_url         TEXT NOT NULL,
           auto_deploy_detected INTEGER NOT NULL DEFAULT 0,
           created_at           INTEGER NOT NULL DEFAULT (unixepoch()), instance_id TEXT NOT NULL DEFAULT '', coolify_project_id TEXT NOT NULL DEFAULT '', service_kind TEXT NOT NULL DEFAULT 'application', source_repo TEXT NOT NULL DEFAULT '', source_branch TEXT NOT NULL DEFAULT '', deploy_policy TEXT NOT NULL DEFAULT 'manual', health_url TEXT, ingress_host TEXT, supports_immutable_sha INTEGER NOT NULL DEFAULT 0, swarm_health_rollback INTEGER NOT NULL DEFAULT 0,
           UNIQUE(project, environment)
         );
CREATE TABLE coolify_deployments (
           id                       INTEGER PRIMARY KEY,
           link_id                  INTEGER NOT NULL REFERENCES coolify_links(id) ON DELETE CASCADE,
           revision_sha             TEXT NOT NULL,
           image_digest             TEXT,
           action                   TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           status                   TEXT NOT NULL DEFAULT 'planned'
                                    CHECK(status IN ('planned','running','verified','failed','uncertain','cancelled')),
           production_gate_approved INTEGER NOT NULL DEFAULT 0,
           provider_deployment_id   TEXT,
           created_at               INTEGER NOT NULL DEFAULT (unixepoch())
         , target_app_id TEXT NOT NULL DEFAULT '', target_endpoint_url TEXT NOT NULL DEFAULT '', target_environment TEXT NOT NULL DEFAULT '', rollback_id TEXT, idempotency_key TEXT, automation_action_id INTEGER, encargo_id INTEGER, health_checked_at INTEGER, observed_ingress_host TEXT, terminal_detected_at INTEGER, detection_latency_ms INTEGER, failure_category TEXT, failure_summary TEXT, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE coolify_approvals (
           token_hash   TEXT PRIMARY KEY,
           link_id      INTEGER NOT NULL REFERENCES coolify_links(id) ON DELETE CASCADE,
           action       TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           revision_sha TEXT NOT NULL,
           expires_at   INTEGER NOT NULL,
           consumed_at  INTEGER
         , target_app_id TEXT NOT NULL DEFAULT '', target_endpoint_url TEXT NOT NULL DEFAULT '', target_environment TEXT NOT NULL DEFAULT '');
CREATE TABLE coolify_instances (
           instance_id       TEXT PRIMARY KEY,
           name              TEXT NOT NULL,
           endpoint_url      TEXT NOT NULL,
           coolify_version   TEXT,
           capabilities_json TEXT NOT NULL DEFAULT '{}',
           secret_ref        TEXT NOT NULL,
           status            TEXT NOT NULL DEFAULT 'configured'
                             CHECK(status IN ('configured','connected','degraded','revoked')),
           last_health_at    INTEGER,
           last_error        TEXT,
           created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at        INTEGER NOT NULL DEFAULT (unixepoch())
         );
INSERT INTO coolify_instances VALUES('inst-sintetica','Sintética','https://coolify.example.invalid',NULL,'{}','coolify/inst-sintetica','configured',NULL,NULL,1796854011,1796854011);
CREATE TABLE coolify_env_refs (
           id          INTEGER PRIMARY KEY,
           link_id     INTEGER NOT NULL REFERENCES coolify_links(id) ON DELETE CASCADE,
           var_name    TEXT NOT NULL,
           scope       TEXT NOT NULL DEFAULT 'runtime'
                       CHECK(scope IN ('runtime','build_arg','build_secret')),
           is_secret   INTEGER NOT NULL DEFAULT 0 CHECK(is_secret IN (0,1)),
           plain_value TEXT,
           secret_ref  TEXT,
           updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           CHECK(is_secret = 0 OR plain_value IS NULL),
           CHECK(is_secret = 1 OR secret_ref IS NULL),
           UNIQUE(link_id, var_name, scope)
         );
CREATE TABLE coolify_deployment_events (
           id            INTEGER PRIMARY KEY,
           deployment_id INTEGER NOT NULL REFERENCES coolify_deployments(id) ON DELETE CASCADE,
           event_kind    TEXT NOT NULL,
           detail        TEXT NOT NULL,
           created_at    INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE cloudflare_zones (
           zone_id     TEXT PRIMARY KEY,
           project     TEXT NOT NULL,
           zone_name   TEXT NOT NULL,
           dns_writer  TEXT NOT NULL CHECK(dns_writer IN ('cloudflare_direct','coolify_delegated')),
           tls_mode    TEXT NOT NULL DEFAULT 'full_strict' CHECK(tls_mode IN ('full_strict','full')),
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         , verified_tls_mode TEXT NOT NULL DEFAULT 'unknown', connection_id TEXT NOT NULL DEFAULT 'default');
INSERT INTO cloudflare_zones VALUES('zona-delegada','/sintetico/proyecto-a','delegada.example.invalid','coolify_delegated','full_strict',1796854011,'unknown','default');
INSERT INTO cloudflare_zones VALUES('zona-directa','/sintetico/proyecto-a','directa.example.invalid','cloudflare_direct','full_strict',1796854011,'unknown','default');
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
         , automation_action_id INTEGER, before_snapshot TEXT, automation_owned INTEGER NOT NULL DEFAULT 1, rollback_of_plan_id INTEGER);
INSERT INTO cloudflare_dns_plans VALUES(1,'zona-delegada','A','app.delegada.example.invalid',NULL,'192.0.2.10',NULL,'applied',1796854011,1796854011,NULL,NULL,1,NULL);
INSERT INTO cloudflare_dns_plans VALUES(2,'zona-directa','CNAME','www.directa.example.invalid',NULL,'directa.example.invalid',NULL,'planned',1796854011,1796854011,NULL,NULL,1,NULL);
CREATE TABLE cloudflare_domain_bindings (
        zone_id TEXT NOT NULL REFERENCES cloudflare_zones(zone_id),
        hostname TEXT NOT NULL,
        project TEXT NOT NULL,
        deployment_id INTEGER NOT NULL,
        revision_sha TEXT NOT NULL,
        origin_json TEXT NOT NULL,
        linked_at INTEGER NOT NULL DEFAULT (unixepoch()),
        PRIMARY KEY(zone_id, hostname)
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
CREATE TABLE engineering_workspace_state (
           project       TEXT NOT NULL,
           workspace_key TEXT NOT NULL DEFAULT 'default',
           mode          TEXT NOT NULL DEFAULT 'direct'
                         CHECK(mode IN ('exploration','direct','engineering')),
           risk_profile  TEXT NOT NULL DEFAULT 'light'
                         CHECK(risk_profile IN ('light','standard','critical')),
           risk_reason   TEXT NOT NULL DEFAULT '',
           updated_by    TEXT NOT NULL DEFAULT 'system',
           updated_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY (project, workspace_key)
         );
CREATE TABLE engineering_contracts (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL UNIQUE,
           title              TEXT NOT NULL,
           active_revision_id INTEGER,
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE engineering_revisions (
           id                 INTEGER PRIMARY KEY,
           contract_id        INTEGER NOT NULL REFERENCES engineering_contracts(id) ON DELETE CASCADE,
           parent_revision_id INTEGER REFERENCES engineering_revisions(id) ON DELETE SET NULL,
           revision_no        INTEGER NOT NULL,
           status             TEXT NOT NULL DEFAULT 'draft'
                              CHECK(status IN ('draft','proposed','approved','rejected','superseded')),
           intent             TEXT NOT NULL DEFAULT '',
           scope_included     TEXT NOT NULL DEFAULT '',
           scope_excluded     TEXT NOT NULL DEFAULT '',
           constraints_text   TEXT NOT NULL DEFAULT '',
           risk_profile       TEXT NOT NULL DEFAULT 'standard'
                              CHECK(risk_profile IN ('light','standard','critical')),
           source_ref         TEXT,
           source_hash        TEXT,
           raw_markdown       TEXT,
           created_by         TEXT NOT NULL DEFAULT 'user',
           approved_by        TEXT,
           approved_at        INTEGER,
           approval_reason    TEXT,
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(contract_id, revision_no)
         );
CREATE TABLE engineering_requirements (
           id                INTEGER PRIMARY KEY,
           contract_id       INTEGER NOT NULL REFERENCES engineering_contracts(id) ON DELETE CASCADE,
           revision_id       INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           req_key           TEXT NOT NULL,
           title             TEXT NOT NULL,
           description       TEXT NOT NULL DEFAULT '',
           req_type          TEXT NOT NULL DEFAULT 'functional'
                             CHECK(req_type IN ('functional','non_functional','constraint')),
           priority          TEXT NOT NULL DEFAULT 'P1'
                             CHECK(priority IN ('P0','P1','P2')),
           definition_status TEXT NOT NULL DEFAULT 'draft'
                             CHECK(definition_status IN ('draft','approved','deprecated')),
           source_anchor     TEXT,
           created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(revision_id, req_key)
         );
CREATE TABLE engineering_criteria (
           id                  INTEGER PRIMARY KEY,
           requirement_id      INTEGER NOT NULL REFERENCES engineering_requirements(id) ON DELETE CASCADE,
           crit_key            TEXT NOT NULL,
           description         TEXT NOT NULL,
           kind                TEXT NOT NULL DEFAULT 'positive'
                               CHECK(kind IN ('positive','negative','security','persistence','performance','manual')),
           required            INTEGER NOT NULL DEFAULT 1,
           verification_method TEXT NOT NULL DEFAULT 'automated',
           UNIQUE(requirement_id, crit_key)
         );
CREATE TABLE engineering_decisions (
           id            INTEGER PRIMARY KEY,
           contract_id   INTEGER NOT NULL REFERENCES engineering_contracts(id) ON DELETE CASCADE,
           revision_id   INTEGER REFERENCES engineering_revisions(id) ON DELETE SET NULL,
           decision_key  TEXT NOT NULL,
           title         TEXT NOT NULL,
           context       TEXT NOT NULL DEFAULT '',
           alternatives  TEXT NOT NULL DEFAULT '',
           decision      TEXT NOT NULL DEFAULT '',
           consequences  TEXT NOT NULL DEFAULT '',
           status        TEXT NOT NULL DEFAULT 'proposed'
                         CHECK(status IN ('proposed','accepted','rejected','superseded')),
           superseded_by INTEGER REFERENCES engineering_decisions(id) ON DELETE SET NULL,
           decided_by    TEXT,
           decided_at    INTEGER,
           created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(contract_id, decision_key)
         );
CREATE TABLE engineering_events (
           id              INTEGER PRIMARY KEY,
           project         TEXT NOT NULL,
           entity_type     TEXT NOT NULL,
           entity_id       INTEGER NOT NULL,
           action          TEXT NOT NULL,
           actor_kind      TEXT NOT NULL CHECK(actor_kind IN ('user','agent','system')),
           actor_id        TEXT NOT NULL DEFAULT '',
           idempotency_key TEXT UNIQUE,
           payload_json    TEXT NOT NULL DEFAULT '{}',
           created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE engineering_task_links (
           id             INTEGER PRIMARY KEY,
           project        TEXT NOT NULL,
           requirement_id INTEGER NOT NULL REFERENCES engineering_requirements(id) ON DELETE CASCADE,
           criterion_id   INTEGER REFERENCES engineering_criteria(id) ON DELETE CASCADE,
           task_id        INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
           created_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE engineering_envelopes (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           workspace_key      TEXT NOT NULL DEFAULT 'default',
           revision_id        INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           task_id            INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
           role               TEXT NOT NULL
                              CHECK(role IN ('pm','researcher','architect','implementer','reviewer','qa')),
           read_only          INTEGER NOT NULL DEFAULT 0,
           checkout_path      TEXT NOT NULL,
           base_sha           TEXT NOT NULL DEFAULT '',
           risk_profile       TEXT NOT NULL DEFAULT 'standard'
                              CHECK(risk_profile IN ('light','standard','critical')),
           user_instruction   TEXT NOT NULL,
           allowed_paths_json TEXT NOT NULL DEFAULT '[]',
           automation_root_id TEXT,
           idempotency_key    TEXT UNIQUE,
           status             TEXT NOT NULL DEFAULT 'prepared'
                              CHECK(status IN ('prepared','dispatched','completed','blocked','cancelled')),
           created_by         TEXT NOT NULL DEFAULT 'user',
           created_at         INTEGER NOT NULL DEFAULT (unixepoch())
         , budget_tokens INTEGER, budget_usd REAL, isolation_mode TEXT NOT NULL DEFAULT 'worktree', admission_status TEXT NOT NULL DEFAULT 'pending', admission_reason TEXT, handoff_tx_id TEXT, recipe TEXT NOT NULL DEFAULT 'directa', parent_encargo_id INTEGER);
CREATE TABLE engineering_autonomy_policies (
           project                       TEXT NOT NULL,
           workspace_key                 TEXT NOT NULL DEFAULT 'default',
           allow_ordinary_changes        INTEGER NOT NULL DEFAULT 1,
           allow_tests                   INTEGER NOT NULL DEFAULT 1,
           require_approval_for_critical INTEGER NOT NULL DEFAULT 1,
           require_approval_for_scope    INTEGER NOT NULL DEFAULT 1,
           require_approval_for_delivery INTEGER NOT NULL DEFAULT 1,
           max_budget_cents              INTEGER,
           paused                        INTEGER NOT NULL DEFAULT 0,
           revoked_at                    INTEGER,
           updated_by                    TEXT NOT NULL DEFAULT 'system',
           updated_at                    INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY (project, workspace_key)
         );
CREATE TABLE engineering_test_cases (
           id                INTEGER PRIMARY KEY,
           project           TEXT NOT NULL,
           criterion_id      INTEGER NOT NULL REFERENCES engineering_criteria(id) ON DELETE CASCADE,
           case_key          TEXT NOT NULL,
           title             TEXT NOT NULL,
           method            TEXT NOT NULL DEFAULT 'unit'
                             CHECK(method IN ('unit','contract_fixture','integration','e2e','manual_native','security','performance','real_provider')),
           variant           TEXT NOT NULL DEFAULT 'local',
           required_for_gate INTEGER NOT NULL DEFAULT 1,
           command_hint      TEXT NOT NULL DEFAULT '',
           created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(criterion_id, case_key)
         );
CREATE TABLE engineering_evidences (
           id              INTEGER PRIMARY KEY,
           project         TEXT NOT NULL,
           revision_id     INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           criterion_id    INTEGER NOT NULL REFERENCES engineering_criteria(id) ON DELETE CASCADE,
           case_id         INTEGER REFERENCES engineering_test_cases(id) ON DELETE SET NULL,
           outcome         TEXT NOT NULL
                           CHECK(outcome IN ('passed','failed','partial','blocked','not_run','stale','not_applicable_justified')),
           method          TEXT NOT NULL DEFAULT 'unit',
           base_sha        TEXT NOT NULL,
           dirty_tree_hash TEXT,
           worktree_state  TEXT NOT NULL DEFAULT 'clean' CHECK(worktree_state IN ('clean','dirty')),
           environment     TEXT NOT NULL DEFAULT 'local',
           command_run     TEXT NOT NULL DEFAULT '',
           summary         TEXT NOT NULL DEFAULT '',
           blob_ref        TEXT,
           justification   TEXT,
           actor_kind      TEXT NOT NULL CHECK(actor_kind IN ('user','agent','system')),
           actor_id        TEXT NOT NULL DEFAULT '',
           created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE engineering_evidence_equivalences (
           id          INTEGER PRIMARY KEY,
           project     TEXT NOT NULL,
           evidence_id INTEGER NOT NULL REFERENCES engineering_evidences(id) ON DELETE CASCADE,
           target_sha  TEXT NOT NULL,
           reason      TEXT NOT NULL,
           approved_by TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(evidence_id, target_sha)
         );
CREATE TABLE engineering_acceptances (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           revision_id        INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           candidate_sha      TEXT NOT NULL,
           gate_status        TEXT NOT NULL,
           partial_scope      INTEGER NOT NULL DEFAULT 0,
           scope_note         TEXT NOT NULL DEFAULT '',
           residual_risks     TEXT NOT NULL DEFAULT '',
           accepted_by        TEXT NOT NULL,
           merge_authorized   INTEGER NOT NULL DEFAULT 0,
           publish_authorized INTEGER NOT NULL DEFAULT 0,
           deploy_authorized  INTEGER NOT NULL DEFAULT 0,
           created_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE jev_decisions (
             decision_id    TEXT PRIMARY KEY,
             schema_version INTEGER NOT NULL DEFAULT 1,
             encargo_id     TEXT,
             run_id         INTEGER,
             project        TEXT NOT NULL,
             decision_kind  TEXT NOT NULL,
             tier           TEXT NOT NULL,
             mode           TEXT NOT NULL,
             choice_json    TEXT NOT NULL,
             alternatives   TEXT NOT NULL DEFAULT '[]',
             reason         TEXT NOT NULL,
             evidence_json  TEXT NOT NULL DEFAULT '{}',
             constraints    TEXT NOT NULL DEFAULT '[]',
             cost_tokens    INTEGER NOT NULL DEFAULT 0,
             cost_ms        INTEGER NOT NULL DEFAULT 0,
             created_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE context_manifests (
             manifest_id    TEXT PRIMARY KEY,
             schema_version INTEGER NOT NULL DEFAULT 1,
             run_id         INTEGER,
             encargo_id     TEXT,
             project        TEXT NOT NULL,
             adapter        TEXT NOT NULL,
             delivery       TEXT NOT NULL,
             segments_json  TEXT NOT NULL,
             native_json    TEXT NOT NULL DEFAULT '[]',
             excluded_json  TEXT NOT NULL DEFAULT '[]',
             hash_total     TEXT NOT NULL,
             tokens_total   INTEGER NOT NULL DEFAULT 0,
             created_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE jev_pins (
             pin_id         TEXT PRIMARY KEY,
             schema_version INTEGER NOT NULL DEFAULT 1,
             scope_kind     TEXT NOT NULL CHECK (scope_kind IN ('global', 'project', 'objective', 'encargo')),
             scope_key      TEXT NOT NULL DEFAULT '',
             target_kind    TEXT NOT NULL,
             value_json     TEXT NOT NULL,
             reason         TEXT NOT NULL DEFAULT '',
             active         INTEGER NOT NULL DEFAULT 1,
             created_at     INTEGER NOT NULL DEFAULT (unixepoch()),
             updated_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE encargo_events (
             id          INTEGER PRIMARY KEY,
             encargo_id  INTEGER NOT NULL,
             project     TEXT NOT NULL,
             stage       TEXT NOT NULL
                         CHECK(stage IN ('intencion','encargo','admision','ejecucion','relevo','evidencias','entrega')),
             status      TEXT NOT NULL,
             detail      TEXT NOT NULL DEFAULT '',
             actor       TEXT NOT NULL DEFAULT 'runtime',
             created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE budget_ledger (
             id              INTEGER PRIMARY KEY,
             project         TEXT NOT NULL,
             encargo_id      INTEGER,
             run_id          INTEGER,
             provider        TEXT NOT NULL DEFAULT '',
             tokens_in       INTEGER NOT NULL DEFAULT 0,
             tokens_cached   INTEGER NOT NULL DEFAULT 0,
             tokens_out      INTEGER NOT NULL DEFAULT 0,
             cost_cents      INTEGER NOT NULL DEFAULT 0,
             estimated_cents INTEGER NOT NULL DEFAULT 0,
             created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE jev_outcomes (
             id                INTEGER PRIMARY KEY,
             encargo_id        INTEGER,
             run_id            INTEGER,
             decision_id       TEXT,
             provider          TEXT NOT NULL DEFAULT '',
             model             TEXT NOT NULL DEFAULT '',
             role_v2           TEXT NOT NULL DEFAULT '',
             recipe            TEXT NOT NULL DEFAULT 'directa',
             outcome           TEXT NOT NULL,
             tokens_in         INTEGER NOT NULL DEFAULT 0,
             tokens_cached     INTEGER NOT NULL DEFAULT 0,
             tokens_out        INTEGER NOT NULL DEFAULT 0,
             cost_cents        INTEGER NOT NULL DEFAULT 0,
             duration_ms       INTEGER NOT NULL DEFAULT 0,
             relevos           INTEGER NOT NULL DEFAULT 0,
             intervenciones    INTEGER NOT NULL DEFAULT 0,
             tests_delta       INTEGER NOT NULL DEFAULT 0,
             hallazgos         INTEGER NOT NULL DEFAULT 0,
             defecto_posterior INTEGER NOT NULL DEFAULT 0,
             fuente_aceptacion TEXT NOT NULL DEFAULT 'tecnica'
                               CHECK(fuente_aceptacion IN ('tecnica','gate','usuario')),
             created_at        INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE jev_signals (
             id          INTEGER PRIMARY KEY,
             project     TEXT NOT NULL,
             run_id      INTEGER,
             kind        TEXT NOT NULL,
             firma       TEXT NOT NULL,
             valor       REAL NOT NULL DEFAULT 0,
             created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE brain_vectors (
             entry_id    INTEGER PRIMARY KEY,
             model       TEXT NOT NULL,
             dims        INTEGER NOT NULL,
             vector_json TEXT NOT NULL,
             updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
CREATE TABLE remote_hosts (
           host_id     TEXT PRIMARY KEY,
           name        TEXT NOT NULL,
           fingerprint TEXT NOT NULL,
           addrs_json  TEXT NOT NULL,
           paired_at   INTEGER NOT NULL
         );
CREATE TABLE brain_canvas (
           project TEXT PRIMARY KEY,
           layout TEXT NOT NULL,
           updated INTEGER NOT NULL DEFAULT(unixepoch())
         );
CREATE TABLE IF NOT EXISTS sqlite_sequence(name,seq);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('brain_entries',1);
CREATE TRIGGER tasks_plan_project_insert BEFORE INSERT ON tasks
         WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS
           (SELECT 1 FROM task_plans WHERE id=NEW.plan_id AND project=NEW.project)
         BEGIN SELECT RAISE(ABORT, 'plan fuera del proyecto'); END;
CREATE TRIGGER tasks_plan_project_update BEFORE UPDATE OF plan_id,project ON tasks
         WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS
           (SELECT 1 FROM task_plans WHERE id=NEW.plan_id AND project=NEW.project)
         BEGIN SELECT RAISE(ABORT, 'plan fuera del proyecto'); END;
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
CREATE INDEX sessions_project ON sessions(project, closed);
CREATE INDEX task_plans_project ON task_plans(project);
CREATE INDEX tasks_project ON tasks(project);
CREATE INDEX task_sessions_task ON task_sessions(task_id);
CREATE INDEX tasks_plan ON tasks(plan_id);
CREATE UNIQUE INDEX task_runs_active ON task_runs(scope) WHERE ended_ms IS NULL AND outcome NOT IN ('queued', 'paused');
CREATE INDEX task_runs_task ON task_runs(task_id,id);
CREATE INDEX task_runs_session ON task_runs(session_id,ended_ms);
CREATE UNIQUE INDEX task_runs_turn ON task_runs(scope,turn) WHERE turn IS NOT NULL;
CREATE UNIQUE INDEX work_checkout_active
             ON work_sessions(project, COALESCE(checkout, project)) WHERE state != 'finished';
CREATE INDEX brain_scope ON brain_entries(project,task,updated);
CREATE INDEX brain_recall_entry ON brain_recall(entry);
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
CREATE UNIQUE INDEX sandbox_owned_scope
           ON sandbox_ownership(host_id, project, workspace_id) WHERE retired = 0;
CREATE UNIQUE INDEX sandbox_owned_session
           ON sandbox_ownership(session_id) WHERE retired = 0 AND session_id IS NOT NULL;
CREATE INDEX qa_mutation_approvals_session
           ON qa_mutation_approvals(session_id, consumed_at);
CREATE INDEX context_compactions_scope
           ON context_compactions(project, scope, version DESC);
CREATE INDEX handoff_tx_project ON handoff_transactions(project, state, updated_at DESC);
CREATE INDEX cross_reviews_project_sha ON cross_reviews(project, head_sha);
CREATE INDEX remote_events_project_id
           ON remote_events(project, id);
CREATE INDEX idx_coolify_deployments_link_status
           ON coolify_deployments(link_id, status);
CREATE INDEX idx_coolify_env_refs_link
           ON coolify_env_refs(link_id);
CREATE INDEX idx_coolify_events_dep
           ON coolify_deployment_events(deployment_id);
CREATE INDEX checkout_writer_leases_host
             ON checkout_writer_leases(host_id, uncertain);
CREATE INDEX engineering_revisions_contract_status
           ON engineering_revisions(contract_id, status, revision_no DESC);
CREATE INDEX engineering_requirements_revision
           ON engineering_requirements(revision_id, req_key);
CREATE INDEX engineering_events_project
           ON engineering_events(project, id DESC);
CREATE UNIQUE INDEX engineering_task_links_uniq
           ON engineering_task_links(requirement_id, COALESCE(criterion_id, 0), task_id);
CREATE INDEX engineering_task_links_task
           ON engineering_task_links(project, task_id);
CREATE INDEX engineering_envelopes_project
           ON engineering_envelopes(project, id DESC);
CREATE INDEX engineering_evidences_lookup
           ON engineering_evidences(project, revision_id, criterion_id, id DESC);
CREATE INDEX engineering_acceptances_project
           ON engineering_acceptances(project, id DESC);
CREATE UNIQUE INDEX projects_identity ON projects(project_id);
CREATE INDEX idx_jev_decisions_project_time
             ON jev_decisions(project, created_at DESC);
CREATE INDEX idx_jev_decisions_encargo
             ON jev_decisions(encargo_id);
CREATE INDEX idx_jev_decisions_run
             ON jev_decisions(run_id);
CREATE INDEX idx_context_manifests_project_time
             ON context_manifests(project, created_at DESC);
CREATE INDEX idx_context_manifests_encargo
             ON context_manifests(encargo_id);
CREATE INDEX idx_context_manifests_run
             ON context_manifests(run_id);
CREATE INDEX idx_jev_pins_scope
             ON jev_pins(scope_kind, scope_key, active);
CREATE INDEX idx_tasks_project_status ON tasks(project, status);
CREATE INDEX idx_task_runs_session_open ON task_runs(session_id, ended_ms);
CREATE INDEX idx_work_sessions_project_state ON work_sessions(project, state);
CREATE INDEX idx_encargo_events_encargo
             ON encargo_events(encargo_id, id DESC);
CREATE INDEX idx_encargo_events_project_time
             ON encargo_events(project, created_at DESC);
CREATE INDEX idx_budget_ledger_project_time
             ON budget_ledger(project, created_at DESC);
CREATE INDEX idx_budget_ledger_encargo
             ON budget_ledger(encargo_id);
CREATE INDEX idx_jev_outcomes_encargo
             ON jev_outcomes(encargo_id, id DESC);
CREATE INDEX idx_jev_outcomes_decision
             ON jev_outcomes(decision_id);
CREATE INDEX idx_jev_signals_project_time
             ON jev_signals(project, created_at DESC);
CREATE INDEX idx_engineering_envelopes_admission ON engineering_envelopes(project, admission_status);
CREATE UNIQUE INDEX automation_actions_idempotency
           ON automation_actions(root_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX remote_command_client_key
           ON remote_command_queue(device_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX idx_design_shots_sha256
           ON design_shots(sha256);
CREATE INDEX idx_design_references_sha256
           ON design_references(sha256);
CREATE INDEX idx_studio_artifacts_origin
           ON studio_artifacts(project, work_id, session_id);
PRAGMA writable_schema=OFF;
COMMIT;
PRAGMA user_version=8;
