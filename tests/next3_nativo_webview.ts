// Recorrido nativo de Next 3 dentro del webview real (IPC de Tauri, perfil aislado).
// Fase 1: proyecto, sesión, turno con streaming, permiso, herramienta, borradores, lienzo y Revisión.
// Fase 2 (tras reiniciar la app): todo lo anterior debe seguir ahí.
import { api, brain, jevMando, sessions } from '../src/ipc';
import { appActions, appState } from '../src/app/store';
import { send } from '../src/next3/data/composer';
import { edited, persistDrafts } from '../src/next3/ui/editor';
import { localDraftStore, storedDraft } from '../src/drafts';
import { controlActions } from '../src/app/control/controlStore';

declare const __NEXT3_RAIZ__: string;
const fase = Number(new URLSearchParams(location.search).get('fase') ?? '1');
const checks: { nombre: string; ok: boolean; detalle?: unknown }[] = [];
const log = (t: string) => { void fetch('/__next3_log', { method: 'POST', body: t }).catch(() => {}); };
const check = (nombre: string, ok: boolean, detalle?: unknown) => { checks.push({ nombre, ok, detalle }); log(`${ok ? 'OK' : 'FALLA'} ${nombre} ${detalle === undefined ? '' : JSON.stringify(detalle).slice(0, 200)}`); };
addEventListener('error', e => log('ERROR ' + e.message));
addEventListener('unhandledrejection', e => log('RECHAZO ' + String((e as PromiseRejectionEvent).reason).slice(0, 300)));
log(`inicio fase ${new URLSearchParams(location.search).get('fase')}`);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ms: number, step = 250): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* aún no */ } await sleep(step); }
  return null;
}
const fil = () => (window as any).__fil;
const MARCA = 'borrador que debe sobrevivir al reinicio';
const EDIT = 'README editado sin guardar\n';
const LAYOUT = { cards: [{ id: 'propia-1', x: 40, y: 60, w: 220, title: 'Nota del ensayo', text: 'sobrevive' }], groups: [], edges: [] };

