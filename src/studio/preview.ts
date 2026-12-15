import type { StudioArtifactPreview } from '../ipc.ts';

export const FORBIDDEN_SANDBOX_TOKENS = [
  'allow-same-origin',
  'allow-top-navigation',
  'allow-top-navigation-by-user-activation',
  'allow-popups',
  'allow-forms',
  'allow-modals',
  'allow-pointer-lock',
] as const;

export type IsolatedIframeProps = {
  sandbox: '' | 'allow-scripts';
  srcDoc: string;
  referrerPolicy: 'no-referrer';
};

/** Directivas de una CSP como las aplica el navegador: la primera aparición de cada nombre gana. */
function cspDirectives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const raw of csp.split(';')) {
    const [name, ...values] = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (name && !out.has(name)) out.set(name, values);
  }
  return out;
}

/** `'none'` sólo bloquea si va solo: con otras fuentes el navegador lo ignora. */
const onlyNone = (values: string[] | undefined) => values?.length === 1 && values[0] === "'none'";

/**
 * Valida en el cliente que la política devuelta por Studio cumple T26 antes de montar el iframe:
 * nunca `allow-same-origin`, siempre `default-src 'none'` y `connect-src 'none'`, y SHA-256 verificado.
 */
export function buildIsolatedIframeProps(payload: StudioArtifactPreview): IsolatedIframeProps {
  if (!payload.verifiedSha256) {
    throw new Error('La preview de Studio no tiene verificación SHA-256 confirmada.');
  }
  const { preview } = payload;
  const tokens = preview.iframeSandbox
    .split(/\s+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  for (const token of tokens) {
    if ((FORBIDDEN_SANDBOX_TOKENS as readonly string[]).includes(token)) {
      throw new Error(`Atributo sandbox prohibido en preview aislada de Studio: ${token}`);
    }
    if (token !== 'allow-scripts') {
      throw new Error(`Atributo sandbox no autorizado en Studio: ${token}`);
    }
  }
  if (tokens.includes('allow-scripts') && preview.renderMode !== 'html_interactive') {
    throw new Error(`El modo de render '${preview.renderMode}' no puede pedir allow-scripts.`);
  }
  const csp = cspDirectives(preview.csp);
  if (!onlyNone(csp.get('default-src')) || !onlyNone(csp.get('connect-src'))) {
    throw new Error('CSP insuficiente para preview aislada de Studio.');
  }
  if (typeof preview.htmlDocument !== 'string' || !preview.htmlDocument) {
    throw new Error(`El modo de render '${preview.renderMode}' no produce documento iframe.`);
  }
  return {
    sandbox: tokens.includes('allow-scripts') ? 'allow-scripts' : '',
    srcDoc: preview.htmlDocument,
    referrerPolicy: 'no-referrer',
  };
}
