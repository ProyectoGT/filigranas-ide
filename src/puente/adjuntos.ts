// Archivos reales del compositor, conservados en el borrador de cada sesión.
import type { ChatAttachment } from '../ipc';
import { adjuntarFicha } from './compositor.ts';

export type ArchivoAdjunto = { label: string; icon: string; kind: 'image' | 'file'; attachment: ChatAttachment; bytes: number; preview?: string };
const MAX_COUNT = 8, MAX_FILE = 10 * 1024 * 1024, MAX_TOTAL = 20 * 1024 * 1024;

export function validarAdjuntos(actuales: { bytes?: number; attachment?: unknown }[], archivos: { name: string; size: number; type: string }[]) {
  const previos = actuales.filter((c) => c.attachment);
  if (previos.length + archivos.length > MAX_COUNT) throw new Error('Puedes añadir hasta 8 adjuntos por mensaje.');
  for (const f of archivos) {
    if (f.size > MAX_FILE) throw new Error(`«${f.name}» supera los 10 MiB.`);
    if (f.type.startsWith('image/') && f.size > 5_000_000) throw new Error(`La imagen «${f.name}» supera los 5 MB.`);
    if (f.type.startsWith('image/') && !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(f.type)) throw new Error('Usa imágenes PNG, JPEG, WebP o GIF.');
  }
  if (previos.reduce((n, c) => n + (c.bytes ?? 0), 0) + archivos.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) throw new Error('Los adjuntos admiten 20 MiB en total.');
}

export function leerAdjunto(file: File): Promise<ArchivoAdjunto> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`No se pudo leer «${file.name}».`));
    reader.onabort = () => reject(new Error(`Se canceló la lectura de «${file.name}».`));
    reader.onload = () => {
      const url = String(reader.result), data = url.slice(url.indexOf(',') + 1);
      const imagen = file.type.startsWith('image/');
      resolve({ label: file.name, icon: 'file', kind: imagen ? 'image' : 'file', bytes: file.size, attachment: { kind: 'file', name: file.name, data }, preview: imagen ? url : undefined });
    };
    reader.readAsDataURL(file);
  });
}

export function montarAdjuntos() {
  let pendiente = Promise.resolve();
  const agregar = (sid: string, archivos: File[]) => {
    pendiente = pendiente.then(async () => {
      if (!S.sessions[sid]) return;
      const chips = S.chipsBy[sid] ?? [];
      validarAdjuntos(chips, archivos);
      const nuevos = await Promise.all(archivos.map(leerAdjunto));
      // El usuario puede cambiar de conversación mientras se leen los archivos.
      if (!S.sessions[sid]) return;
      validarAdjuntos(S.chipsBy[sid] ?? [], archivos);
      // Cada archivo deja su token en el cursor, uno tras otro.
      for (const ficha of nuevos) adjuntarFicha(sid, ficha, undefined, false);
      render();
      (S.chipsBy[sid] ?? []).forEach((c: { isNew?: boolean }) => { c.isNew = false; });
    }).catch((err) => toast(String(err instanceof Error ? err.message : err)));
  };
  const elegir = () => {
    const sid = S.session; if (!sid) return;
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; input.hidden = true;
    input.setAttribute('aria-label', 'Adjuntar archivos');
    input.addEventListener('change', () => { const files = Array.from(input.files ?? []); input.remove(); if (files.length) agregar(sid, files); }, { once: true });
    input.addEventListener('cancel', () => input.remove(), { once: true });
    document.body.append(input); input.click();
  };
  ACT.plusmenu = (el) => {
    const has = !!String(S.drafts[S.session] ?? '').trim();
    window.openMenu(el, [
      { l: 'Adjuntar archivo…', i: 'file', fn: elegir },
      { l: 'Referenciar con @', i: 'at', k: '@', fn: () => window.insertAtCaret('@') },
      { l: 'Comandos', i: 'slash', k: '/', fn: () => window.insertAtCaret('/') },
      { sep: true },
      { l: 'Mejorar prompt', i: 'needle', disabled: !has, why: has ? '' : 'Escribe un borrador primero', fn: () => window.improvePrompt() },
      // Solo escritura: los paneles de proyecto y de sistema viven en el menú de
      // sesión, la barra de estado y la paleta (src/puente/consolidacion.ts).
      { l: 'Anotar idea en la bandeja…', i: 'bookmark', fn: () => ACT.abrirBandejaIdeas?.(el) },
    ], { label: 'Añadir' });
  };
  document.addEventListener('paste', (ev) => {
    if (!(ev.target instanceof Element) || !ev.target.closest('#composer-box') || !S.session) return;
    const files = Array.from(ev.clipboardData?.files ?? []);
    if (!files.length) return;
    ev.preventDefault(); agregar(S.session, files);
  });
}
