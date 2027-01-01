// Barra única «Proyecto» (#405): crear, clonar desde GitHub o enlace, abrir carpeta y soltar una carpeta.
// Una ruta (~ o /) lista carpetas; un enlace o dueño/repo clona; un texto busca en GitHub y ofrece crear.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  api as ipcApi,
  proyectos,
  type BrowseFolder,
  type CloneProgress,
  type GithubRepo,
  type ProjectRemote,
} from '../../ipc';
import { appState } from '../../app/store';
import type { App } from '../store';
import { Icon } from '../ui/Icon';
import {
  abrirCarpetaProyecto,
  clonarProyectoDetallado,
  crearProyecto,
  elegirRaizProyectos,
} from '../data/projects';
import {
  cancelarGithub,
  conectarGithub,
  conexiones,
  copiarCodigoGithub,
  copiarYAbrirGithub,
  faseActiva,
  otraCuentaGithub,
  refrescarConexiones,
} from '../data/conexiones';

const semilla = (texto: string) => {
  let h = 2166136261;
  for (const c of texto) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};

/** Filigrana procedural determinista para cualquier nombre (barra, progreso y bienvenida). */
export function Filigrana(p: {
  name: string;
  size: number;
  rings?: number;
  class?: string;
  viva?: boolean;
  teje?: boolean;
  progress?: number;
}) {
  const rings = () => {
    const k = p.rings ?? 7;
    const h = semilla(p.name || '·');
    let x = (h % 99991) + 7;
    const r = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const hue = Math.floor((h % 997) * 137.508) % 360;
    const base = 0.5 + r() * 0.35;
    const skew = 0.3 + r() * 0.7;
    const list = Array.from({ length: k }, (_, i) => {
      const a = (i * 180) / Math.max(k, 6) * (1 + skew * 0.3);
      const rx = 38 + r() * 7;
      const ry = rx * (base + r() * 0.12);
      return { i, rx: rx.toFixed(1), ry: ry.toFixed(1), a: a.toFixed(1) };
    });
    return { hue, list };
  };
  const strokeWidth = () => (p.size > 90 ? 0.9 : p.size > 40 ? 1.8 : 4);
  const offset = (index: number, total: number) => {
    if (p.progress === undefined) return undefined;
    const k = (p.progress / 100) * total;
    return String(1 - Math.max(0, Math.min(1, k - index)));
  };
  return (
    <svg
      class={'fi2 ' + (p.class ?? '')}
      classList={{ viva: !!p.viva, teje: !!p.teje }}
      width={p.size}
      height={p.size}
      viewBox="0 0 100 100"
      style={{
        '--fi-h': String(rings().hue),
        '--fi-s': p.name ? '42%' : '0%',
        'stroke-width': String(strokeWidth()),
      } as any}
      aria-hidden="true"
    >
      <For each={rings().list}>{(e) => (
        <ellipse
          pathLength="1"
          cx="50"
          cy="50"
          rx={e.rx}
          ry={e.ry}
          transform={`rotate(${e.a} 50 50)`}
          style={{
            '--i': String(e.i),
            ...(p.progress !== undefined ? { 'stroke-dashoffset': offset(e.i, rings().list.length) } : {}),
          } as any}
        />
      )}</For>
    </svg>
  );
}

