// Menú de acciones secundarias: tres puntos o clic derecho. Uno abierto a la vez, siempre dentro de la ventana.
import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { callar } from './nombres';
import { Icon, IconoDe } from './Icon';

export type Accion = { icono: string; nombre: string; atajo?: string; datos?: Record<string, string>; desactivada?: boolean; peligro?: boolean; hacer: () => void };
type Abierto = { x: number; y: number; acciones: Accion[]; de: HTMLElement | null };
const [abierto, setAbierto] = createSignal<Abierto | null>(null);

export const cerrarMenu = () => setAbierto(null);
/** Abre junto a un botón; si ya era el suyo, lo cierra. */
export function menuDe(boton: HTMLElement, acciones: Accion[]) {
  if (abierto()?.de === boton) return cerrarMenu();
  const r = boton.getBoundingClientRect();
  setAbierto({ x: r.right, y: r.bottom + 4, acciones, de: boton });
}
export function menuEn(e: MouseEvent, acciones: Accion[]) {
  e.preventDefault();
  setAbierto({ x: e.clientX, y: e.clientY, acciones, de: null });
}
export const menuAbiertoPor = (boton: HTMLElement | undefined) => !!boton && abierto()?.de === boton;

/** Los tres puntos. `clave` identifica el botón en pruebas y estilos. */
export function Mas(p: { acciones: () => Accion[]; nombre?: string; clave?: string; class?: string }) {
  let b!: HTMLButtonElement;
  return (
    <button ref={b} type="button" class={'ib ' + (p.class ?? '')} classList={{ on: menuAbiertoPor(b) }} data-mas={p.clave ?? ''} data-n={p.nombre ?? 'Más acciones'}
      aria-label={p.nombre ?? 'Más acciones'} aria-haspopup="menu" aria-expanded={menuAbiertoPor(b)}
      onClick={e => { e.stopPropagation(); menuDe(b, p.acciones()); }}><Icon name="more" size={16} /></button>
  );
}

/** Se monta una sola vez en el escritorio. */
export function MenuFlotante() {
  let caja: HTMLDivElement | undefined;
  createEffect(() => {
    const m = abierto();
    if (!m) return;
    queueMicrotask(() => {
      if (!caja) return;
      const r = caja.getBoundingClientRect();
      const x = m.de ? m.x - r.width : m.x;
      caja.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
      caja.style.top = Math.max(8, m.y + r.height > innerHeight - 8 ? Math.min(m.y, innerHeight) - r.height - (m.de ? 36 : 0) : m.y) + 'px';
      caja.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    });
    const fuera = (e: Event) => { if (!caja?.contains(e.target as Node) && !m.de?.contains(e.target as Node)) cerrarMenu(); };
    const tecla = (e: KeyboardEvent) => {
      const l = [...(caja?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const i = l.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cerrarMenu(); m.de?.focus(); }
      else if (e.key === 'Tab') { cerrarMenu(); m.de?.focus({ preventScroll: true }); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); l[(i + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length]?.focus(); }
    };
    addEventListener('pointerdown', fuera, true); addEventListener('keydown', tecla, true); addEventListener('resize', cerrarMenu); addEventListener('blur', cerrarMenu);
    onCleanup(() => { removeEventListener('pointerdown', fuera, true); removeEventListener('keydown', tecla, true); removeEventListener('resize', cerrarMenu); removeEventListener('blur', cerrarMenu); });
  });
  onCleanup(cerrarMenu);
  return (
    <Show when={abierto()}>{m => (
      <Portal>
        <div ref={caja} class="menu-f" role="menu">
          <For each={m().acciones}>{x => (
            <button type="button" role="menuitem" classList={{ peligro: x.peligro }} disabled={x.desactivada} {...Object.fromEntries(Object.entries(x.datos ?? {}).map(([k, v]) => ['data-' + k, v]))}
              onClick={() => { cerrarMenu(); callar(); x.hacer(); }}><IconoDe name={x.icono} size={15} /><span>{x.nombre}</span><Show when={x.atajo}><kbd>{x.atajo}</kbd></Show></button>
          )}</For>
        </div>
      </Portal>
    )}</Show>
  );
}
