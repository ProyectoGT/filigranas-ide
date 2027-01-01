mod app_icon;
mod data_backup;
mod acp;
mod acp_projection;
mod admission;
mod providers;
mod antigravity;
mod approval;
mod attachments;
#[cfg(all(debug_assertions, feature = "p0-acceptance"))]
mod p0_acceptance;
#[cfg(all(debug_assertions, feature = "cert-tool"))]
mod cert_tool;
mod autoapprove;
mod automation;
mod brain;
mod capabilities;
mod brain_graph;
mod brain_links;
mod brain_canvas;
mod browser;
mod chat;
mod claude;
mod close_guard;
mod cli;
mod cloudflare;
mod codex;
mod composer;
mod containers;
mod context_economy;
mod cross_review;
mod db;
mod diag;
mod delegate;
mod routing;
mod delivery;
pub(crate) use delivery::{delivery_auto, github, github_issue_mutations, github_issues, github_login, github_pr, health, larry, post_merge, pr};
mod coolify;
mod coolify_api;
mod engineering;
mod engineering_evidence;
mod engineering_flow;
mod files;
mod git;
mod handoff;
mod handoff_tx;
mod contexto;
mod huella;
mod registro;
mod registro_proyecto;
mod home;
mod inbox;
mod integrations;
mod isolate;
mod jev;
mod p5_process;
mod paths;
mod conexion_agentes;
mod project_identity;
mod proyectos;
mod pty;
mod qa_policy;
mod quota_policy;
mod remote_app;
mod remote_client;
mod remote_host;
mod remote_pairing;
#[cfg(test)]
mod remote_tests;
mod remote_tls;
mod runtime_daemon;
mod provider_input;
mod rpc;
mod runs;
mod sandbox;
#[cfg(test)]
mod runtime_projection;
mod services;
mod studio;
pub(crate) use studio::{artifacts as studio_artifacts, design};
mod system_curl;
mod skills;
mod instructions;
mod sysmon;
mod tasks;
mod tools;
mod tracker;
mod watch;
mod git_ops;
mod window;
mod workspace;
mod work;
mod writer_lease;
#[cfg(test)]
mod writer_admission_probe;
#[cfg(test)]
mod migracion_v8_tests;
mod updates;

use std::sync::Mutex;

use tauri::Manager;

/// Estado compartido del núcleo. La interfaz nunca toca disco ni procesos:
/// todo pasa por los comandos de este crate.
pub(crate) struct AppState {
    pub db: Mutex<rusqlite::Connection>,
    /// H1 / ADR-T06: pool de conexiones SQLite solo lectura sobre WAL para lecturas concurrentes.
    pub db_read: db::DbReadPool,
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    /// Observa el proyecto abierto (recursivo) para refrescar Git y archivos.
    pub project_watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub ptys: pty::Ptys,
    pub services: services::ServiceProcesses,
    pub github_login: github_login::GithubLogin,
    pub codex: codex::Codex,
    pub claude: claude::Claude,
    pub acp: acp::Acp,
    pub tracker: tracker::Tracker,
    pub publication: Mutex<()>,
    pub approvals: approval::Approvals,
    /// Nivel de permisos elegido para cada sesión (pedir, automático o total).
    pub permissions: autoapprove::Modes,
    pub sysmon: sysmon::Monitor,
    pub jev_gate: Mutex<()>,
    pub flow_dispatch: Mutex<()>,
    pub chat_gate: Mutex<()>,
    /// Sincroniza Detener (`write`) con el envío efectivo de turnos al proveedor (`read`).
    pub dispatch_gate: automation::DispatchGate,
    // Este clon dura hasta después de cerrar SQLite y los demás recursos.
    _profile_lock: Option<ProfileLock>,
}

/// H1 / HALL-039: base de error estructurado con código estable para comandos IPC.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub(crate) struct AppError {
    pub code: &'static str,
    pub message: String,
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl From<AppError> for String {
    fn from(e: AppError) -> Self {
        e.to_string()
    }
}

/// Los comandos devuelven errores como texto legible para la interfaz.
pub(crate) type CmdResult<T> = Result<T, String>;

