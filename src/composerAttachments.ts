// Validación y lectura de archivos adjuntos del compositor (límites del núcleo).
import type { ChatAttachment } from './ipc';

export interface ArchivoAdjunto {
  label: string;
  icon: string;
  kind: 'image' | 'file';
  attachment: ChatAttachment;
  bytes: number;
  preview?: string;
  ref?: number;
  isNew?: boolean;
}

export const MAX_ATTACHMENT_COUNT = 8;
export const MAX_ATTACHMENT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_IMAGE_BYTES = 5_000_000;
export const MAX_ATTACHMENT_TOTAL_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function validarAdjuntos(
  actuales: { bytes?: number; attachment?: unknown }[],
  archivos: { name: string; size: number; type: string }[],
): void {
  const previos = actuales.filter((c) => c.attachment);
  if (previos.length + archivos.length > MAX_ATTACHMENT_COUNT) {
    throw new Error('Puedes añadir hasta 8 adjuntos por mensaje.');
  }
  for (const f of archivos) {
    if (f.size > MAX_ATTACHMENT_FILE_BYTES) {
      throw new Error(`«${f.name}» supera los 10 MiB.`);
    }
    if (f.type.startsWith('image/') && f.size > MAX_ATTACHMENT_IMAGE_BYTES) {
      throw new Error(`La imagen «${f.name}» supera los 5 MB.`);
    }
    if (f.type.startsWith('image/') && !ALLOWED_IMAGE_MIME.has(f.type)) {
      throw new Error('Usa imágenes PNG, JPEG, WebP o GIF.');
    }
  }
  const totalBytes =
    previos.reduce((n, c) => n + (c.bytes ?? 0), 0) +
    archivos.reduce((n, f) => n + f.size, 0);
  if (totalBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
    throw new Error('Los adjuntos admiten 20 MiB en total.');
  }
}

export function leerAdjunto(file: File): Promise<ArchivoAdjunto> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`No se pudo leer «${file.name}».`));
    reader.onabort = () => reject(new Error(`Se canceló la lectura de «${file.name}».`));
    reader.onload = () => {
      const url = String(reader.result);
      const data = url.slice(url.indexOf(',') + 1);
      const imagen = file.type.startsWith('image/');
      resolve({
        label: file.name,
        icon: 'file',
        kind: imagen ? 'image' : 'file',
        bytes: file.size,
        attachment: { kind: 'file', name: file.name, data },
        preview: imagen ? url : undefined,
      });
    };
    reader.readAsDataURL(file);
  });
}
