// El nombre de cada icono se dice en la línea de abajo, no en un globo encima.
// Un control lo declara con `data-n` y, si tiene atajo, con `data-k`.
import { createSignal } from 'solid-js';

export type Nombre = { n: string; k?: string };
const [dicho, setDicho] = createSignal<Nombre | null>(null, { equals: (a, b) => a?.n === b?.n && a?.k === b?.k });
export { dicho };
export const decir = (n: string, k?: string) => setDicho({ n, k });
export const callar = () => setDicho(null);

const leer = (el: Element | null) => {
  const x = el?.closest<HTMLElement>('[data-n]');
  if (x?.dataset.n) setDicho({ n: x.dataset.n, k: x.dataset.k });
  else callar();
};

/** Escucha ratón y teclado en toda la ventana. Devuelve la limpieza. */
export function escucharNombres(): () => void {
  const sobre = (e: PointerEvent) => { if (e.pointerType !== 'touch') leer(e.target as Element); };
  const foco = (e: FocusEvent) => { if ((e.target as Element).matches?.(':focus-visible')) leer(e.target as Element); };
  const fuera = () => callar();
  // Tras pulsar, el control puede haber cambiado de nombre o haber desaparecido.
  const pulsar = (e: MouseEvent) => { const el = e.target as Element; setTimeout(() => { if (!el.isConnected) callar(); else if (dicho()) leer(el); }); };
  document.addEventListener('pointerover', sobre);
  document.addEventListener('focusin', foco);
  document.addEventListener('focusout', fuera);
  document.addEventListener('click', pulsar);
  document.documentElement.addEventListener('pointerleave', fuera);
  return () => {
    document.removeEventListener('pointerover', sobre);
    document.removeEventListener('focusin', foco);
    document.removeEventListener('focusout', fuera);
    document.removeEventListener('click', pulsar);
    document.documentElement.removeEventListener('pointerleave', fuera);
    callar();
  };
}
