use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{err, CmdResult};

const APPROVAL_TTL: Duration = Duration::from_secs(300);
const MAX_PENDING_APPROVALS: usize = 64;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    id: String,
    message: String,
    code: String,
}

#[derive(Deserialize)]
pub struct Proof {
    id: String,
    typed: String,
}

struct Pending {
    intent: Value,
    code: String,
    since: Instant,
}

/// H0 / HALL-178: mapa concurrente acotado por `id` de revisión en lugar de un singleton,
/// evitando que dos repositorios/pestañas sobrescriban sus aprobaciones pendientes.
#[derive(Default)]
pub struct Approvals(Mutex<HashMap<String, Pending>>);

impl Approvals {
    fn prune_expired(map: &mut HashMap<String, Pending>) {
        map.retain(|_, entry| entry.since.elapsed() <= APPROVAL_TTL);
    }

    fn evict_to_capacity(map: &mut HashMap<String, Pending>) {
        while map.len() >= MAX_PENDING_APPROVALS {
            let Some(oldest_key) = map
                .iter()
                .min_by_key(|(_, v)| v.since)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            map.remove(&oldest_key);
        }
    }

    pub fn prepare(&self, intent: impl Serialize, message: String, head: &str) -> CmdResult<Review> {
        let code = head.get(..12).filter(|v| v.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("el commit no es válido para una aprobación")?.to_string();
        let id = uuid::Uuid::new_v4().to_string();
        let intent = serde_json::to_value(intent).map_err(err)?;
        let mut map = self.0.lock().map_err(err)?;
        Self::prune_expired(&mut map);
        Self::evict_to_capacity(&mut map);
        map.insert(id.clone(), Pending { intent, code: code.clone(), since: Instant::now() });
        Ok(Review { id, message, code })
    }

    pub fn consume(&self, intent: impl Serialize, proof: &Proof) -> CmdResult<()> {
        let intent = serde_json::to_value(intent).map_err(err)?;
        let mut map = self.0.lock().map_err(err)?;
        Self::prune_expired(&mut map);
        let Some(entry) = map.get(&proof.id) else {
            return Err("revisa la operación antes de confirmarla".into());
        };
        if entry.since.elapsed() > APPROVAL_TTL || entry.intent != intent {
            map.remove(&proof.id);
            return Err("la operación cambió o caducó. Revísala de nuevo".into());
        }
        if entry.code != proof.typed.trim() {
            return Err("escribe el SHA que se muestra en la revisión".into());
        }
        map.remove(&proof.id);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_review_is_bound_to_the_intent_and_consumed_once() {
        let approvals = Approvals::default();
        let head = "123456789abc0000";
        let review = approvals.prepare(("publish","main",head), String::new(), head).unwrap();
        let mut proof = Proof { id: review.id, typed: String::new() };
        assert!(approvals.consume(("publish","main",head), &proof).is_err());
        proof.typed = review.code;
        assert!(approvals.consume(("merge","main",head), &proof).is_err());
        assert!(approvals.consume(("publish","main",head), &proof).is_err());
        let review = approvals.prepare(("publish","main",head), String::new(), head).unwrap();
        let proof = Proof { id: review.id, typed: review.code };
        assert!(approvals.consume(("publish","main",head), &proof).is_ok());
        assert!(approvals.consume(("publish","main",head), &proof).is_err());
    }

    #[test]
    fn concurrent_reviews_across_repos_do_not_overwrite_each_other() {
        let approvals = Approvals::default();
        let head_a = "1111111111110000";
        let head_b = "2222222222220000";
        let rev_a = approvals.prepare(("publish", "repo-a", head_a), String::new(), head_a).unwrap();
        let rev_b = approvals.prepare(("publish", "repo-b", head_b), String::new(), head_b).unwrap();
        assert!(approvals.consume(("publish", "repo-a", head_a), &Proof { id: rev_a.id, typed: rev_a.code }).is_ok());
        assert!(approvals.consume(("publish", "repo-b", head_b), &Proof { id: rev_b.id, typed: rev_b.code }).is_ok());
    }

    #[test]
    fn capacity_64_consumes_oldest_valid_and_expires_after_ttl() {
        let approvals = Approvals::default();
        let head = "abcdef1234560000";
        let mut revs = Vec::new();
        for i in 0..MAX_PENDING_APPROVALS {
            revs.push(approvals.prepare(("publish", format!("repo-{i}"), head), String::new(), head).unwrap());
        }
        // Con exactamente 64 entradas, la 1ª (más antigua) sigue siendo válida y consumible.
        let first = revs.remove(0);
        assert!(approvals.consume(("publish", "repo-0", head), &Proof { id: first.id, typed: first.code }).is_ok());

        // Caducidad > 300s invalida y elimina la entrada.
        let exp = approvals.prepare(("publish", "repo-exp", head), String::new(), head).unwrap();
        {
            let mut map = approvals.0.lock().unwrap();
            map.get_mut(&exp.id).unwrap().since = Instant::now() - Duration::from_secs(301);
        }
        assert!(approvals.consume(("publish", "repo-exp", head), &Proof { id: exp.id, typed: exp.code }).is_err());

        // Cancelación manual invalida la entrada.
        let can = approvals.prepare(("publish", "repo-can", head), String::new(), head).unwrap();
        approvals.0.lock().unwrap().remove(&can.id);
        assert!(approvals.consume(("publish", "repo-can", head), &Proof { id: can.id, typed: can.code }).is_err());
    }
}

#[tauri::command]
pub fn cancel_review(state: tauri::State<crate::AppState>, id: String) -> CmdResult<()> {
    state.approvals.0.lock().map_err(err)?.remove(&id);
    Ok(())
}

#[cfg(test)]
#[path = "../tests/autonomia_cola/approval.rs"]
mod autonomia_cola_tests;

#[cfg(test)]
#[path = "../tests/h1_brain_policies/approval_boundary.rs"]
mod h1_approval_boundary;
