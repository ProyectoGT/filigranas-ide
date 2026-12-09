// Inicio: portada sobria de todo lo que pasa. Sin métricas: proyectos, decisiones, actividad y sesiones.
import { For, Show, createSignal } from 'solid-js';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import { Glyph } from '../ui/Glyph';
import { CIcon } from '../ui/Icon';
import { Mark } from './Sidebar';
import { engineLabel } from '../data/sessionConfig';

const ago = (t: number) => { const m = Math.max(1, Math.round((Date.now() - t) / 6e4)); return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

export function Home(p: { app: App }) {
  const a = p.app;
  const now = new Date(), h = now.getHours();
  const greet = h < 7 || h >= 21 ? 'Buenas noches' : h < 14 ? 'Buenos días' : 'Buenas tardes';
  const live = () => a.w.agents.filter(g => g.state === 'running');
  const recent = () => [...a.w.sessions].sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 7);
  const proj = (id?: string) => a.w.projects.find(x => x.id === id);
  const [idea, setIdea] = createSignal('');
  const open = (x: any) => { if (x.open) x.open(); else if (x.kind === 'proposal') { a.setProject(x.projectId); a.openTool('brain'); } else a.openSession(x.sessionId); };
  return (
    <div class="home">
      <header class="home-head">
        <p class="dateline">{now.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1>{greet}.</h1>
        <p class="lede">{live().length === 0 ? 'Ningún agente trabajando' : live().length === 1 ? '1 agente trabajando' : live().length + ' agentes trabajando'} · {a.attention().length ? (a.attention().length === 1 ? '1 cosa espera' : a.attention().length + ' cosas esperan') + ' tu decisión' : 'nada espera tu decisión'}.</p>
      </header>
      <section class="home-projects">
        <For each={a.w.projects}>{pr => {
          const busy = () => a.w.sessions.some(s => s.projectId === pr.id && s.state === 'running');
          return <button class="hp" onClick={() => a.setProject(pr.id)}><Glyph seed={pr.seed} hue={pr.hue} live={busy()} rings={9} /><b>{pr.name}</b><span class="mono">{pr.branch}</span></button>;
        }}</For>
      </section>
      <div class="home-cols">
        <section>
          <h3>Te esperan</h3>
          <For each={a.attention()} fallback={<p class="quiet">Todo en orden.</p>}>{x => (
            <button class="hrow" onClick={() => open(x)}><span class={'dot ' + x.kind} /><b>{x.title}</b><em>{x.detail}</em></button>
          )}</For>
          <Show when={a.real}>
            <h3>Ideas</h3>
            <form class="hrow idea-new" onSubmit={e => { e.preventDefault(); const t = idea().trim(); if (t) { void appActions.createInboxIdea(t); setIdea(''); } }}>
              <input aria-label="Nueva idea" placeholder="Anota una idea para este proyecto…" value={idea()} onInput={e => setIdea(e.currentTarget.value)} />
            </form>
            <For each={appState.inboxItems.filter(i => i.status === 'open' && !i.taskId).slice(0, 6)}>{i => (
              <div class="hrow"><span class="dot idea" /><b>{i.title}</b><button class="btn quiet" onClick={() => void appActions.promoteInboxIdea(i.id)}>Convertir en tarea</button></div>
            )}</For>
          </Show>
          <h3>Ahora</h3>
          <For each={live()} fallback={<p class="quiet">Nadie trabajando.</p>}>{g => <div class="hrow"><Mark state="running" /><b>{g.name}</b><em>{g.task ?? g.role}</em></div>}</For>
        </section>
        <section>
          <h3>Sesiones recientes</h3>
          <For each={recent()} fallback={<p class="quiet">Todavía no hay sesiones en este proyecto.</p>}>{s => (
            <button class="hrow" onClick={() => a.openSession(s.id)}><Mark state={s.state} /><b>{s.parentId ? <><CIcon name="thread" size={11} /> </> : null}{s.title}</b><em>{proj(s.projectId)?.name} · {engineLabel(s.agent)} · {ago(s.updatedAt)}</em><Show when={s.unread}><span class="unread">{s.unread}</span></Show></button>
          )}</For>
        </section>
      </div>
    </div>
  );
}
