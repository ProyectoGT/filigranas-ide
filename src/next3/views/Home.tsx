// Inicio: portada sobria de todo lo que pasa. Sin métricas: proyectos, decisiones, actividad y sesiones.
import { For, Show } from 'solid-js';
import type { App } from '../store';
import { Glyph } from '../ui/Glyph';
import { CIcon } from '../ui/Icon';
import { Mark } from './Sidebar';

const ago = (t: number) => { const m = Math.max(1, Math.round((Date.now() - t) / 6e4)); return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

export function Home(p: { app: App }) {
  const a = p.app;
  const now = new Date(), h = now.getHours();
  const greet = h < 7 || h >= 21 ? 'Buenas noches' : h < 14 ? 'Buenos días' : 'Buenas tardes';
  const live = () => a.w.agents.filter(g => g.state === 'running');
  const recent = () => [...a.w.sessions].sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 7);
  const proj = (id?: string) => a.w.projects.find(x => x.id === id);
  const open = (x: any) => { if (x.kind === 'proposal') { a.setProject(x.projectId); a.openTool('brain'); } else a.openSession(x.sessionId); };
  return (
    <div class="home">
      <header class="home-head">
        <p class="dateline">{now.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1>{greet}.</h1>
        <p class="lede">{live().length} agentes trabajando · {a.attention().length ? a.attention().length + ' cosas esperan tu decisión' : 'nada espera tu decisión'}.</p>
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
          <h3>Ahora</h3>
          <For each={live()} fallback={<p class="quiet">Nadie trabajando.</p>}>{g => <div class="hrow"><Mark state="running" /><b>{g.name}</b><em>{g.task ?? g.role}</em></div>}</For>
        </section>
        <section>
          <h3>Sesiones recientes</h3>
          <For each={recent()}>{s => (
            <button class="hrow" onClick={() => a.openSession(s.id)}><Mark state={s.state} /><b>{s.parentId ? <><CIcon name="thread" size={11} /> </> : null}{s.title}</b><em>{proj(s.projectId)?.name} · {s.agent} · {ago(s.updatedAt)}</em><Show when={s.unread}><span class="unread">{s.unread}</span></Show></button>
          )}</For>
        </section>
      </div>
    </div>
  );
}
