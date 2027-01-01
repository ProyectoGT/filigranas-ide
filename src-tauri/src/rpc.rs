use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::{err, provider_input, CmdResult};

// Transporte por líneas para Codex y los agentes ACP.
pub enum Incoming {
    Notification { method: String, params: Value },
    /// Petición del servidor (p. ej. una aprobación) que espera respuesta.
    Request { id: Value, method: String, params: Value },
    Closed,
}

enum Writer {
    Provider(File),
    Stream(Box<dyn Write + Send>),
}

pub struct Rpc {
    writer: Mutex<Option<Writer>>,
    pending: Mutex<HashMap<u64, Sender<Result<Value, String>>>>,
    next: AtomicU64,
    alive: AtomicBool,
    /// Añadir `"jsonrpc": "2.0"` (ACP lo exige; Codex no lo usa).
    jsonrpc: bool,
}

const CLOSED: &str = "el proceso del proveedor se ha cerrado";
/// Tope de una línea del protocolo; las mayores se descartan sin cerrar la sesión.
pub(crate) const MAX_LINE: usize = 32 * 1024 * 1024;

/// Lee una línea de como mucho `max` bytes (sin contar el salto). `None` al
/// terminar la salida; `Some(false)` si la línea se pasó del tope y se descartó
/// entera sin acumularla.
fn read_bounded_line(reader: &mut impl BufRead, line: &mut Vec<u8>, max: usize) -> std::io::Result<Option<bool>> {
    line.clear();
    let mut overflow = false;
    let mut read_any = false;
    loop {
        let buf = match reader.fill_buf() {
            Ok(buf) => buf,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        if buf.is_empty() {
            return Ok(read_any.then_some(!overflow));
        }
        read_any = true;
        let (used, done) = match buf.iter().position(|&b| b == b'\n') {
            Some(i) => (i + 1, true),
            None => (buf.len(), false),
        };
        if !overflow {
            if line.len() + used - usize::from(done) > max {
                overflow = true;
                line.clear();
            } else {
                line.extend_from_slice(&buf[..used]);
            }
        }
        reader.consume(used);
        if done {
            return Ok(Some(!overflow));
        }
    }
}

/// Petición JSON-RPC ya escrita en el transporte del proveedor, pendiente de respuesta.
pub struct PendingRequest {
    rpc: Arc<Rpc>,
    id: u64,
    method: String,
    rx: Receiver<Result<Value, String>>,
    settled: bool,
}

impl PendingRequest {
    pub fn wait(mut self, timeout: Duration) -> CmdResult<Value> {
        self.settled = true;
        self.rpc.wait_response(self.id, &self.rx, &self.method, timeout)
    }
}

impl Drop for PendingRequest {
    fn drop(&mut self) {
        if !self.settled {
            if let Ok(mut p) = self.rpc.pending.lock() {
                p.remove(&self.id);
            }
        }
    }
}

impl Rpc {
    pub fn start_provider(
        reader: impl Read + Send + 'static,
        writer: File,
        on: impl FnMut(&Rpc, Incoming) + Send + 'static,
        jsonrpc: bool,
    ) -> Arc<Rpc> {
        Self::start_inner(reader, Writer::Provider(writer), on, jsonrpc, MAX_LINE)
    }

    #[cfg(test)]
    pub fn start(
        reader: impl Read + Send + 'static,
        writer: impl Write + Send + 'static,
        on: impl FnMut(&Rpc, Incoming) + Send + 'static,
    ) -> Arc<Rpc> {
        Self::start_with(reader, writer, on, false)
    }

    /// Igual que `start`, pero con mensajes JSON-RPC 2.0 completos (ACP).
    pub fn start_with(
        reader: impl Read + Send + 'static,
        writer: impl Write + Send + 'static,
        on: impl FnMut(&Rpc, Incoming) + Send + 'static,
        jsonrpc: bool,
    ) -> Arc<Rpc> {
        Self::start_bounded(reader, writer, on, jsonrpc, MAX_LINE)
    }

    pub(crate) fn start_bounded(
        reader: impl Read + Send + 'static,
        writer: impl Write + Send + 'static,
        on: impl FnMut(&Rpc, Incoming) + Send + 'static,
        jsonrpc: bool,
        max_line: usize,
    ) -> Arc<Rpc> {
        Self::start_inner(reader, Writer::Stream(Box::new(writer)), on, jsonrpc, max_line)
    }

    fn start_inner(
        reader: impl Read + Send + 'static,
        writer: Writer,
        mut on: impl FnMut(&Rpc, Incoming) + Send + 'static,
        jsonrpc: bool,
        max_line: usize,
    ) -> Arc<Rpc> {
        let rpc = Arc::new(Rpc {
            writer: Mutex::new(Some(writer)),
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            alive: AtomicBool::new(true),
            jsonrpc,
        });
        let r = rpc.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(reader);
            let mut line = Vec::new();
            // Una línea no UTF-8 o desmesurada se descarta; solo el fin de la salida cierra.
            while let Ok(Some(complete)) = read_bounded_line(&mut reader, &mut line, max_line) {
                if complete {
                    if let Ok(msg) = serde_json::from_slice::<Value>(&line) {
                        r.dispatch(msg, &mut on);
                    }
                }
            }
            r.alive.store(false, Ordering::SeqCst);
            for (_, tx) in r.pending.lock().unwrap_or_else(|p| p.into_inner()).drain() {
                let _ = tx.send(Err(CLOSED.into()));
            }
            on(&r, Incoming::Closed);
        });
        rpc
    }

    fn dispatch(&self, mut msg: Value, on: &mut impl FnMut(&Rpc, Incoming)) {
        let params = msg.get_mut("params").map(Value::take).unwrap_or(Value::Null);
        match (msg.get("method").and_then(Value::as_str), msg.get("id")) {
            (Some(method), Some(id)) => on(self, Incoming::Request { id: id.clone(), method: method.into(), params }),
            (Some(method), None) => on(self, Incoming::Notification { method: method.into(), params }),
            (None, Some(id)) => {
                let Some(tx) = id.as_u64().and_then(|id| self.pending.lock().ok()?.remove(&id)) else { return };
                let res = match msg.get("error") {
                    Some(e) => Err(format!("{}{}", e.get("code").and_then(Value::as_i64).map(|code| format!("[{code}] ")).unwrap_or_default(), e.get("message").and_then(Value::as_str).unwrap_or("error del proveedor"))),
                    None => Ok(msg.get_mut("result").map(Value::take).unwrap_or(Value::Null)),
                };
                let _ = tx.send(res);
            }
            _ => {}
        }
    }

    /// Close stdin so ACP can save its conversation before the process exits.
    pub fn close_input(&self) {
        if let Ok(mut writer) = self.writer.lock() { writer.take(); }
    }

    pub fn alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    fn send(&self, msg: &Value) -> CmdResult<()> {
        self.write_frame(msg, None)
    }

    fn encode_frame(&self, msg: &Value) -> CmdResult<String> {
        let mut msg = msg.clone();
        if self.jsonrpc {
            msg["jsonrpc"] = json!("2.0");
        }
        let mut line = serde_json::to_string(&msg).map_err(err)?;
        line.push('\n');
        Ok(line)
    }

    fn write_frame(&self, msg: &Value, deadline: Option<Instant>) -> CmdResult<()> {
        let line = self.encode_frame(msg)?;
        if let Some(deadline) = deadline {
            provider_input::check_deadline(deadline)?;
            let mut writer = self.writer.try_lock().map_err(|_| "la entrada del proveedor está ocupada")?;
            return match writer.as_mut().ok_or(CLOSED)? {
                Writer::Provider(pipe) => provider_input::write_before(pipe, line.as_bytes(), deadline),
                Writer::Stream(_) => Err("el transporte no admite cancelación con plazo".into()),
            };
        }
        let mut writer = self.writer.lock().map_err(err)?;
        let writer: &mut dyn Write = match writer.as_mut().ok_or(CLOSED)? {
            Writer::Provider(pipe) => pipe,
            Writer::Stream(stream) => stream.as_mut(),
        };
        writer.write_all(line.as_bytes()).and_then(|_| writer.flush()).map_err(|e| format!("{CLOSED}: {e}"))
    }

    fn dispatch_frame(&self, msg: &Value) -> CmdResult<()> {
        let deadline = Instant::now() + provider_input::DISPATCH_WRITE_LIMIT;
        let line = self.encode_frame(msg)?;
        let mut writer = self.writer.try_lock().map_err(|_| "la entrada del proveedor está ocupada")?;
        let result = match writer.as_mut().ok_or(CLOSED)? {
            Writer::Provider(pipe) => provider_input::write_dispatch(pipe, line.as_bytes(), deadline),
            Writer::Stream(stream) => stream.write_all(line.as_bytes()).and_then(|_| stream.flush())
                .map_err(|error| (err(error), false)),
        };
        if let Err((error, close)) = result {
            if close {
                writer.take();
                self.alive.store(false, Ordering::SeqCst);
            }
            return Err(error);
        }
        Ok(())
    }

    /// Escribe la petición ahora y permite esperar su respuesta más tarde.
    pub fn send_request(self: &Arc<Self>, method: &str, params: Value) -> CmdResult<PendingRequest> {
        let (id, rx) = self.start_request(method, params, |msg| self.dispatch_frame(msg))?;
        Ok(PendingRequest {
            rpc: Arc::clone(self),
            id,
            method: method.to_string(),
            rx,
            settled: false,
        })
    }

    pub fn request_before(&self, method: &str, params: Value, deadline: Instant) -> CmdResult<Value> {
        let (id, rx) = self.start_request(method, params, |msg| self.write_frame(msg, Some(deadline)))?;
        self.wait_response(id, &rx, method, deadline.saturating_duration_since(Instant::now()))
    }

    fn start_request(&self, method: &str, params: Value, write: impl FnOnce(&Value) -> CmdResult<()>) -> CmdResult<(u64, Receiver<CmdResult<Value>>)> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = channel();
        self.pending.lock().map_err(err)?.insert(id, tx);
        // Comprobar después de registrar: si el lector ya terminó, nadie contestaría.
        let sent = if self.alive() {
            write(&json!({ "id": id, "method": method, "params": params }))
        } else {
            Err(CLOSED.into())
        };
        if let Err(e) = sent {
            self.pending.lock().map_err(err)?.remove(&id);
            return Err(e);
        }
        Ok((id, rx))
    }

    fn wait_response(&self, id: u64, rx: &Receiver<CmdResult<Value>>, method: &str, timeout: Duration) -> CmdResult<Value> {
        rx.recv_timeout(timeout).unwrap_or_else(|_| {
            if let Ok(mut p) = self.pending.lock() {
                p.remove(&id);
            }
            Err(format!("el proveedor no respondió a {method}"))
        })
    }

    pub fn request(&self, method: &str, params: Value, timeout: Duration) -> CmdResult<Value> {
        let (id, rx) = self.start_request(method, params, |msg| self.send(msg))?;
        self.wait_response(id, &rx, method, timeout)
    }

    pub fn notify(&self, method: &str) -> CmdResult<()> {
        self.send(&json!({ "method": method }))
    }

    pub fn notify_with(&self, method: &str, params: Value) -> CmdResult<()> {
        self.send(&json!({ "method": method, "params": params }))
    }

    pub fn notify_before(&self, method: &str, params: Value, deadline: Instant) -> CmdResult<()> {
        self.write_frame(&json!({ "method": method, "params": params }), Some(deadline))
    }

    pub fn respond_before(&self, id: Value, result: Value, deadline: Instant) -> CmdResult<()> {
        self.write_frame(&json!({ "id": id, "result": result }), Some(deadline))
    }

    pub fn respond(&self, id: Value, result: Value) -> CmdResult<()> {
        self.send(&json!({ "id": id, "result": result }))
    }

    pub fn respond_error(&self, id: Value, message: &str) -> CmdResult<()> {
        self.send(&json!({ "id": id, "error": { "code": -32601, "message": message } }))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::{pipe, PipeReader, PipeWriter};

    const SHORT: Duration = Duration::from_secs(30);

    /// Servidor falso: lee peticiones y las contesta con `reply`.
    pub(crate) fn fake(reply: impl Fn(&Value, &mut PipeWriter) + Send + 'static) -> (PipeReader, PipeWriter) {
        let (client_rx, mut server_tx) = pipe().unwrap();
        let (server_rx, client_tx) = pipe().unwrap();
        std::thread::spawn(move || {
            for line in BufReader::new(server_rx).lines() {
                let msg: Value = serde_json::from_str(&line.unwrap()).unwrap();
                reply(&msg, &mut server_tx);
            }
        });
        (client_rx, client_tx)
    }

    pub(crate) fn write(w: &mut PipeWriter, v: Value) {
        writeln!(w, "{v}").unwrap();
    }

    #[test]
    fn halt_can_persist_after_a_stalled_dispatch_without_a_late_complete_frame() {
        let (mut reader, writer) = provider_input::pipe().unwrap();
        let (provider_rx, _provider_tx) = pipe().unwrap();
        let rpc = Rpc::start_provider(provider_rx, writer, |_, _| {}, false);
        let db = Arc::new(Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap()));
        let gate = Arc::new(crate::automation::DispatchGate::default());
        let (entered_tx, entered_rx) = channel();
        let dispatch = {
            let (db, gate, rpc) = (db.clone(), gate.clone(), rpc.clone());
            std::thread::spawn(move || {
                let _wire = gate.enter(&db, gate.generation()).unwrap();
                entered_tx.send(()).unwrap();
                rpc.send_request("turn/start", json!({"prompt": "x".repeat(4 * 1024 * 1024)}))
            })
        };
        entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(gate.set_halted(&db, true, Instant::now() + Duration::from_secs(5)).unwrap().0);
        assert!(crate::automation::is_halted(&db.lock().unwrap()).unwrap());
        assert!(dispatch.join().unwrap().err().expect("la tubería debe agotar el plazo").contains("plazo"));
        assert!(!rpc.alive());
        let mut bytes = Vec::new();
        reader.read_to_end(&mut bytes).unwrap();
        assert!(!bytes.is_empty());
        assert!(!bytes.contains(&b'\n'));
    }

    #[test]
    fn halt_cancel_never_queues_behind_a_busy_writer_or_after_the_deadline() {
        let (reader, writer) = provider_input::pipe().unwrap();
        let (provider_rx, provider_tx) = pipe().unwrap();
        let rpc = Rpc::start_provider(provider_rx, writer, |_, _| {}, false);
        let deadline = Instant::now() + Duration::from_secs(5);
        let writer = rpc.writer.lock().unwrap();
        let args = json!({"threadId": "thread", "turnId": "old"});
        let error = rpc.request_before("turn/interrupt", args.clone(), deadline).unwrap_err();
        assert!(error.contains("ocupada"), "{error}");
        assert!(rpc.pending.lock().unwrap().is_empty());
        drop(writer);
        let error = rpc.request_before("turn/interrupt", args, Instant::now()).unwrap_err();
        assert!(error.contains("plazo"), "{error}");
        assert!(rpc.pending.lock().unwrap().is_empty());
        let next = rpc.send_request("turn/start", json!({"threadId": "thread"})).unwrap();
        let line = BufReader::new(reader).lines().next().unwrap().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["method"], "turn/start");
        drop(next);
        drop(provider_tx);
    }

    #[test]
    fn halt_cancel_on_a_full_pipe_leaves_no_bytes_for_the_next_turn() {
        let (mut reader, mut writer) = provider_input::pipe().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut bytes = 0;
        // La capacidad depende del sistema. Llena también el espacio que sobra
        // tras los bloques grandes para que ni siquiera quepa una trama pequeña.
        for fill in [&[b'x'; 512][..], b"x"] {
            while provider_input::write_before(&mut writer, fill, deadline).is_ok() {
                bytes += fill.len();
            }
        }
        assert!(bytes >= 512);
        assert!(Instant::now() < deadline);
        let (provider_rx, provider_tx) = pipe().unwrap();
        let rpc = Rpc::start_provider(provider_rx, writer, |_, _| {}, true);
        let cancel = json!({"sessionId":"session"});
        let error = rpc.notify_before("session/cancel", cancel.clone(), deadline).unwrap_err();
        assert!(error.contains("ocupada"), "{error}");

        let mut filler = vec![0; bytes];
        reader.read_exact(&mut filler).unwrap();
        assert!(filler.iter().all(|b| *b == b'x'));
        let error = rpc.notify_before("session/cancel", cancel, Instant::now()).unwrap_err();
        assert!(error.contains("plazo"), "{error}");
        let next = rpc.send_request("session/prompt", json!({"sessionId":"session"})).unwrap();
        let line = BufReader::new(reader).lines().next().unwrap().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["method"], "session/prompt");
        drop(next);
        drop(provider_tx);
    }

    #[test]
    fn requests_notifications_and_server_requests() {
        let (rx, tx) = fake(|msg, w| match msg["method"].as_str() {
            Some("lenta") => {
                // Responde después de la siguiente: el orden no importa.
                std::thread::sleep(Duration::from_millis(50));
                write(w, json!({ "id": msg["id"], "result": "lenta" }));
            }
            Some("rapida") => {
                write(w, json!({ "method": "aviso", "params": { "n": 1 } }));
                write(w, json!({ "id": 99, "method": "item/fileChange/requestApproval", "params": {} }));
                write(w, json!({ "id": msg["id"], "result": "rapida" }));
            }
            Some("falla") => write(w, json!({ "id": msg["id"], "error": { "code": 1, "message": "no" } })),
            // Respuesta a la aprobación: se devuelve como notificación para verla.
            None => write(w, json!({ "method": "respuesta", "params": msg })),
            _ => {}
        });
        let (seen_tx, seen_rx) = channel();
        let rpc = Rpc::start(rx, tx, move |rpc, msg| match msg {
            Incoming::Notification { method, params } => seen_tx.send(format!("{method} {params}")).unwrap(),
            Incoming::Request { id, method, .. } => {
                seen_tx.send(format!("pide {method}")).unwrap();
                rpc.respond(id, json!({ "decision": "decline" })).unwrap();
            }
            Incoming::Closed => {}
        });

        let slow = {
            let rpc = rpc.clone();
            std::thread::spawn(move || rpc.request("lenta", Value::Null, SHORT))
        };
        std::thread::sleep(Duration::from_millis(10));
        assert_eq!(rpc.request("rapida", Value::Null, SHORT).unwrap(), json!("rapida"));
        assert_eq!(slow.join().unwrap().unwrap(), json!("lenta"));
        assert_eq!(rpc.request("falla", Value::Null, SHORT).unwrap_err(), "[1] no");

        let seen: Vec<String> = (0..3).map(|_| seen_rx.recv_timeout(SHORT).unwrap()).collect();
        assert_eq!(seen[0], r#"aviso {"n":1}"#);
        assert_eq!(seen[1], "pide item/fileChange/requestApproval");
        assert_eq!(seen[2], r#"respuesta {"id":99,"result":{"decision":"decline"}}"#);
    }

    #[test]
    fn closing_fails_pending_and_new_requests() {
        let (client_rx, server_tx) = pipe().unwrap();
        let (_server_rx, client_tx) = pipe().unwrap(); // nadie contesta
        let (closed_tx, closed_rx) = channel();
        let rpc = Rpc::start(client_rx, client_tx, move |_, msg| {
            if matches!(msg, Incoming::Closed) {
                closed_tx.send(()).unwrap();
            }
        });
        assert_eq!(rpc.request("x", Value::Null, Duration::from_millis(30)).unwrap_err(), "el proveedor no respondió a x");
        let waiting = {
            let rpc = rpc.clone();
            std::thread::spawn(move || rpc.request("y", Value::Null, SHORT))
        };
        std::thread::sleep(Duration::from_millis(30));
        drop(server_tx); // el proceso termina
        assert_eq!(waiting.join().unwrap().unwrap_err(), CLOSED);
        closed_rx.recv_timeout(SHORT).unwrap();
        assert!(!rpc.alive());
        assert_eq!(rpc.request("z", Value::Null, SHORT).unwrap_err(), CLOSED);
    }

    #[test]
    fn timeout_discards_late_response_and_auth_errors_are_delivered() {
        let (rx, tx) = fake(|msg, w| {
            if msg["method"] == "slow" {
                std::thread::sleep(Duration::from_millis(40));
                write(w, json!({ "id": msg["id"], "result": "late" }));
            } else {
                write(w, json!({ "id": msg["id"], "error": { "code": 401, "message": "credentials expired" } }));
            }
        });
        let rpc = Rpc::start(rx, tx, |_, _| {});
        assert!(rpc.request("slow", Value::Null, Duration::from_millis(5)).unwrap_err().contains("no respondió"));
        assert!(rpc.pending.lock().unwrap().is_empty());
        assert_eq!(rpc.request("next", Value::Null, Duration::from_secs(1)).unwrap_err(), "[401] credentials expired");
        assert!(rpc.pending.lock().unwrap().is_empty());
    }
}

/// RF-16 / H1: tramas acotadas y tolerantes a bytes no UTF-8.
#[cfg(test)]
#[path = "../tests/github_pr_browser_pty_h1/rpc_framing.rs"]
mod rpc_framing;
