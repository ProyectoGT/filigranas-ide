// Acciones secundarias de una sesión, las mismas en la barra lateral, la cabecera y cada panel.
import { createSignal } from 'solid-js';
import type { App } from '../store';
import type { Session } from '../types';
import type { Accion } from '../ui/Menu';
import { combo } from '../ui/WindowChrome';
import { requestSplitSession, type SplitDirection } from './chatSplits';

/** Dónde se está renombrando una sesión: en su fila o en la cabecera. */
export const [renombrando, setRenombrando] = createSignal<{ sid: string; en: 'lado' | 'cabecera' } | null>(null);
/** Sesión para la que se pidió un hilo nuevo; Workspace lo recoge y abre el formulario. */
export const [hiloPedido, setHiloPedido] = createSignal<string | null>(null);
/** La columna de contexto: Workspace la gobierna; la cabecera la pide y la refleja. */
export const [contextoAbierto, setContextoAbierto] = createSignal(false);
export const [alternancias, setAlternancias] = createSignal(0);
export const alternarContexto = () => setAlternancias(n => n + 1);

const abrir = async (a: App, s: Session) => { if (a.home() || a.sessionId() !== s.id) await a.openSession(s.id, s.projectId); };

export async function pedirHilo(a: App, s: Session) {
  await abrir(a, s);
  // Con una herramienta al lado no cabe la columna de contexto.
  const t = a.tool();
  if (t && t !== 'terminal') a.openTool(null);
  setHiloPedido(s.id);
}

export async function dividir(a: App, s: Session, dir: SplitDirection) {
  if (a.home()) await abrir(a, s);
  requestSplitSession(s.projectId, s.id, dir, true);
}

export function accionesSesion(a: App, s: Session, en: 'lado' | 'cabecera', partir?: (dir: SplitDirection) => void): Accion[] {
  const cortar = partir ?? ((dir: SplitDirection) => void dividir(a, s, dir));
  return [
    { icono: 'edit', nombre: 'Renombrar', hacer: () => setRenombrando({ sid: s.id, en }) },
    { icono: 'thread', nombre: 'Nuevo hilo', datos: { 'hilo-nuevo': s.id }, hacer: () => void pedirHilo(a, s) },
    { icono: 'split-row', nombre: 'Dividir al lado', datos: { split: 'row' }, hacer: () => cortar('row') },
    { icono: 'split-column', nombre: 'Dividir abajo', datos: { split: 'column' }, hacer: () => cortar('column') },
    { icono: 'flow', nombre: 'Ver en Flow', atajo: combo('1'), hacer: () => void abrir(a, s).then(() => a.openTool('flow')) },
    { icono: 'terminal', nombre: 'Terminal', atajo: '⌃`', hacer: () => void abrir(a, s).then(() => a.openTool('terminal')) },
  ];
}
