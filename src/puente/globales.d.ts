// Ámbito global del Artifact (public/contraluz/especimen.js).
//
// El guion del Artifact es un script clásico: sus `const` viven en el entorno
// léxico global y sus `function` son propiedades de `window`. El puente los lee
// por nombre y sustituye funciones y acciones sin editar el guion, así el
// marcado y el CSS siguen siendo los del Artifact.
/* eslint-disable @typescript-eslint/no-explicit-any */
export {};

declare global {
  /** Estado de la interfaz del Artifact. */
  const S: any;
  /** Acciones por `data-act`. Se pueden sustituir entradas. */
  const ACT: Record<string, (el: HTMLElement, e?: Event) => void>;
  const PROJECTS: any[];
  const PROVIDERS: Record<string, any>;
  const DEST_ORDER: string[];
  /** Destinos del rail: [id, icono, nombre, atajo]. Se mutan en el sitio. */
  const DESTS: [string, string, string, string][];
  /** Herramientas de la lente. */
  const TOOLS: Record<string, { n: string; i: string; d: string }>;
  const ARTIFACTS: any[];
  const FILES: Record<string, any>;
  const TIMELINE: any[];
  const RUN_STEPS: Record<string, string[]>;
  const MODE_RANK: Record<string, number>;
  const AGENT_LETTER: Record<string, string>;
  const ISO: string;
  const ICONS: Record<string, string>;
  const SET_CATS: [string, string, string][];
  const SET_INDEX: [string, string][];
  const ISO_SMALL: string;
  const BRAIN_OTHER: any[];
  const ATLAS_EDGES: [string, string][];
  const ATLAS_SECT: { k: string; n: string; a: number }[];
  const reduceMotion: () => boolean;
  const task: (id: string) => any;
  const plogo: (p: string, lg?: boolean) => string;
  function render(): void;
  function go(dest: string, opts?: Record<string, unknown>): void;
  function toast(text: string, opts?: Record<string, unknown>): void;
  function esc(s: unknown): string;
  function icon(nombre: string, clase?: string): string;
  const EGG: { sends: Record<string, number>; [k: string]: any };
  function applyTheme(): void;
  function effTheme(): 'light' | 'dark';
  function drawDesk(): void;
  /** Capa de efectos: `FX.on[evento]` reacciona a cada cambio de estado. */
  const FX: { on: Record<string, (d?: any) => void>; [k: string]: any };
  /** Nivel de movimiento: 0 calma o reducido, 1 sutil, 2 plena, 3 ceremonia. */
  function motionLevel(): number;
  function cue(nombre: string, opts?: Record<string, unknown>): void;
  const store: { get(k: string): any; set(k: string, v: unknown): void };
  const WEAVE: { key: string; fkey: string; [k: string]: any };

  interface Window {
    /** Funciones del Artifact que el puente sustituye. */
    [nombre: string]: any;
  }
}
