use super::*;

#[test]
fn every_agent_of_the_app_can_be_installed_over_https() {
    for provider in &providers::PROVIDERS {
        let agent = agent(provider.id).unwrap();
        assert!(!matches!(agent.login, Login::None), "{}", agent.id);
        assert!(agent.unix.contains("curl -fsSL https://"), "{}", agent.id);
    }
    assert!(agent("otro").is_err());
}

#[cfg(unix)]
#[test]
fn a_running_login_is_cancelled_without_leaving_its_process() {
    let cancelled = Arc::new(AtomicBool::new(false));
    let other = cancelled.clone();
    let started = Instant::now();
    let waiter = std::thread::spawn(move || {
        let mut command = cli::command("sleep");
        command.arg("30");
        wait("claude", command, Duration::from_secs(20), &cancelled)
    });
    std::thread::sleep(Duration::from_millis(200));
    other.store(true, Ordering::SeqCst);
    assert!(matches!(waiter.join().unwrap(), Ok(End::Cancelled)));
    assert!(started.elapsed() < Duration::from_secs(10));
}

#[cfg(unix)]
#[test]
fn a_process_reports_its_result_and_its_deadline() {
    let quiet = AtomicBool::new(false);
    let run = |script: &str, limit| {
        let mut command = cli::command("sh");
        command.args(["-c", script]);
        wait("codex", command, limit, &quiet).unwrap()
    };
    assert!(matches!(run("exit 0", Duration::from_secs(5)), End::Finished(true)));
    assert!(matches!(run("exit 3", Duration::from_secs(5)), End::Finished(false)));
    assert!(matches!(run("sleep 20", Duration::from_millis(200)), End::Expired));
}

#[cfg(unix)]
#[test]
fn a_failed_download_fails_the_installation() {
    let broken = Agent { id: "claude", unix: "false | cat", windows: "", login: Login::None };
    assert!(matches!(wait("claude", installer(&broken), Duration::from_secs(5), &AtomicBool::new(false)).unwrap(), End::Finished(false)));
}
