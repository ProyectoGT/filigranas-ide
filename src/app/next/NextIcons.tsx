// Iconografía exacta de Filigranas Next (trazo 1.5, viewBox 0 0 20 20).
import type { Component } from 'solid-js';

export const NEXT_ICON_PATHS = {
  side: 'M3.5 4.5h13v11h-13zM8 4.5v11',
  search: 'M9 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM16 16l-3.4-3.4',
  focus: 'M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4',
  send: 'M10 15.5V5M5.5 9.5 10 5l4.5 4.5',
  stop: 'M6.5 6.5h7v7h-7z',
  plus: 'M10 4.5v11M4.5 10h11',
  close: 'M5.5 5.5l9 9M14.5 5.5l-9 9',
  shield: 'M10 3.5 15.5 5.5v4.2c0 3.3-2.3 5.7-5.5 6.8-3.2-1.1-5.5-3.5-5.5-6.8V5.5z',
  alert: 'M10 4 16.5 15.5h-13zM10 9v3M10 13.8v.2',
  check: 'M5 10.5 8.5 14 15 6.5',
  read: 'M5 3.5h7l3 3v10H5zM12 3.5v3h3',
  edit: 'M4.5 15.5h3l8-8-3-3-8 8zM11 6l3 3',
  run: 'M7 5.5v9l7.5-4.5z',
  browse: 'M10 16.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM3.5 10h13M10 3.5c2 2 2 11 0 13M10 3.5c-2 2-2 11 0 13',
  pm: 'M5 5.5h10M5 10h10M5 14.5h6M15 14.5c0 1-1 1.5-1.5 1.5',
  jev: 'M10 3.5 15.5 5.5v4.2c0 3.3-2.3 5.7-5.5 6.8-3.2-1.1-5.5-3.5-5.5-6.8V5.5zM8 10l1.5 1.5L12.5 8',
  workspace: 'M3.5 5.5h5l1.5 1.5h6.5v8.5h-13zM7 11h6',
  brain: 'M10 4.5c-3 0-5 2-5 4.5 0 3 2.5 4 2.5 6.5h5c0-2.5 2.5-3.5 2.5-6.5 0-2.5-2-4.5-5-4.5zM8 17h4',
  flow: 'M5 5.5a1.5 1.5 0 1 0 0-.01M15 14.5a1.5 1.5 0 1 0 0-.01M6.5 5.5c6 0 1 9 7 9',
  entrega: 'M4 7.5 10 4l6 3.5v6L10 17l-6-3.5zM4 7.5 10 11l6-3.5M10 11v6',
  studio: 'M4.5 15.5c2-1 3-4 5-6s4.5-3.5 6-5c-1 2-2.5 4.5-4.5 6.5s-5 3-6.5 4.5zM4.5 15.5l1 .5',
  equipo: 'M7.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 16c.5-2.5 2.3-4 4.5-4s4 1.5 4.5 4M13.5 8.5a2 2 0 1 0 0-4M14 12c1.6.3 2.7 1.6 3 3.5',
  contenedores: 'M3.5 6.5h13v8h-13zM7.5 6.5v8M11.5 6.5v8M5 4.5h10',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  theme: 'M10 16.5a6.5 6.5 0 0 0 0-13z M10 16.5a6.5 6.5 0 0 1 0-13',
  branch: 'M6 4v8M6 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM14 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM14 8c0 3-8 2-8 4',
  terminal: 'M4.5 6.5 8 10l-3.5 3.5M10 13.5h5.5',
  settings: 'M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM10 3.5v2M10 14.5v2M3.5 10h2M14.5 10h2M5.4 5.4l1.4 1.4M13.2 13.2l1.4 1.4M14.6 5.4l-1.4 1.4M6.8 13.2l-1.4 1.4',
  paperclip: 'M13.5 6.5 8 12a2 2 0 0 0 2.8 2.8l5.2-5.2a3.5 3.5 0 0 0-5-5L5.5 10a5 5 0 0 0 7 7l4.5-4.5',
  expand: 'M12 4.5h3.5V8M8 15.5H4.5V12M15.5 4.5 11 9M4.5 15.5 9 11',
  cloud: 'M6.5 15h7.5a3 3 0 0 0 .4-6 4.5 4.5 0 0 0-8.6-1A3.2 3.2 0 0 0 6.5 15z',
} as const;

export type NextIconName = keyof typeof NEXT_ICON_PATHS;

export const NextIcon: Component<{ name: NextIconName; size?: number; class?: string }> = (props) => (
  <svg
    class={`ico ${props.class ?? ''}`}
    width={props.size ?? 18}
    height={props.size ?? 18}
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={NEXT_ICON_PATHS[props.name] ?? NEXT_ICON_PATHS.more} />
  </svg>
);
