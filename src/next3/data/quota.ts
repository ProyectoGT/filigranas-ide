// Cuota de proveedores (modo real) sobre `QuotaSyncStore`: salud del núcleo, límites de
// Codex (consulta y avisos del coordinador) y eventos `rate_limit_event` de Claude.
// La caché de Claude persiste en local para que la cuota no desaparezca al reiniciar.
import { createEffect, createRoot, createSignal } from 'solid-js';
import { coordinator, type RateLimits } from '../../ipc';
import { appState } from '../../app/store';
import { CLAUDE_QUOTA_STORAGE_KEY, QuotaSyncStore, type ProviderKey, type QuotaSummary } from '../../quotaSync';

const storage = (() => { try { return localStorage; } catch { return null; } })();
const initialClaudeRaw = (() => { try { return storage?.getItem(CLAUDE_QUOTA_STORAGE_KEY) ?? null; } catch { return null; } })();
const store = new QuotaSyncStore(initialClaudeRaw);
const [version, bump] = createSignal(0);
const changed = () => { bump(v => v + 1); try { storage?.setItem(CLAUDE_QUOTA_STORAGE_KEY, store.exportClaudeCache()); } catch { /* sin almacenamiento */ } };

let started = false;
export function startQuota() {
  if (started) return; started = true;
  createRoot(() => createEffect(() => { for (const h of appState.providersHealth) store.applyHealth(h); changed(); }));
  if (typeof addEventListener === 'function') {
    addEventListener('filigranas:codex-rate-limits', (e) => {
      const detail = (e as CustomEvent<RateLimits | null | undefined>)?.detail;
      if (!detail || typeof detail !== 'object') return;
      store.applyCodexRateLimits(detail, { source: 'coordinador' });
      changed();
    });
  }
  void import('@tauri-apps/api/event').then(({ listen }) => listen<{ id: number; msg: any }>('session', (ev) => {
    const m = ev.payload?.msg;
    if (m?.type === 'rate_limit_event' && m.rate_limit_info) { store.applyClaudeRateLimit(m.rate_limit_info); changed(); }
  })).catch(() => {});
  const codex = async () => {
    const seq = store.beginCodexFetch();
    try { store.applyCodexRateLimits(await coordinator.rateLimits(), { seq, source: 'consulta' }); }
    catch (e) { store.failCodexFetch(String(e), seq); }
    changed();
  };
  void codex();
  setInterval(() => { void codex(); if (store.expireWindows()) changed(); }, 60_000);
}

export const PROVIDERS: ProviderKey[] = ['claude', 'codex', 'antigravity'];
/** Resumen reactivo de la cuota de un proveedor. */
export function quota(p: ProviderKey, modelId?: string | null): QuotaSummary { version(); return store.summarize(p, { modelId }); }
