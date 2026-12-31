// Sonido táctil: un clic corto al pulsar un control y un aviso de dos notas al aparecer una notificación.
// Sintetizado con Web Audio: sin archivos ni red. Con el ajuste apagado no se crea ningún contexto de audio.
import { createEffect, createRoot, on } from 'solid-js';

type Nota = { hz: number; at: number; dur: number; gain: number };
const CLIC: Nota[] = [{ hz: 1650, at: 0, dur: 0.028, gain: 0.035 }];
const AVISO: Nota[] = [{ hz: 660, at: 0, dur: 0.12, gain: 0.045 }, { hz: 880, at: 0.09, dur: 0.16, gain: 0.045 }];
const ALERTA: Nota[] = [{ hz: 520, at: 0, dur: 0.14, gain: 0.05 }, { hz: 390, at: 0.11, dur: 0.2, gain: 0.05 }];
const CONTROL = 'button, a[href], select, summary, [role="button"], [role="tab"], [role="menuitem"], input[type="checkbox"], input[type="radio"]';

let ctx: AudioContext | null = null;
function tocar(notas: Nota[]) {
  try {
    if (typeof AudioContext === 'undefined') return;
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    for (const n of notas) {
      const osc = ctx.createOscillator(), vol = ctx.createGain(), t = ctx.currentTime + n.at;
      osc.frequency.value = n.hz;
      vol.gain.setValueAtTime(n.gain, t);
      vol.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);
      osc.connect(vol).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + n.dur);
    }
  } catch { /* sin salida de audio la interfaz sigue igual */ }
}

export type AvisoSonoro = { id: string; error: boolean };

/** Escucha clics en controles y avisos nuevos mientras `activo()`; devuelve cómo retirarlo. */
export function instalarSonido(activo: () => boolean, ultimoAviso: () => AvisoSonoro | null, doc: Document = document): () => void {
  const clic = (e: Event) => {
    if (activo() && (e.target as Element | null)?.closest?.(CONTROL)) tocar(CLIC);
  };
  doc.addEventListener('click', clic, true);
  const soltar = createRoot(dispose => {
    createEffect(on(() => ultimoAviso()?.id, (id, previo) => {
      if (id && id !== previo && activo()) tocar(ultimoAviso()?.error ? ALERTA : AVISO);
    }, { defer: true }));
    return dispose;
  });
  return () => { doc.removeEventListener('click', clic, true); soltar(); };
}
