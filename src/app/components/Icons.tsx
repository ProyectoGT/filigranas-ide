// Iconografía monocroma de Contraluz VI (trazo 1.5px, sin colores decorativos).
import type { Component } from 'solid-js';

export type IconName =
  | 'home'
  | 'workbench'
  | 'activity'
  | 'brain'
  | 'settings'
  | 'terminal'
  | 'search'
  | 'focus'
  | 'splitRow'
  | 'splitCol'
  | 'plus'
  | 'send'
  | 'stop'
  | 'paperclip'
  | 'branch'
  | 'folder'
  | 'file'
  | 'diff'
  | 'studio'
  | 'spec'
  | 'close'
  | 'check'
  | 'shield'
  | 'pulse'
  | 'spark';

const PATHS: Record<IconName, string> = {
  home: 'M3 9.5 10 4l7 5.5V17a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1V9.5Z',
  workbench: 'M3 4.5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM8 4.5v11',
  activity: 'M3 10h3l2-5 4 10 2-5h3',
  brain: 'M10 3.5a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0V7A3.5 3.5 0 0 0 10 3.5Zm-3.5 4.5H4.5M15.5 8h-2M6.5 12h-2M15.5 12h-2',
  settings: 'M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm0-3.5v2m0 10v2m7-7h-2M5 10H3m11.95-4.95-1.4 1.4M6.45 13.55l-1.4 1.4m0-9.9 1.4 1.4m7.1 7.1 1.4 1.4',
  terminal: 'M4 6l4 4-4 4m6 0h6',
  search: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4Zm4 9 3.5 3.5',
  focus: 'M4 8V4h4m8 4V4h-4M4 12v4h4m8-4v4h-4',
  splitRow: 'M3 4h14v12H3V4Zm7 0v12',
  splitCol: 'M3 4h14v12H3V4Zm0 6h14',
  plus: 'M10 4v12M4 10h12',
  send: 'M4 10h12m-5-5 5 5-5 5',
  stop: 'M6 6h8v8H6V6Z',
  paperclip: 'M13.5 6.5 7.75 12.25a2 2 0 1 0 2.83 2.83l6-6a3.5 3.5 0 1 0-4.95-4.95l-6.5 6.5',
  branch: 'M6 4v12m0-8a3 3 0 0 0 3 3h2a3 3 0 0 0 3-3V4m-8 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm8 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
  folder: 'M3 5.5A1.5 1.5 0 0 1 4.5 4H8l1.5 2h6A1.5 1.5 0 0 1 17 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5v-9Z',
  file: 'M5 3.5h6.5L15 7v9.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z',
  diff: 'M6 5v10M4 7h4m-4 6h4m4-7 4 4-4 4',
  studio: 'M3 4.5h14v11H3v-11Zm3 3h4v5H6v-5Zm6 0h2v5h-2v-5Z',
  spec: 'M5 4h10v12H5V4Zm2.5 3h5m-5 3h5m-5 3h3',
  close: 'M5 5l10 10M15 5 5 15',
  check: 'M4.5 10.5 8 14l7.5-8',
  shield: 'M10 3 4.5 5.5v4.5c0 3.5 2.4 6 5.5 7 3.1-1 5.5-3.5 5.5-7V5.5L10 3Z',
  pulse: 'M2.5 10h3.5l2-5.5 3.5 11 2-5.5h4',
  spark: 'M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6L10 3Z',
};

export const Icon: Component<{ name: IconName; size?: number; class?: string }> = (props) => (
  <svg
    class={`i ${props.class ?? ''}`}
    width={props.size ?? 16}
    height={props.size ?? 16}
    viewBox="0 0 20 20"
    aria-hidden="true"
  >
    <path d={PATHS[props.name]} />
  </svg>
);
