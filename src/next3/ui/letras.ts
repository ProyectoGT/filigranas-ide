// La respuesta llega letra a letra y cada letra brilla un instante. El brillo es solo color de texto:
// usa resaltados del navegador, así que no toca el DOM del mensaje ni ilumina lo de alrededor.
import { createEffect, createSignal, on, onCleanup } from 'solid-js';

const NIVELES = 6;
const BRILLO_MS = 420;

const registro = (): HighlightRegistry | null => (typeof Highlight !== 'undefined' && CSS.highlights ? CSS.highlights : null);
const nivel = (r: HighlightRegistry, i: number): Highlight => {
  const clave = 'fil-letra-' + i;
  let h = r.get(clave);
  if (!h) { h = new Highlight(); r.set(clave, h); }
  return h;
};
const quieto = () => document.hidden
  || matchMedia('(prefers-reduced-motion: reduce)').matches
  || document.documentElement.matches('.calm, .calma');

/** Devuelve el texto visible en cada momento. Lo que ya había al montar se muestra entero. */
export function letraALetra(texto: () => string, caja: () => HTMLElement | undefined): () => string {
  const [n, setN] = createSignal(texto().length);
  const reg = registro();
  let llegadas: { t: number; k: number }[] = [];
  let mios: [Highlight, Range][] = [];
  let raf = 0;
  const apagar = () => { for (const [h, r] of mios) h.delete(r); mios = []; };

  function pintar(ahora: number) {
    apagar();
    llegadas = llegadas.filter(x => ahora - x.t < BRILLO_MS);
    const el = caja();
    if (!reg || !el?.isConnected || !llegadas.length) return;
    // De la última letra hacia atrás, cada tramo con el brillo de su edad.
    const nodos: Text[] = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) nodos.push(w.currentNode as Text);
    let i = nodos.length - 1, fin = nodos[i]?.length ?? 0;
    for (let j = llegadas.length - 1; j >= 0 && i >= 0; j--) {
      let k = llegadas[j].k;
      const h = nivel(reg, Math.min(NIVELES - 1, Math.floor(((ahora - llegadas[j].t) / BRILLO_MS) * NIVELES)));
      while (k > 0 && i >= 0) {
        const ini = Math.max(0, fin - k);
        if (fin > ini) { const r = document.createRange(); r.setStart(nodos[i], ini); r.setEnd(nodos[i], fin); h.add(r); mios.push([h, r]); }
        k -= fin - ini; fin = ini;
        if (!fin) { i--; fin = nodos[i]?.length ?? 0; }
      }
    }
  }

  function paso() {
    raf = 0;
    const total = texto().length, falta = total - n();
    const ahora = performance.now();
    if (falta > 0) {
      // Rápido, y más cuanto más texto espera: nunca se queda muy atrás.
      const k = quieto() ? falta : Math.max(2, Math.ceil(falta / 10));
      if (!quieto()) llegadas.push({ t: ahora, k });
      setN(n() + k);
    }
    pintar(ahora);
    if (n() < total || llegadas.length) raf = requestAnimationFrame(paso);
  }

  createEffect(on(texto, t => {
    if (t.length < n()) { llegadas = []; setN(t.length); }
    // Con la ventana oculta no hay fotogramas: el texto no espera.
    else if (quieto()) { setN(t.length); return; }
    if (!raf) raf = requestAnimationFrame(paso);
  }));
  onCleanup(() => { cancelAnimationFrame(raf); apagar(); });
  return () => texto().slice(0, n());
}
