import type { Session } from '../../ipc';
import { engineLabel } from './sessionConfig';

/** Papeles con nombre propio en la app; sin papel, se dice el motor que responde. */
const PAPEL: Record<string, string> = {
  pm: 'Orquestador', architect: 'Planificador', senior: 'Programador', junior: 'Programador',
  auditor: 'Auditor', auditor2: 'Auditor', security: 'Auditor', verifier: 'Tester', documenter: 'Documentador',
};
export const nombreAgente = (s: Pick<Session, 'engine' | 'skillRole'> | undefined) => PAPEL[s?.skillRole ?? ''] ?? (s ? engineLabel(s.engine) : 'el agente');