/** Código de dispositivo de GitHub compartido entre la barra «Proyecto» y la bienvenida. */
export function CodigoGithub(p: { compact?: boolean; onCopied?: () => void }) {
  const code = () => {
    const login = conexiones.github.login;
    return login?.state === 'waiting' ? login.code : null;
  };
  const chars = () => (code() ? code()!.split('') : []);
  return (
    <div class="cg" classList={{ compact: !!p.compact }} data-github-code="true">
      <Show when={code()} fallback={<p class="cg-wait" role="status">Pidiendo el código a GitHub…</p>}>
        <div class="cgn mono" aria-label={`Código ${code()!.replace('-', ' ')}`} data-code={code()!}>
          <For each={chars()}>{(ch, i) => (
            <span classList={{ gu: ch === '-' }} style={{ '--i': String(i()) } as any}>{ch}</span>
          )}</For>
        </div>
      </Show>
      <div class="cga">
        <button
          type="button"
          class="btn solid"
          disabled={!code()}
          onClick={() => void copiarYAbrirGithub().then((ok) => { if (ok) p.onCopied?.(); })}
        >
          <Icon name="fuera" size={15} />Copiar y abrir GitHub
        </button>
        <button
          type="button"
          class="ib"
          disabled={!code()}
          data-n="Copiar el código"
          aria-label="Copiar el código"
          onClick={() => void copiarCodigoGithub().then((ok) => { if (ok) p.onCopied?.(); })}
        >
          <Icon name="copy" size={16} />
        </button>
        <button
          type="button"
          class="ib"
          data-n="Cancelar"
          aria-label="Cancelar"
          onClick={() => void cancelarGithub()}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </div>
  );
}

export const acortarRuta = (path: string | null | undefined): string => {
  if (!path) return '~/repositorios';
  return path.replace(/^(\/(Users|home)\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)/, '~');
};

const esRuta = (q: string) => q.startsWith('~') || q.startsWith('/') || /^[A-Za-z]:[\\/]/.test(q);
const esUrl = (q: string) => /^(https?:|git@|ssh:)/i.test(q);
const esAtajoRepo = (q: string) => /^[\w.-]+\/[\w.-]+$/.test(q);
const nombreCorto = (q: string) => q.trim().replace(/\.git\/?$|\/+$/g, '').split(/[/:]/).pop() || q.trim();

const haceFecha = (iso: string | null): string => {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const mins = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  if (mins < 60) return `hace ${mins} min`;
  const horas = Math.round(mins / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.round(horas / 24);
  if (dias === 1) return 'ayer';
  if (dias < 7) return `hace ${dias} d`;
  if (dias < 30) return `hace ${Math.round(dias / 7)} sem`;
  return `hace ${Math.round(dias / 30)} mes`;
};

const distancia = (a: string, b: string): number => {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 99;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const cur = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = cur;
    }
  }
  return dp[n];
};

const textoFaseClon = (p: CloneProgress) =>
  p.phase === 'connecting' ? 'Conectando' : p.phase === 'receiving' ? `Recibiendo ${p.percent} %` : 'Preparando';

export type FilaProyecto =
  | { tipo: 'carpeta'; name: string; path: string; repo: boolean; base: string }
  | { tipo: 'clonar'; name: string; owner: string; address: string; meta: string; priv: boolean; enlace?: boolean }
  | { tipo: 'abrir'; name: string; owner: string; path: string; meta: string; priv: boolean }
  | { tipo: 'crear'; name: string; meta: string };

const safeUnlisten = (fn?: () => unknown) => {
  if (!fn) return;
  try {
    void Promise.resolve(fn()).catch(() => {});
  } catch {
    // En entornos de prueba sin el registro de eventos de Tauri ignoramos el cierre.
  }
};

