/**
 * Modelo puro de documento de bloques ordenados para el compositor multimodal (CH-01..02).
 * Conserva el orden visible exacto (texto -> imagen -> texto), saltos de línea y
 * valida capacidades del adaptador sin descartar ni mutar el borrador.
 */

import type { AdapterMultimodalCapabilities, MessageBlock } from './ipc.ts';

export type ComposerValidation =
  | { ok: true }
  | { ok: false; code: 'empty' | 'adapter_no_vision'; message: string };

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

/** Detecta imágenes por cabecera mágica base64 (PNG, JPEG, WebP, GIF) igual que el backend. */
function hasImageMagicBase64(data: string): boolean {
  const clean = data.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!clean) return false;
  return (
    clean.startsWith('iVBORw0KGgo') || // PNG
    clean.startsWith('/9j/') || // JPEG
    clean.startsWith('UklGR') || // WebP (RIFF)
    clean.startsWith('R0lGOD') // GIF
  );
}

export function isImageBlock(block: MessageBlock): boolean {
  if (block.kind !== 'file') return false;
  const data = typeof block.data === 'string' ? block.data.trim() : '';
  return hasImageMagicBase64(data) || IMAGE_EXT_RE.test(block.name.trim());
}

export function hasImageBlocks(blocks: readonly MessageBlock[]): boolean {
  return blocks.some(isImageBlock);
}

/**
 * Inserta un bloque (imagen, archivo, enlace o referencia) exactamente en la posición
 * `offset` del bloque de texto `blockIndex`, partiendo el texto en dos sin perder saltos de línea.
 */
export function insertBlockAtCaret(
  blocks: readonly MessageBlock[],
  blockIndex: number,
  offset: number,
  inserted: MessageBlock,
): MessageBlock[] {
  const list = blocks.map((b) => ({ ...b }));
  if (!Number.isInteger(blockIndex) || blockIndex < 0 || (list.length > 0 && blockIndex >= list.length) || !Number.isFinite(offset)) return list;
  if (list.length === 0) {
    return [inserted, { kind: 'text', text: '' }];
  }
  const idx = Math.max(0, Math.min(blockIndex, list.length - 1));
  const target = list[idx];
  if (target.kind !== 'text') {
    list.splice(idx + 1, 0, inserted, { kind: 'text', text: '' });
    return list;
  }
  const pos = Math.max(0, Math.min(offset, target.text.length));
  const before = target.text.slice(0, pos);
  const after = target.text.slice(pos);
  const replacement: MessageBlock[] = [];
  if (before.length > 0) replacement.push({ kind: 'text', text: before });
  replacement.push(inserted);
  replacement.push({ kind: 'text', text: after });
  list.splice(idx, 1, ...replacement);
  return list;
}

export function removeBlock(blocks: readonly MessageBlock[], index: number): MessageBlock[] {
  if (!Number.isInteger(index) || index < 0 || index >= blocks.length) return blocks.map((b) => ({ ...b }));
  const next = blocks.filter((_, i) => i !== index).map((b) => ({ ...b }));
  // Fusionar bloques de texto que quedaron contiguos tras borrar un bloque intermedio.
  const merged: MessageBlock[] = [];
  for (const b of next) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === 'text' && b.kind === 'text') {
      prev.text += b.text;
    } else {
      merged.push(b);
    }
  }
  return merged;
}

export function moveBlock(blocks: readonly MessageBlock[], from: number, to: number): MessageBlock[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= blocks.length || to < 0 || to >= blocks.length || from === to) {
    return blocks.map((b) => ({ ...b }));
  }
  const next = blocks.map((b) => ({ ...b }));
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Limpia bloques de texto totalmente vacíos para envío, preservando saltos de línea reales. */
export function compactBlocksForSend(blocks: readonly MessageBlock[]): MessageBlock[] {
  return blocks.filter((b) => (b.kind === 'text' ? b.text.length > 0 : true));
}

export function validateBlocksForAdapter(
  blocks: readonly MessageBlock[],
  caps: AdapterMultimodalCapabilities,
): ComposerValidation {
  const effective = compactBlocksForSend(blocks);
  if (effective.length === 0) {
    return { ok: false, code: 'empty', message: 'Escribe un mensaje o adjunta un bloque antes de enviar.' };
  }
  if (hasImageBlocks(effective) && !caps.vision) {
    return {
      ok: false,
      code: 'adapter_no_vision',
      message: 'El adaptador actual no admite imágenes; elige un modelo compatible o retira la imagen sin perder tu borrador.',
    };
  }
  return { ok: true };
}