pub(crate) fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Run local I/O and SQLite reads without occupying the webview event loop.
pub(crate) async fn background_read<T: Send + 'static>(
    app: tauri::AppHandle,
    read: impl FnOnce(&AppState) -> CmdResult<T> + Send + 'static,
) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(move || read(&app.state::<AppState>())).await.map_err(err)?
}

/// H1 / ADR-T06: ejecuta lecturas SQLite puras en segundo plano usando el pool WAL `db_read`,
/// sin bloquear el hilo principal ni competir con el escritor único `state.db`.
pub(crate) async fn background_db_read<T: Send + 'static>(
    app: tauri::AppHandle,
    read: impl FnOnce(&rusqlite::Connection) -> CmdResult<T> + Send + 'static,
) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().db_read.read_cmd(read)
    })
    .await
    .map_err(err)?
}

fn main_webview_only<R: tauri::Runtime>(
    handler: fn(tauri::ipc::Invoke<R>) -> bool,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool {
    move |request| {
        if request.message.webview().label() != "main" {
            request.resolver.reject("vista sin acceso a los comandos del IDE");
            return true;
        }
        if updates::INSTALLING.load(std::sync::atomic::Ordering::SeqCst) {
            request.resolver.reject("instalando actualización");
            return true;
        }
        if !profile_command_allowed(
            request.message.webview().try_state::<AppState>().is_some(),
            request.message.command(),
        ) {
            request.resolver.reject("El perfil aún no está abierto.");
            return true;
        }
        handler(request)
    }
}

fn profile_command_allowed(open: bool, command: &str) -> bool {
    open || matches!(command,
        "profile_ready" | "data_backups_list" | "data_backup_export" | "data_backup_delete"
        | "data_backup_is_last_recoverable"
        | "data_restore_schedule" | "data_restore_cancel" | "data_restore_status")
}

fn lock_profile(dir: &std::path::Path) -> std::io::Result<std::fs::File> {
    use std::fs::{OpenOptions, TryLockError};
    use std::io::{Error, ErrorKind};

    let lock = OpenOptions::new().create(true).truncate(false).write(true)
        .open(dir.join("filigranas.lock"))?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(TryLockError::WouldBlock) => Err(Error::new(ErrorKind::WouldBlock, "Filigranas ya está abierto con este perfil")),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

#[derive(Clone)]
struct ProfileLock {
    _file: std::sync::Arc<std::fs::File>,
}

struct ProfileStartup(tokio::sync::watch::Sender<Option<CmdResult<()>>>);

#[tauri::command]
async fn profile_ready(app: tauri::AppHandle) -> CmdResult<()> {
    let mut startup = app.state::<ProfileStartup>().0.subscribe();
    let result = startup.wait_for(Option::is_some).await.map_err(err)?;
    result.as_ref().expect("resultado de apertura").clone()
}

fn report_startup(app: &tauri::AppHandle, result: CmdResult<()>) {
    if let Err(cause) = &result {
        diag::warn("datos.startup", "no se pudo abrir el perfil", serde_json::json!({ "error": cause }));
        runtime_daemon::show(app);
    }
    app.state::<ProfileStartup>().0.send_replace(Some(result));
}

fn finish_startup(app: &tauri::AppHandle, data_dir: &std::path::Path, conn: rusqlite::Connection) -> CmdResult<()> {
    let db_path = data_dir.join("filigranas.db");
    studio::extract_legacy_blobs(&conn, data_dir)?;
    if let Err(error) = integrations::legacy_credentials::protect(&conn, &db_path) { eprintln!("credenciales heredadas: {error}"); }
    if let Err(error) = browser::qa_runtime::recover(&conn) { eprintln!("recuperación Browser QA: {error}"); }
    let db_read = db::DbReadPool::new(db_path, 4);
    db::host_id(&conn).map_err(err)?;
    runs::recovery(&conn).map_err(err)?;
    let issues_programadas = registro_proyecto::recuperar(&conn).map_err(err)?;
    if let Err(e) = capabilities::snapshot_pending(&conn) { eprintln!("evidencia de capacidades: {e}"); }
    let root = db::get_setting(&conn, "root").map_err(err)?;
    let permissions = autoapprove::Modes::load(&conn);
    app.manage(AppState {
        db: Mutex::new(conn),
        db_read,
        watcher: Mutex::new(None),
        project_watcher: Mutex::new(None),
        ptys: Default::default(),
        services: Default::default(),
        github_login: Default::default(),
        codex: Default::default(),
        claude: Default::default(),
        acp: Default::default(),
        tracker: Default::default(),
        publication: Default::default(),
        approvals: Default::default(),
        permissions,
        sysmon: Default::default(),
        jev_gate: Default::default(),
        flow_dispatch: Default::default(),
        chat_gate: Default::default(),
        dispatch_gate: Default::default(),
        _profile_lock: Some(app.state::<ProfileLock>().inner().clone()),
    });
    runs::wake_queue(app);
    for id in issues_programadas { registro_proyecto::esperar_y_enviar(app, id); }
    runtime_daemon::setup(app);
    remote_app::resume(app);
    #[cfg(all(debug_assertions, feature = "cert-tool"))]
    cert_tool::start(app);
    tools::start_auto(app.clone());
    acp::start_reaper(app.clone());
    if let Some(root) = root {
        if let Err(e) = watch::start(app, std::path::Path::new(&root)) {
            eprintln!("no se pudo observar {root}: {e}");
        }
    }
    if let Some(main) = app.get_webview_window("main") {
        window::apply_effects(&main);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    #[cfg(all(debug_assertions, feature = "cert-tool"))]
    if cert_tool::before_run(&context) { return; }
    if runtime_daemon::started_hidden() {
        for window in &mut context.config_mut().app.windows { window.visible = false; }
    }
    let builder = tauri::Builder::default();
    // macOS: ⌘Q pasa por la protección de archivos sin guardar (F09).
    #[cfg(target_os = "macos")]
    let builder = builder.menu(close_guard::app_menu);
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(updates::UpdateOperation::default())
        .manage(browser::Browsers::default())
        .manage(remote_app::RemoteRuntime::default())
        .manage(remote_client::RemoteLinks::default())
        .manage(runtime_daemon::Control::default())
        .manage(ProfileStartup(tokio::sync::watch::Sender::new(None)))
        .on_menu_event(close_guard::on_menu)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && (runtime_daemon::keep_running(window) || close_guard::request(window.app_handle())) {
                    api.prevent_close();
                }
            }
        })
        .setup(|app| {
            app.manage(browser::QaRuntimes::default());
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let profile_lock = match lock_profile(&data_dir) {
                Ok(lock) => lock,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    if !runtime_daemon::signal_running(&data_dir) { eprintln!("{error}"); }
                    app.handle().exit(0);
                    return Ok(());
                }
                Err(error) => return Err(error.into()),
            };
            let profile_lock = ProfileLock { _file: std::sync::Arc::new(profile_lock) };
            app.manage(profile_lock.clone());
            let app_handle = app.handle().clone();
            let restoring = data_backup::should_restore(&data_dir);
            if matches!(restoring, Ok(true)) {
                tauri::async_runtime::spawn(async move {
                    let result = tauri::async_runtime::spawn_blocking(move || {
                        let conn = data_backup::open_profile(&data_dir)?;
                        Ok::<_, String>((data_dir, conn, profile_lock))
                    }).await.map_err(err).and_then(|result| result);
                    let handle = app_handle.clone();
                    if let Err(e) = app_handle.run_on_main_thread(move || {
                        let result = result.and_then(|(dir, conn, _lock)| finish_startup(&handle, &dir, conn));
                        report_startup(&handle, result);
                    }) {
                        report_startup(&app_handle, Err(err(e)));
                    }
                });
            } else {
                let result = restoring.and_then(|_| data_backup::open_profile(&data_dir))
                    .and_then(|conn| finish_startup(&app_handle, &data_dir, conn));
                report_startup(&app_handle, result);
            }
            Ok(())
        })
        .invoke_handler(main_webview_only(tauri::generate_handler![
            app_icon::set_app_icon,
            providers::provider_health,
            providers::provider_probe,
            composer::composer_settings,
            composer::composer_configure,
            composer::composer_usage,
            composer::composer_suggest,
            composer::composer_improve,
            composer::composer_cancel,
            updates::update_status,
            updates::update_check,
            updates::update_download,
            updates::update_blockers,
            updates::update_install,
            brain::brain_search,
            brain::brain_entry,
            brain::brain_entries_by_ids,
            brain_graph::brain_graph,
            brain::brain_preview,
            brain::brain_save,
            brain::brain_forget,
            brain::brain_propose,
            brain::brain_inferences,
            brain::brain_correct_inference,
            brain::brain_decide_inference,
            brain_links::brain_links,
            brain_links::brain_memory_links,
            brain_links::brain_link_save,
            brain_canvas::brain_canvas_get,
            brain_canvas::brain_canvas_save,
            brain_links::brain_link_remove,
            instructions::instructions_list,
            instructions::instructions_read,
            skills::skills_list,
            skills::skills_rule_status,
            skills::skills_assignments,
            skills::skills_set_assignment,
            skills::skills_set_session_role,
            capabilities::extensions_list,
            capabilities::extensions_install,
            capabilities::extensions_import,
            capabilities::extensions_approve,
            capabilities::extensions_enable,
            capabilities::extensions_update,
            capabilities::extensions_rollback,
            capabilities::extensions_uninstall,
            capabilities::extensions_log,
            capabilities::extensions_policies,
            capabilities::extensions_set_policy,
            capabilities::capabilities_session,
            capabilities::capabilities_request,
            capabilities::capabilities_set_kind,
            capabilities::capabilities_runs,
            capabilities::capabilities_verify,
            capabilities::capabilities_settings,
            health::health_list,
            health::health_file,
            health::health_import,
            health::health_run,
            health::health_resolve,
            health::health_ci,
            design::design_list,
            design::design_save,
            design::design_shots,
            design::design_components,
            design::design_references,
            design::design_reference_add,
            design::design_reference_remove,
            design::design_image,
            design::design_import,
            design::design_preview,
            design::design_capture,
            design::design_generate,
            design::design_review,
            design::design_send,
            studio_artifacts::studio_artifact_publish,
            studio_artifacts::studio_artifact_list,
            studio_artifacts::studio_artifact_preview,
            studio_artifacts::studio_artifact_review,
            studio_artifacts::studio_artifact_comment_add,
            studio_artifacts::studio_artifact_comment_list,
            studio_artifacts::studio_artifact_send_feedback,
            git_ops::git_fetch,
            git_ops::git_pull,
            git_ops::git_push,
            git_ops::git_review_push,
            git_ops::git_review_push_branch,
            git_ops::git_push_branch,
            git_ops::git_stage,
            git_ops::git_unstage,
            git_ops::git_commit_staged,
            approval::cancel_review,
            git_ops::git_stash,
            git_ops::git_stash_pop,
            git_ops::git_stash_list,
            git_ops::git_undo_commit,
            git_ops::git_commit_detail,
            workspace::get_workspace,
            project_identity::workspace_context_identity,
            home::home_summary,
            home::recent_sessions,
            home::home_activity,
            workspace::default_root,
            workspace::set_root,
            workspace::workspace_adopt,
            proyectos::project_clone,
            proyectos::project_clone_cancel,
            proyectos::project_open_folder,
            proyectos::project_remotes,
            proyectos::projects_in,
            proyectos::browse_folders,
            proyectos::github_repos,
            conexion_agentes::agent_connect,
            conexion_agentes::agent_connect_status,
            conexion_agentes::agent_connect_cancel,
            workspace::create_group,
            workspace::rename_group,
            workspace::delete_group,
            workspace::move_project,
            workspace::set_archived,
            workspace::create_project,
            workspace::reveal_project,
            workspace::open_worktree,
            browser::browser_open,
            browser::browser_place,
            browser::browser_action,
            browser::browser_status,
            browser::browser_external,
            browser::browser_history,
            browser::browser_bookmarks,
            browser::browser_bookmark,
            browser::browser_bookmark_remove,
            browser::browser_history_clear,
            browser::browser_qa_execute,
            browser::qa_runtime::browser_qa_start,
            browser::qa_runtime::browser_qa_command,
            browser::qa_runtime::browser_qa_stop,
            browser::qa_runtime::browser_qa_finish,
            browser::qa_runtime::browser_qa_capabilities,
            browser::qa_reference::qa_reference_compare,
            browser::qa_reference::qa_reference_set,
            qa_policy::qa_session_open,
            qa_policy::qa_mutation_grant,
            qa_policy::qa_grant_revoke,
            qa_policy::qa_public_origin_grant,
            qa_policy::qa_session_control,
            qa_policy::qa_authorize_action,
            files::list_dir,
            files::read_text,
            files::write_text,
            files::scoped_read_text,
            files::scoped_write_text,
            git::git_status,
            git::git_head,
            git::git_diff_texts,
            git::git_diff_ref,
            git::git_log,
            git::git_branch_log,
            git::git_branches,
            git::git_branch_inventory,
            git::git_compare_branch,
            git::git_switch,
            watch::watch_project,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            pty::pty_pid,
            pty::pty_busy,
            pty::pty_scopes,
            sandbox::sandbox_diagnostics,
            sandbox::sandbox_exec,
            sandbox::sandbox_stop,
            sandbox::sandbox_remove,
            sandbox::sandbox_reconcile,
            sandbox::sandbox_bind,
            sandbox::sandbox_export_diff,
            sandbox::sandbox_create,
            sandbox::sandbox_list,
            codex::coordinator_open,
            codex::coordinator_send,
            codex::coordinator_steer,
            attachments::adapter_capabilities,
            codex::coordinator_interrupt,
            codex::coordinator_respond,
            codex::coordinator_pending_approvals,
            codex::codex_rate_limits,
            codex::codex_pin_model,
            quota_policy::quota_classify_error,
            quota_policy::quota_policy_get,
            quota_policy::quota_policy_set,
            quota_policy::quota_wait_schedule,
            quota_policy::quota_waits_due,
            quota_policy::quota_waits_list,
            quota_policy::quota_wait_pause,
            quota_policy::quota_wait_complete,
            work::work_current,
            work::work_list_active,
            work::work_open_session,
            work::work_create_isolated,
            work::work_start,
            work::work_assign,
            work::work_prepare,
            work::work_resume,
            tasks::tasks_list,
            tasks::task_plans_list,
            tasks::task_plan_detail,
            tasks::task_plan_create,
            tasks::task_flow,
            runs::flow_enqueue,
            runs::flow_cancel_run,
            runs::flow_queue_list,
            runs::flow_queue_edit,
            runs::flow_queue_reorder,
            runs::flow_queue_pause,
            tasks::task_save,
            tasks::task_link,
            tasks::task_runs,
            tasks::task_parallel_limit,
            inbox::inbox_list,
            inbox::inbox_save,
            inbox::inbox_delete,
            inbox::inbox_promote_to_task,
            registro_proyecto::registro_listar, registro_proyecto::registro_guardar, registro_proyecto::registro_empezar, registro_proyecto::registro_issue_cerrar,
            registro_proyecto::registro_ajustes,
            registro_proyecto::registro_ajustes_guardar,
            registro_proyecto::registro_issue_revisar,
            registro_proyecto::registro_issue_crear,
            registro_proyecto::registro_issue_cancelar,
            registro_proyecto::registro_issue_enlazar,
            registro_proyecto::registro_issue_desenlazar,
            registro_proyecto::registro_issue_traer,
            registro_proyecto::registro_issues_refrescar,
            automation::automation_status,
            automation::automation_kill_switch,
            automation::work_halt,
            automation::automation_set_global_paused,
            automation::automation_revoke,
            automation::automation_cancel_incident,
            automation::automation_reserve,
            automation::automation_reconcile,
            integrations::operations::integrations_status,
            integrations::operations::integrations_set_jev,
            integrations::operations::integrations_actions,
            integrations::operations::integrations_journey,
            integrations::operations::integrations_review,
            integrations::operations::integrations_approve,
            integrations::operations::integrations_resume,
            integrations::operations::integrations_cancel,
            context_economy::context_compact,
            context_economy::context_compactions_list,
            handoff_tx::handoff_tx_request,
            handoff_tx::handoff_tx_advance,
            cross_review::cross_review_create,
            cross_review::cross_review_comment_add,
            cross_review::cross_review_invalidate_head,
            cross_review::cross_review_list,
            remote_app::remote_invite_create,
            remote_app::remote_device_revoke,
            remote_app::remote_server_start,
            remote_app::remote_server_stop,
            remote_app::remote_server_status,
            remote_client::remote_host_pair,
            remote_client::remote_host_connect,
            remote_client::remote_host_disconnect,
            remote_client::remote_host_forget,
            remote_client::remote_hosts_list,
            remote_client::remote_host_call,
            remote_client::remote_file_download,
            remote_client::remote_file_upload,
            runtime_daemon::runtime_status,
            runtime_daemon::runtime_background,
            runtime_daemon::runtime_stop,
            remote_pairing::remote_terminal_policy,
            remote_pairing::remote_devices_list,
            remote_pairing::remote_project_grant,
            remote_pairing::remote_project_revoke,
            integrations::legacy_credentials::legacy_credentials_status,
            coolify::coolify_instance_save,
            coolify::coolify_instances_list,
            coolify::coolify_instance_remove,
            coolify::coolify_instance_test,
            coolify::coolify_services_discover,
            coolify::coolify_link_save,
            coolify::coolify_links_list,
            coolify::coolify_link_remove,
            coolify::coolify_env_upsert,
            coolify::coolify_env_list,
            coolify::coolify_env_delete,
            coolify::coolify_env_sync,
            coolify::coolify_approval_grant,
            coolify::coolify_deploy_plan,
            coolify::coolify_deploy_plan_coordinated,
            coolify::coolify_rollback_plan,
            coolify::coolify_deploy_execute,
            coolify::coolify_deploy_verify,
            coolify::coolify_deploy_reconcile,
            coolify::coolify_deploy_cancel,
            coolify::coolify_deployments_list,
            coolify::coolify_logs_fetch,
            coolify::coolify_rollbacks_list,
            coolify::coolify_failure_diagnose,
            coolify::coolify_health_status,
            coolify::coolify_revoke_all,
            cloudflare::cloudflare_zone_save,
            cloudflare::cloudflare_connection_import,
            cloudflare::cloudflare_domain_link,
            cloudflare::cloudflare_zone_records,
            cloudflare::cloudflare_domain_verify,
            cloudflare::cloudflare_zones_discover,
            cloudflare::cloudflare_zone_verify_tls,
            cloudflare::cloudflare_dns_plan_create,
            cloudflare::cloudflare_dns_plan_transition,
            cloudflare::cloudflare_dns_plan_rollback,
            cloudflare::cloudflare_dns_plan_apply,
            cloudflare::cloudflare_dns_plan_reconcile,
            chat::chat_pm,
            chat::chat_set_kind,
            chat::chat_history,
            chat::chat_switch,
            claude::session_catalog,
            claude::session_list,
            claude::session_create,
            claude::session_create_subsession,
            claude::session_history,
            acp::session_acp_partial_projection,
            claude::session_history_delete,
            claude::session_result,
            claude::session_send,
            claude::session_interrupt,
            claude::session_respond,
            claude::session_pending_permissions,
            autoapprove::session_permission_mode,
            autoapprove::session_get_permission_mode,
            autoapprove::session_restore_permission_mode,
            claude::session_close,
            claude::session_rename,
            claude::session_set_option,
            claude::claude_chat_options,
            isolate::session_changes,
            isolate::session_git_status,
            isolate::session_diff_texts,
            isolate::session_integrate,
            isolate::session_integrate_merging,
            isolate::session_cleanup,
            isolate::session_orphans,
            isolate::session_reopen,
            handoff::session_pause,
            handoff::session_resume,
            handoff::session_handoff,
            larry::larry_propose,
            larry::larry_propose_selected,
            larry::larry_commit,
            larry::larry_groups,
            pr::pr_draft,
            pr::pr_publish,
            pr::pr_review_publish,
            pr::pr_merge,
            pr::pr_review_merge,
            pr::open_pr_url,
            pr::open_external,
            pr::pr_status,
            github_pr::pr_list_repo,
            github_pr::pr_detail,
            github_pr::pr_review_create_for_branch,
            github_pr::pr_create_for_branch,
            github_pr::pr_update,
            github_pr::pr_set_draft,
            github_pr::pr_comment,
            github_pr::pr_reply_thread,
            github_pr::pr_request_reviewers,
            github_pr::pr_set_state,
            github_pr::pr_rerun_checks,
            github_pr::pr_check_log,
            github_pr::pr_review_merge_number,
            github_pr::pr_merge_number,
            github_issues::issues_list_repo,
            github_issues::issues_detail,
            github_issue_mutations::issues_review_create,
            github_issue_mutations::issues_create,
            github_issue_mutations::issues_review_update,
            github_issue_mutations::issues_update,
            delivery_auto::delivery_auto_status,
            delivery_auto::delivery_policy_save,
            delivery_auto::delivery_request_autofix,
            delivery_auto::delivery_cancel_autofix,
            post_merge::delivery_cleanup_preview,
            post_merge::delivery_cleanup_execute,
            delivery::coauthor::delivery_record_provenance,
            delivery::coauthor::delivery_coauthor_identities,
            delivery::coauthor::delivery_save_coauthor_identity,
            delivery::coauthor::delivery_reset_coauthor_identities,
            delivery::coauthor::delivery_preview_coauthors,
            delivery::coauthor::delivery_verify_commit_policy,
            delivery::coauthor::delivery_reconcile_trailers,
            delivery::coauthor::delivery_coauthor_hook_install,
            tools::provider_usage_open,
            tools::tools_status,
            tools::tools_update,
            tools::tools_auto_update,
            github_login::github_login_start,
            github_login::github_login_status,
            github_login::github_login_cancel,
            github_login::github_login_open,
            github_login::github_account,
            github_login::github_logout,
            github_login::github_profile_open,
            jev::jev_status,
            jev::jev_credential_set,
            jev::jev_credential_delete,
            jev::jev_test_connection,
            jev::jev_statusbar,
            jev::jev_usage,
            jev::jev_euro_rate,
            jev::jev_configure,
            jev::diario::jev_decisions_list,
            jev::mando::jev_orquestacion_estado,
            jev::mando::jev_orquestacion_fijar,
            jev::mando::jev_fijaciones_listar,
            jev::mando::jev_fijacion_crear,
            jev::mando::jev_fijacion_levantar,
            jev::mando::jev_aprendizaje_exportar,
            jev::mando::jev_aprendizaje_olvidar,
            jev::mando::jev_aprendizaje_congelar,
            jev::mando::jev_plan_previsualizar,
            admission::h3_admit_encargo,
            admission::h3_encargo_events,
            admission::h3_budget_status,
            admission::h3_plan_quota_relay,
            admission::h3_runtime_supervision_snapshot,
            admission::h3_encargos_list,
            contexto::context_manifests_list,
            services::services_list,
            services::service_save,
            services::service_action,
            profile_ready,
            data_backup::data_backups_list,
            data_backup::data_backup_create,
            data_backup::data_backup_export,
            data_backup::data_backup_delete,
            data_backup::data_backup_is_last_recoverable,
            data_backup::data_restore_schedule,
            data_backup::data_restore_cancel,
            data_backup::data_restore_status,
            services::services_detect,
            containers::containers_list,
            containers::container_link,
            containers::container_unlink,
            containers::container_action,
            containers::container_logs,
            containers::container_exec,
            sysmon::system_metrics,
            close_guard::editor_unsaved,
            close_guard::close_confirmed,
            writer_lease::writer_lease_list,
            writer_lease::writer_lease_reconcile,
            engineering::engineering_snapshot,
            engineering::engineering_set_mode,
            engineering::engineering_classify_risk,
            engineering::engineering_set_risk_profile,
            engineering::engineering_create_revision,
            engineering::engineering_upsert_requirement,
            engineering::engineering_upsert_criterion,
            engineering::engineering_approve_revision,
            engineering::engineering_save_decision,
            engineering::engineering_resolve_decision,
            engineering::engineering_import_markdown,
            engineering::engineering_export_markdown,
            engineering::engineering_promote_inbox,
            engineering::engineering_scan_brownfield,
            engineering_flow::engineering_link_task,
            engineering_flow::engineering_create_envelope,
            engineering_flow::engineering_update_envelope_status,
            engineering_flow::engineering_get_autonomy_policy,
            engineering_flow::engineering_save_autonomy_policy,
            engineering_flow::engineering_evaluate_autonomy,
            engineering_flow::engineering_analyze_impact,
            engineering_flow::engineering_detect_drift,
            engineering_flow::engineering_context_pack,
            engineering_evidence::engineering_upsert_test_case,
            engineering_evidence::engineering_record_evidence,
            engineering_evidence::engineering_approve_evidence_equivalence,
            engineering_evidence::engineering_evaluate_gate,
            engineering_evidence::engineering_accept_candidate,
            engineering_evidence::engineering_delivery_readiness,
        ]))
        .build(context)
        .expect("error al iniciar Filigranas")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = &event { runtime_daemon::show(app); }
            if let tauri::RunEvent::ExitRequested { api, .. } = &event {
                if close_guard::request(app) {
                    api.prevent_exit();
                }
            }
            if matches!(event, tauri::RunEvent::Exit) {
                browser::qa_runtime::shutdown(app);
                diag::info("lifecycle", "iniciando cierre ordenado de recursos", serde_json::json!({}));
                if let Some(state) = app.try_state::<AppState>() {
                    if let Ok(mut w) = state.watcher.lock() {
                        *w = None;
                    }
                    if let Ok(mut w) = state.project_watcher.lock() {
                        *w = None;
                    }
                    state.github_login.shutdown();
                    proyectos::shutdown();
                    conexion_agentes::shutdown();
                    state.services.shutdown();
                    state.acp.shutdown();
                    state.ptys.shutdown();
                    state.claude.shutdown();
                    state.codex.shutdown();
                }
                if let Some(remote) = app.try_state::<remote_app::RemoteRuntime>() {
                    remote.shutdown();
                }
                if let Some(links) = app.try_state::<remote_client::RemoteLinks>() {
                    links.shutdown();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipc_before_profile_open_is_limited_to_recovery() {
        for command in ["profile_ready", "data_backups_list", "data_backup_export", "data_backup_delete", "data_backup_is_last_recoverable",
            "data_restore_status", "data_restore_schedule", "data_restore_cancel"] {
            assert!(profile_command_allowed(false, command));
        }
        for command in ["get_workspace", "data_backup_create", "runs_list", "data_restore_unknown"] {
            assert!(!profile_command_allowed(false, command));
            assert!(profile_command_allowed(true, command));
        }
        let app = tauri::test::mock_builder().invoke_handler(main_webview_only(|request| {
            request.resolver.resolve("dispatched");
            true
        })).build(tauri::test::mock_context(tauri::test::noop_assets())).unwrap();
        let view = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let invoke = |cmd: &str| tauri::test::get_ipc_response(&view, tauri::webview::InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(),
            body: Default::default(),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        });
        assert_eq!(invoke("profile_ready").unwrap().deserialize::<String>().unwrap(), "dispatched");
        assert_eq!(invoke("get_workspace").unwrap_err(), "El perfil aún no está abierto.");
    }

    #[test]
    fn development_profile_resolves_separate_data_and_lock_paths() {
        let production: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let development: serde_json::Value = serde_json::from_str(include_str!("../tauri.dev.conf.json")).unwrap();
        let package: serde_json::Value = serde_json::from_str(include_str!("../../package.json")).unwrap();
        assert!(package["scripts"]["app"].as_str().unwrap().contains("--config src-tauri/tauri.dev.conf.json"));
        let paths = |config| {
            let mut context = tauri::test::mock_context(tauri::test::noop_assets());
            *context.config_mut() = serde_json::from_value(config).unwrap();
            context.config_mut().app.windows.clear();
            let app = tauri::test::mock_builder().build(context).unwrap();
            // Resolver rutas no abre la base ni crea un perfil o una ventana nativa.
            (app.path().app_data_dir().unwrap(), app.path().app_local_data_dir().unwrap())
        };
        let production_paths = paths(production.clone());
        let mut merged = production;
        merged["identifier"] = development["identifier"].clone();
        let development_paths = paths(merged);
        assert_ne!(development_paths.0, production_paths.0, "datos, SQLite y lock de desarrollo deben tener otro dueño");
        assert_ne!(development_paths.1, production_paths.1, "el directorio local por aplicación debe quedar separado");
        assert_ne!(development_paths.0.join("filigranas.db"), production_paths.0.join("filigranas.db"));
    }

    #[test]
    fn an_open_profile_cannot_be_recovered_by_another_instance() {
        let dir = std::env::temp_dir().join(format!("filigranas-profile-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let first = lock_profile(&dir).unwrap();
        assert_eq!(lock_profile(&dir).unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
        drop(first);
        // Un hijo lanzado en paralelo por otra prueba puede heredar el descriptor
        // entre fork y exec y retener el flock unos milisegundos.
        let reopened = (0..50).find_map(|_| lock_profile(&dir).ok().or_else(|| {
            std::thread::sleep(std::time::Duration::from_millis(20));
            None
        }));
        assert!(reopened.is_some());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
