/**
 * H2 / SEC-01: utilidades estrictas de escape y validación de URLs para componentes SolidJS.
 * Ningún componente H2 escribe HTML sin sanitizar ni admite esquemas `javascript:` / `data:`.
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(input: unknown): string {
  return String(input ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function sanitizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // WHATWG interpreta /\ como //; los controles también pueden desaparecer
  // al navegar. Rechazarlos antes de aceptar rutas locales, incluso codificados.
  if (/[\\\u0000-\u001f\u007f]/.test(trimmed) || /%(?:0[0-9a-f]|1[0-9a-f]|5c|7f)/i.test(trimmed)) return null;
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (SAFE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeText(input: unknown, maxLen = 4096): string {
  const text = String(input ?? '').replace(/\0/g, '');
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}