async function fase1() {
  const proyecto = `${__NEXT3_RAIZ__}/prueba`;
  log('setRoot'); await api.setRoot(__NEXT3_RAIZ__);
  const t = (n: string, p: Promise<unknown>) => { const t0 = performance.now(); return p.then(() => log(`${n} ${Math.round(performance.now() - t0)} ms`), e => log(`${n} FALLA ${e}`)); };
  log('ws.list'); const ws = await api.workspace().catch((e: unknown) => { log('workspace FALLA ' + e); return null; }); log('ws ' + (ws ? (ws as any).projects?.length : 'null'));
  void t('loadHome', appActions.loadHome([`${__NEXT3_RAIZ__}/prueba`], null));
  void t('loadProvidersAndJev', appActions.loadProvidersAndJev());
  log('selectProject'); await appActions.selectProject(proyecto); log('proyecto seleccionado');
  check('proyecto activo', appState.activeProject === proyecto, appState.activeProject);
  // Abrir el proyecto como lo haría el usuario: su fila en el lateral (o su tarjeta en Inicio).
  const abierto = await until(() => {
    if (fil()?.real) return true;
    const el = [...document.querySelectorAll<HTMLElement>('.prow-main, .hp')].find(e => e.textContent?.includes('prueba'));
    el?.click(); return false;
  }, 30000, 500);
  check('Next montado en modo real', !!abierto && !!fil()?.ready());

  const sid = await appActions.createSession('claude');
  check('sesión creada', !!sid, sid);
  if (!sid) return;
  await appActions.setSessionPermissionMode(sid, 'ask');
  fil().openSession(sid);
  check('sesión visible en Next', !!(await until(() => fil().w.sessions.some((s: any) => s.id === sid), 8000)));

  // Turno real por el puente del compositor (comandos, bloques, antiduplicados, cola).
  const hooks = { openModel() {}, openPerms() {}, toggleFocus() {}, toggleConsole() {} };
  const enviado = await send(sid, [{ kind: 'text', text: 'Usa tu herramienta de escritura para crear el archivo nativo.txt con el contenido «ok» en la raíz del proyecto. Después responde sólo: listo' }], hooks);
  check('turno enviado', enviado);
  check('streaming en curso', !!(await until(() => appState.streamingBySession[sid] || fil().streams[sid], 60000, 100)));

  const perm = await until(() => (appState.permissionsBySession[sid]?.length ?? 0) > 0 && fil().messages().find((m: any) => m.permission?.status === 'pending'), 45000);
  check('permiso pedido y visible en la conversación', !!perm, perm && (perm as any).permission);
  if (perm) await fil().respond((perm as any).id, true);
  const fin = await until(() => !appState.streamingBySession[sid] && (appState.permissionsBySession[sid]?.length ?? 0) === 0, 180000);
  check('turno terminado tras conceder', !!fin);
  const escrito = await until(() => api.readText(`${proyecto}/nativo.txt`), 15000);
  check('la herramienta escribió en disco', typeof escrito === 'string' && escrito.includes('ok'), escrito);
  const msgs = fil().messages();
  check('respuesta del agente en Next', msgs.some((m: any) => m.role !== 'user' && /listo/i.test(m.text ?? '')), msgs.length);

  // Borradores: compositor y editor de archivos.
  appActions.setDraft(sid, MARCA);
  const readme = `${proyecto}/README.md`;
  edited(readme, EDIT);
  persistDrafts();
  check('borrador del editor guardado', storedDraft(localDraftStore(), readme)?.content === EDIT);

  // Lienzo de Brain persistido en el núcleo.
  await brain.saveCanvas(proyecto, JSON.stringify(LAYOUT));
  check('lienzo guardado', (await brain.canvas(proyecto))?.includes('propia-1') === true);

  // Revisión: datos reales de Jev y Control.
  const jev = await jevMando.estado(proyecto).catch((e: unknown) => String(e));
  check('Jev responde con su estado real', typeof jev === 'object' && jev !== null, jev);
  await controlActions.refresh(proyecto).catch(() => {});
  fil().openTool('observar');
  check('Revisión montada', !!(await until(() => document.querySelector('.obs-real'), 5000)));

  await sleep(1500); // deja persistir preferencias y borradores
  return { sid, proyecto };
}

async function fase2() {
  const proyecto = `${__NEXT3_RAIZ__}/prueba`;
  const abierto = await until(() => {
    if (fil()?.real) return true;
    const el = [...document.querySelectorAll<HTMLElement>('.prow-main, .hp')].find(e => e.textContent?.includes('prueba'));
    el?.click(); return false;
  }, 30000, 500);
  check('Next montado tras reiniciar', !!abierto && !!fil()?.ready());
  if (appState.activeProject !== proyecto) await appActions.selectProject(proyecto);
  const sid = await until(() => Object.keys(appState.sessions)[0], 10000);
  check('la sesión sigue tras reiniciar', !!sid, sid);
  if (!sid) return;
  const hist = await sessions.history(Number(sid)).catch(() => []);
  check('historial de la conversación conservado', hist.length > 0, hist.length);
  fil().openSession(sid);
  check('mensajes visibles en Next', !!(await until(() => fil().messages().length > 0, 10000)), fil().messages().length);
  check('borrador del compositor recuperado', appState.drafts[sid] === MARCA, appState.drafts[sid]);
  const readme = `${proyecto}/README.md`;
  check('borrador del editor recuperable', storedDraft(localDraftStore(), readme)?.content === EDIT);
  check('lienzo recuperado', (await brain.canvas(proyecto))?.includes('propia-1') === true);
  check('archivo de la herramienta sigue en disco', (await api.readText(`${proyecto}/nativo.txt`).catch(() => '')).includes('ok'));
}

void (async () => {
  try { await (fase === 1 ? fase1() : fase2()); }
  catch (e) { check('sin excepciones', false, String(e)); }
  await fetch('/__next3_resultado', { method: 'POST', body: JSON.stringify({ fase, checks, ok: checks.every(c => c.ok) }) });
})();