export function Proyecto(p: {
  app: App;
  siempreAbierta?: boolean;
  onClose?: () => void;
}) {
  const a = p.app;
  const [q, setQ] = createSignal('');
  const [org, setOrg] = createSignal('');
  const [cursor, setCursor] = createSignal(0);
  const [err, setErr] = createSignal<string | null>(null);
  const [falloClon, setFalloClon] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [defaultRootPath, setDefaultRootPath] = createSignal<string | null>(null);
  const [repos, setRepos] = createSignal<GithubRepo[]>([]);
  const [remotes, setRemotes] = createSignal<ProjectRemote[]>([]);
  const [cargandoRepos, setCargandoRepos] = createSignal(false);
  const [folders, setFolders] = createSignal<BrowseFolder[]>([]);
  const [folderBase, setFolderBase] = createSignal('');
  const [clonando, setClonando] = createSignal<{ id: string; name: string; progress: CloneProgress } | null>(null);
  const [arrastrando, setArrastrando] = createSignal(false);

  let inputEl: HTMLInputElement | undefined;
  let alive = true;
  let folderSeq = 0;
  let reposSeq = 0;

  const enfocar = () => {
    queueMicrotask(() => {
      if (!inputEl) return;
      inputEl.focus({ preventScroll: true });
      const n = inputEl.value.length;
      inputEl.setSelectionRange?.(n, n);
    });
  };

  const raizCorta = () => acortarRuta(appState.root ?? defaultRootPath());

  const cargarRepos = async () => {
    if (!a.real) return;
    const seq = ++reposSeq;
    setCargandoRepos(true);
    const [rRes, mRes] = await Promise.allSettled([conexiones.github.account ? proyectos.githubRepos() : Promise.resolve([]), proyectos.projectRemotes()]);
    if (!alive || seq !== reposSeq) return;
    setCargandoRepos(false);
    if (rRes.status === 'fulfilled' && Array.isArray(rRes.value)) setRepos(rRes.value);
    if (mRes.status === 'fulfilled' && Array.isArray(mRes.value)) setRemotes(mRes.value);
  };

  onMount(() => {
    enfocar();
    if (a.real) {
      void refrescarConexiones();
      if (!appState.root) {
        void ipcApi.defaultRoot().then((r) => { if (alive && r) setDefaultRootPath(r); }, () => {});
      }
      void cargarRepos();
    }
    let unlistenDrop: (() => void) | undefined;
    if (appState.nativeRuntime) {
      try {
        void getCurrentWindow().onDragDropEvent((event) => {
          if (!alive) return;
          if (event.payload.type === 'over' || event.payload.type === 'enter') {
            setArrastrando(true);
          } else if (event.payload.type === 'leave') {
            setArrastrando(false);
          } else if (event.payload.type === 'drop') {
            setArrastrando(false);
            const first = event.payload.paths?.[0];
            if (first) void soltarCarpeta(first);
          }
        }).then((fn) => {
          if (!alive) safeUnlisten(fn);
          else unlistenDrop = fn;
        }, () => {});
      } catch {
        // En pruebas o navegador sin ventana Tauri se ignora el listener nativo.
      }
    }
    onCleanup(() => {
      alive = false;
      folderSeq++;
      reposSeq++;
      safeUnlisten(unlistenDrop);
    });
  });

  // Al conectarse GitHub desde la barra, cargamos repositorios y remotos automáticamente.
  createEffect(on(() => conexiones.github.account?.login ?? '', (login) => {
    if (login && a.real) {
      setErr(null);
      setFalloClon(false);
      void cargarRepos();
    }
    if (!login) setRepos([]);
  }));

  // Modo carpeta: consulta `browse_folders` cada vez que cambia el directorio base.
  const dirPart = createMemo(() => {
    const raw = q().trim();
    if (!esRuta(raw)) return null;
    if (raw === '~') return { base: '~/', prefix: '' };
    const idx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
    if (idx < 0) return { base: '~/', prefix: '' };
    return { base: raw.slice(0, idx + 1) || '~/', prefix: raw.slice(idx + 1) };
  });

  createEffect(on(() => dirPart()?.base ?? null, (base) => {
    if (!base) {
      setFolders([]);
      setFolderBase('');
      return;
    }
    const seq = ++folderSeq;
    setFolderBase(base);
    setErr(null);
    setFalloClon(false);
    void proyectos.browseFolders(base).then(
      (list) => {
        if (!alive || seq !== folderSeq) return;
        setFolders(Array.isArray(list) ? list : []);
      },
      (e) => {
        if (!alive || seq !== folderSeq) return;
        setFolders([]);
        setErr(e instanceof Error ? e.message : String(e));
      },
    );
  }));

  const orgs = createMemo(() => {
    const seen = new Set<string>();
    for (const r of repos()) if (r.owner) seen.add(r.owner);
    return [...seen];
  });

  const remoteByKey = createMemo(() => {
    const map = new Map<string, string>();
    for (const r of remotes()) map.set(`${r.owner.toLowerCase()}/${r.name.toLowerCase()}`, r.path);
    return map;
  });

  const filas = createMemo<FilaProyecto[]>(() => {
    if (clonando()) return [];
    const raw = q().trim();
    const low = raw.toLowerCase();
    const dir = dirPart();
    if (dir) {
      const pref = dir.prefix.toLowerCase();
      return folders()
        .filter((f) => !pref || f.name.toLowerCase().startsWith(pref) || f.name.toLowerCase().includes(pref))
        .map((f) => ({ tipo: 'carpeta', name: f.name, path: f.path, repo: f.repo, base: folderBase() }));
    }

    const out: FilaProyecto[] = [];
    const seenAddresses = new Set<string>();
    const enlaceRows: FilaProyecto[] = [];

    const githubAddress = raw.match(/^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)?([\w.-]+\/[\w.-]+)\/?$/i)
      ?.[1].replace(/\.git$/i, '').toLowerCase();
    const localLink = githubAddress ? remoteByKey().get(githubAddress) : undefined;
    if (esUrl(raw) || (raw && esAtajoRepo(raw) && !repos().some(r => `${r.owner}/${r.name}`.toLowerCase() === low))) {
      const owner = raw.replace(/^\w+:\/\/|^git@/, '');
      const name = nombreCorto(raw);
      if (localLink) enlaceRows.push({ tipo: 'abrir', name, owner, path: localLink, meta: 'local', priv: false });
      else enlaceRows.push({ tipo: 'clonar', name, owner, address: raw, meta: 'enlace', priv: false, enlace: true });
      seenAddresses.add(raw.toLowerCase());
    }

    if (conexiones.github.account && !esUrl(raw)) {
      for (const r of repos()) {
        if (org() && r.owner !== org()) continue;
        const full = `${r.owner}/${r.name}`;
        if (low && !full.toLowerCase().includes(low)) continue;
        const local = remoteByKey().get(full.toLowerCase());
        if (local) {
          out.push({ tipo: 'abrir', name: r.name, owner: r.owner, path: local, meta: haceFecha(r.pushedAt), priv: r.private });
        } else {
          out.push({ tipo: 'clonar', name: r.name, owner: r.owner, address: full, meta: haceFecha(r.pushedAt), priv: r.private });
        }
        seenAddresses.add(full.toLowerCase());
      }
    }

    // Tras un fallo de clonado, sugiere repositorios parecidos de la cuenta si existen.
    let haySimilares = false;
    if (falloClon() && raw && repos().length) {
      const targetName = nombreCorto(raw).toLowerCase();
      const targetOwner = raw.includes('/') ? raw.split('/')[0].toLowerCase() : '';
      const similares = repos()
        .filter((r) => !seenAddresses.has(`${r.owner}/${r.name}`.toLowerCase()))
        .map((r) => ({
          r,
          d: distancia(r.name.toLowerCase(), targetName) + (targetOwner && r.owner.toLowerCase() !== targetOwner ? 1 : 0),
        }))
        .filter((x) => x.d <= 3)
        .sort((x, y) => x.d - y.d)
        .slice(0, 2);
      for (const { r } of similares) {
        haySimilares = true;
        const full = `${r.owner}/${r.name}`;
        const local = remoteByKey().get(full.toLowerCase());
        if (local) {
          out.push({ tipo: 'abrir', name: r.name, owner: r.owner, path: local, meta: 'parecido', priv: r.private });
        } else {
          out.push({ tipo: 'clonar', name: r.name, owner: r.owner, address: full, meta: 'parecido', priv: r.private });
        }
      }
    }

    if (raw && !esUrl(raw) && !raw.includes('/') && !raw.includes('\\')) {
      const limpio = raw.replace(/\s+/g, '-');
      out.push({ tipo: 'crear', name: limpio, meta: `${raizCorta()}/${limpio}` });
    }

    return haySimilares ? out : [...enlaceRows, ...out];
  });

  createEffect(() => {
    const len = filas().length;
    if (cursor() >= len) setCursor(Math.max(0, len - 1));
  });

  const iconoBarra = () => {
    const raw = q().trim();
    const fila = filas()[cursor()];
    if (raw && fila && !(fila.tipo === 'carpeta' && !fila.repo)) {
      return <Filigrana name={fila.name} size={28} rings={8} viva />;
    }
    if (raw && !esRuta(raw)) {
      return <Filigrana name={raw} size={28} rings={8} viva />;
    }
    return <span class="in-t3"><Icon name="search" size={19} /></span>;
  };

  const soltarCarpeta = async (path: string) => {
    if (busy() || clonando()) return;
    setBusy(true);
    setErr(null);
    setFalloClon(false);
    try {
      const res = await abrirCarpetaProyecto(path, a);
      if (!alive) return;
      if (!res.ok) setErr(res.error);
    } finally {
      if (alive) setBusy(false);
    }
  };

  const usar = async (fila: FilaProyecto | undefined) => {
    if (!fila || busy() || clonando()) return;
    setErr(null);
    setFalloClon(false);

    if (fila.tipo === 'carpeta' && !fila.repo) {
      const next = fila.base.startsWith('~') ? `${fila.base}${fila.name}/` : `${fila.path.replace(/[\\/]+$/, '')}/`;
      setQ(next);
      setCursor(0);
      enfocar();
      return;
    }
    if (fila.tipo === 'carpeta' && fila.repo) {
      await soltarCarpeta(fila.path);
      return;
    }
    if (fila.tipo === 'abrir') {
      a.setProject(fila.path);
      p.onClose?.();
      return;
    }
    if (fila.tipo === 'crear') {
      if (!a.real) {
        const id = 'p' + Date.now();
        a.setW('projects', (l) => [...l, { id, name: fila.name, path: `~/repositorios/${fila.name}`, branch: 'main', seed: semilla(fila.name) % 997, hue: semilla(fila.name) % 360, status: 'Recién creado', next: '', progress: 0 }]);
        a.setW('canvas', id, { cards: [], edges: [], groups: [] });
        a.setProject(id);
        a.toast({ tone: 'ok', title: `${fila.name}, listo`, action: { label: 'Volver a Inicio', run: () => a.goHome() } });
        p.onClose?.();
        return;
      }
      setBusy(true);
      try {
        const res = await crearProyecto(fila.name, a);
        if (!alive) return;
        if (!res.ok) setErr(res.error);
      } finally {
        if (alive) setBusy(false);
      }
      return;
    }
    if (fila.tipo === 'clonar') {
      const id = crypto.randomUUID();
      setClonando({ id, name: fila.name, progress: { phase: 'connecting', percent: 2 } });
      let unlisten: (() => void) | undefined;
      try {
        unlisten = await listen<CloneProgress>('project-clone', (ev) => {
          if (!alive) return;
          const step = ev.payload;
          if (step && typeof step.percent === 'number') {
            setClonando((cur) => (cur ? { ...cur, progress: step } : cur));
          }
        });
      } catch {
        // Sin canal de eventos (entornos mínimos de prueba), seguimos con el progreso inicial.
      }
      try {
        const res = await clonarProyectoDetallado(fila.address, a, id);
        if (!alive) return;
        if (!res.ok) {
          setClonando(null);
          if (!res.cancelled) {
            setErr(res.error);
            setFalloClon(true);
          }
          enfocar();
        }
      } finally {
        safeUnlisten(unlisten);
        if (alive) setClonando(null);
      }
    }
  };

  const cancelarClon = () => {
    const clone = clonando();
    if (clone) void proyectos.cloneCancel(clone.id).catch(() => {});
  };

  const cerrar = () => {
    if (p.siempreAbierta) {
      setQ('');
      setErr(null);
      setFalloClon(false);
      enfocar();
      return;
    }
    p.onClose?.();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const list = filas();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (list.length) setCursor((c) => (c + 1) % list.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.length) setCursor((c) => (c - 1 + list.length) % list.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void usar(list[cursor()]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cerrar();
    }
  };

  const accionTexto = (f: FilaProyecto) => {
    if (f.tipo === 'carpeta') return f.repo ? 'Abrir' : 'Entrar';
    if (f.tipo === 'abrir') return 'Abrir';
    if (f.tipo === 'crear') return 'Crear';
    return 'Clonar';
  };
  const accionIcono = (f: FilaProyecto) => {
    if (f.tipo === 'clonar') return 'clonar';
    if (f.tipo === 'crear') return 'plus';
    return 'flecha';
  };

  const onDropHtml = (e: DragEvent) => {
    e.preventDefault();
    setArrastrando(false);
    const file = e.dataTransfer?.files?.[0] as (File & { path?: string }) | undefined;
    const text = e.dataTransfer?.getData('text/plain')?.trim() ?? '';
    const candidate = file?.path || (esRuta(text) ? text : '');
    if (candidate) void soltarCarpeta(candidate);
  };

  const ghWaiting = () => conexiones.github.login?.state === 'waiting';
  const ghInstalling = () => faseActiva(conexiones.github.installPhase);
  const ghConnected = () => !!conexiones.github.account;

  return (
    <div
      class="gx"
      classList={{ arrastrando: arrastrando() }}
      data-proyecto-barra="true"
      onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setArrastrando(false); }}
      onDrop={onDropHtml}
    >
      <Show when={!clonando()} fallback={
        <div class="gp" data-clone-progress="true" role="status">
          <div class="gpf">
            <Filigrana name={clonando()!.name} size={148} rings={18} progress={clonando()!.progress.percent} />
          </div>
          <b>{clonando()!.name}</b>
          <span class="in-t3 num2" data-clone-phase>{textoFaseClon(clonando()!.progress)}</span>
          <button type="button" class="ib" data-n="Cancelar" aria-label="Cancelar" onClick={cancelarClon}>
            <Icon name="close" size={17} />
          </button>
        </div>
      }>
        <div class="gb entra" classList={{ mal: !!err() }}>
          <span class="gbi">{iconoBarra()}</span>
          <input
            ref={inputEl}
            aria-label="Crear, clonar o abrir un proyecto"
            placeholder="Nombre, repositorio o enlace"
            value={q()}
            autocomplete="off"
            spellcheck={false}
            onInput={(e) => {
              setQ(e.currentTarget.value);
              setErr(null);
              setFalloClon(false);
              setCursor(0);
            }}
            onKeyDown={onKeyDown}
          />
          <button type="button" class="ib" data-n="Cerrar" data-k="esc" aria-label="Cerrar" onClick={cerrar}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <div class="gr entra">
          <Show when={err() || conexiones.github.error}>
            <div class="ge" role="alert">
              <span>{err() ?? conexiones.github.error}</span>
              <Show when={falloClon() && a.real}>
                <button type="button" class="btn quiet" onClick={() => void otraCuentaGithub()}>
                  <Icon name="gh" size={15} />Otra cuenta
                </button>
              </Show>
            </div>
          </Show>

          <Show when={ghConnected() && !dirPart() && !esUrl(q().trim()) && orgs().length > 0}>
            <div class="go" role="group" aria-label="Cuenta">
              <button
                type="button"
                classList={{ on: org() === '' }}
                aria-pressed={org() === ''}
                onClick={() => { setOrg(''); setCursor(0); enfocar(); }}
              >
                Todos
              </button>
              <For each={orgs()}>{(o) => (
                <button
                  type="button"
                  classList={{ on: org() === o }}
                  aria-pressed={org() === o}
                  onClick={() => { setOrg(o); setCursor(0); enfocar(); }}
                >
                  {o}
                </button>
              )}</For>
            </div>
          </Show>

          <Show when={cargandoRepos() && !dirPart() && !filas().length}>
            <div class="gl2" aria-label="Cargando repositorios">
              <For each={[0, 1, 2, 3]}>{(i) => (
                <div class="gf esq" style={{ '--i': String(i) } as any}>
                  <span class="gic"><Filigrana name={`r${i}`} size={24} rings={7} teje /></span>
                  <i style={{ width: `${46 - i * 7}%` }} />
                </div>
              )}</For>
            </div>
          </Show>

          <div class="gl2" role="listbox" aria-label="Resultados">
            <For each={filas()}>{(fila, i) => (
              <button
                type="button"
                class={'gf t-' + fila.tipo}
                classList={{ on: i() === cursor() }}
                role="option"
                aria-selected={i() === cursor()}
                style={{ '--i': String(Math.min(i(), 8)) } as any}
                onMouseMove={() => setCursor(i())}
                onClick={() => void usar(fila)}
              >
                <span class="gic" classList={{ 'in-t3': fila.tipo === 'carpeta' && !fila.repo }}>
                  <Show when={fila.tipo === 'carpeta' && !fila.repo} fallback={<Filigrana name={fila.name} size={24} rings={7} />}>
                    <Icon name="folder" size={18} />
                  </Show>
                </span>
                <span class="gn">
                  <Show when={(fila.tipo === 'clonar' && !fila.enlace && fila.owner) || (fila.tipo === 'abrir' && fila.owner)}>
                    <span class="in-t3">{(fila as { owner: string }).owner} / </span>
                  </Show>
                  {fila.name}
                  <Show when={(fila.tipo === 'clonar' || fila.tipo === 'abrir') && fila.priv}>
                    <span class="in-t3 gc" aria-label="Privado"><Icon name="candado" size={13} /></span>
                  </Show>
                </span>
                <span class="gq">
                  {fila.tipo === 'carpeta'
                    ? (fila.repo ? 'proyecto' : '')
                    : fila.tipo === 'clonar' && fila.enlace
                      ? fila.owner
                      : fila.meta}
                </span>
                <span class="ga2">
                  <Show when={i() === cursor()} fallback={<Icon name={accionIcono(fila)} size={15} />}>
                    {accionTexto(fila)}<kbd>↵</kbd>
                  </Show>
                </span>
              </button>
            )}</For>
          </div>

          <Show when={a.real && !ghConnected() && !ghWaiting() && !ghInstalling() && !dirPart()}>
            <button type="button" class="gh1" onClick={() => void conectarGithub()}>
              <span class="gic"><Icon name="gh" size={20} /></span>
              <span class="gn">Conectar GitHub</span>
              <span class="gq">y elegir de tus repositorios</span>
              <Icon name="flecha" size={15} />
            </button>
          </Show>

          <Show when={ghInstalling()}>
            <div class="gh-inst" role="status">
              <span class="gic"><Filigrana name="github" size={22} rings={7} teje /></span>
              <div class="gh-inst-t">
                <b>Instalando GitHub CLI…</b>
                <span class="bar"><i class="crece" /></span>
              </div>
              <button type="button" class="ib" data-n="Cancelar" aria-label="Cancelar" onClick={() => void cancelarGithub()}>
                <Icon name="close" size={15} />
              </button>
            </div>
          </Show>

          <Show when={ghWaiting()}>
            <CodigoGithub onCopied={() => a.toast({ tone: 'info', title: 'Copiado' })} />
          </Show>
        </div>

        <div class="gz">
          <button
            type="button"
            onClick={() => {
              setQ('~/');
              setErr(null);
              setFalloClon(false);
              setCursor(0);
              enfocar();
            }}
          >
            <Icon name="folder" size={15} />Abrir una carpeta
          </button>
          <Show when={a.real}>
            <button
              type="button"
              data-pick-root="true"
              data-n="Dónde se guardan los proyectos nuevos"
              aria-label="Elegir carpeta de proyectos"
              onClick={() => void elegirRaizProyectos()}
            >
              <Icon name="raiz" size={15} /><span class="mono">{raizCorta()}</span>
            </button>
          </Show>
          <span class="grow" />
          <Show when={conexiones.github.account}>{(acc) => (
            <button
              type="button"
              data-n="GitHub conectado"
              onClick={() => { a.setModes('settings', 'github'); a.openTool('ajustes'); }}
            >
              <Icon name="gh" size={15} />{acc().login}
            </button>
          )}</Show>
        </div>
      </Show>
    </div>
  );
}
