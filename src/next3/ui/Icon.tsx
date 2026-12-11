// Iconografía propia: trazo 1.25, extremos redondeados, un remate curvo
// (la «filigrana») en los glifos de módulo.
const P: Record<string, string> = {
  "inicio": "M4 16.5V9.2L10 4l6 5.2v7.3M8 16.5V13a2 2 0 0 1 4 0v3.5M3 16.5h14",
  "graph": "M5 4a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM15 3.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM10 8.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM15 13a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM5.5 14a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM6.1 6.6l2.8 2.8M11 9l3-3.2M11.2 11l2.6 2.6M8.9 11.1l-2.6 3.2",
  "canvas": "M3.5 5.5a2 2 0 0 1 2-2h3v5h-5zM11.5 11.5h5v3a2 2 0 0 1-2 2h-3zM6 8.5V11a3 3 0 0 0 3 3h2.5M14 3.5v.01M16.5 6v.01",
  "library": "M4 4v12.5M7 4v12.5M10.2 5.2l3.6 11M3 16.5h14M4 7h3",
  "ajustes": "M3.5 6H10M14 6h2.5M3.5 14H6M10 14h6.5M12 4v4M8 12v4",
  "image": "M3.5 6A2.5 2.5 0 0 1 6 3.5h8A2.5 2.5 0 0 1 16.5 6v8a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 14zM4 14.5l3.8-3.8a1 1 0 0 1 1.4 0l5.8 5.8M12.5 7a1 1 0 1 1 0 2 1 1 0 0 1 0-2z",
  "doc": "M5.5 3.5h6l3 3V15a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 15V5a1.5 1.5 0 0 1 1.5-1.5zM11.5 3.5v3h3M7 10.5h5M7 13h3",
  "code": "M7.5 6 3.5 10l4 4M12.5 6l4 4-4 4M11 4.5 9 15.5",
  "clip": "M15 9.5l-5.3 5.3a3.2 3.2 0 0 1-4.5-4.5l6.1-6.1a2.1 2.1 0 0 1 3 3l-6 6a1 1 0 0 1-1.4-1.4l5.4-5.4",
  "expand": "M12 3.5h4.5V8M8 16.5H3.5V12M16.5 3.5l-5 5M3.5 16.5l5-5",
  "chat": "M10 4c3.6 0 6.5 2.4 6.5 5.5S13.6 15 10 15c-.9 0-1.7-.1-2.5-.4L4 16l1-2.9C4 12.1 3.5 10.9 3.5 9.5 3.5 6.4 6.4 4 10 4zM7.3 9.5h.4M9.8 9.5h.4M12.3 9.5h.4",
  "bell": "M6 13.5V9a4 4 0 0 1 8 0v4.5l1.5 1.5h-11zM8.5 17.5h3M10 3v2",
  "play": "M7 4.8v10.4a.8.8 0 0 0 1.2.7l8.3-5.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8z",
  "terminal": "M3.5 6A2.5 2.5 0 0 1 6 3.5h8A2.5 2.5 0 0 1 16.5 6v8a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 14zM6.5 8 9 10l-2.5 2M10.5 12.5h3",
  "undo": "M7.5 5 4 8.5 7.5 12M4 8.5h7.5a4 4 0 0 1 0 8H9",
  "link": "M9 6.5H6.5a3.5 3.5 0 0 0 0 7H9M11 6.5h2.5a3.5 3.5 0 0 1 0 7H11M7.5 10h5",
  "sparkle": "M9 3c.5 3 2 4.5 5 5-3 .5-4.5 2-5 5-.5-3-2-4.5-5-5 3-.5 4.5-2 5-5zM15 12.5c.2 1.2.8 1.8 2 2-1.2.2-1.8.8-2 2-.2-1.2-.8-1.8-2-2 1.2-.2 1.8-.8 2-2z",
  "device": "M6.5 3h7A1.5 1.5 0 0 1 15 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 5 15.5v-11A1.5 1.5 0 0 1 6.5 3zM9 14.5h2",
  "chevron": "M6.5 8.5 10 12l3.5-3.5",
  "side": "M3.5 6A2.5 2.5 0 0 1 6 3.5h8A2.5 2.5 0 0 1 16.5 6v8a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 14zM8 3.5v13M5.3 7h.9M5.3 9.5h.9",
  "search": "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM13.5 13.5 17 17M6.7 7.8A2.6 2.6 0 0 1 8.8 5.8",
  "focus": "M3.5 7.5v-2a2 2 0 0 1 2-2h2M12.5 3.5h2a2 2 0 0 1 2 2v2M16.5 12.5v2a2 2 0 0 1-2 2h-2M7.5 16.5h-2a2 2 0 0 1-2-2v-2M10 9a1 1 0 1 1 0 2 1 1 0 0 1 0-2z",
  "send": "M16.5 3.5 3.5 9l5 2 2 5zM8.5 11 12 7.5",
  "stop": "M7 6h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z",
  "plus": "M10 4.5v11M4.5 10h11",
  "close": "M6 6l8 8M14 6l-8 8",
  "shield": "M10 3 16 5.2v4.5c0 3.4-2.5 5.9-6 7.3-3.5-1.4-6-3.9-6-7.3V5.2zM10 7v6",
  "alert": "M8.7 4.2a1.5 1.5 0 0 1 2.6 0l5.6 9.8a1.5 1.5 0 0 1-1.3 2.3H4.4a1.5 1.5 0 0 1-1.3-2.3zM10 8.5v3M10 13.8v.4",
  "check": "M4.5 10.5 8 14l7.5-8",
  "read": "M10 6C8 4.5 5.5 4.2 3.5 4.7v10.5c2-.5 4.5-.2 6.5 1.3 2-1.5 4.5-1.8 6.5-1.3V4.7C14.5 4.2 12 4.5 10 6zM10 6v10.5",
  "edit": "M12.5 4.5l3 3L7 16H4v-3zM11 6l3 3",
  "run": "M11 3 5 11h4.5L9 17l6-8h-4.5z",
  "browse": "M10 16.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM12.8 7.2l-1.6 4-4 1.6 1.6-4z",
  "pm": "M7 4.5H5.5v12h9v-12H13M7.5 3h5v3h-5zM7.5 10.5 9 12l3.5-3.5M7.5 14.5h5",
  "jev": "M10 3 16 5.2v4.5c0 3.4-2.5 5.9-6 7.3-3.5-1.4-6-3.9-6-7.3V5.2zM7.5 10l2 2 3.5-4",
  "workspace": "M10 3.5 17 7l-7 3.5L3 7zM3 10.5 10 14l7-3.5M3 13.5 10 17l7-3.5",
  "brain": "M8 4.5A2.5 2.5 0 0 0 4 6.5a2.5 2.5 0 0 0-.5 4.5A2.5 2.5 0 0 0 7 15a2 2 0 0 0 3 1V5.5a2 2 0 0 0-2-1zM12 4.5a2.5 2.5 0 0 1 4 2 2.5 2.5 0 0 1 .5 4.5A2.5 2.5 0 0 1 13 15a2 2 0 0 1-3 1",
  "flow": "M5 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM15 13a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM5 7v1.5a3 3 0 0 0 3 3h4a3 3 0 0 1 3 1.5",
  "entrega": "M10 3c2.5 1.5 4 4.2 4 7.5L12 13H8l-2-2.5C6 7.2 7.5 4.5 10 3zM8 13l-1.5 3M12 13l1.5 3M10 7.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2z",
  "studio": "M10 3.5 15 9l-3 7.5H8L5 9zM10 3.5v6M10 9.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2z",
  "equipo": "M10 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM5.5 16c.5-2.5 2.3-4 4.5-4s4 1.5 4.5 4M5 9.5A1.8 1.8 0 1 1 5.5 6M15 9.5A1.8 1.8 0 1 0 14.5 6M2.5 14.5c.3-1.3 1-2.2 2-2.6M17.5 14.5c-.3-1.3-1-2.2-2-2.6",
  "contenedores": "M10 3 16.5 6.5v7L10 17l-6.5-3.5v-7zM3.5 6.5 10 10l6.5-3.5M10 10v7",
  "more": "M5 9.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6zM10 9.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6zM15 9.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6z",
  "filter": "M3 5h14M6 10h8M8.5 15h3",
  "theme": "M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z",
  "branch": "M6 3.5v9M6 12.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM14 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM14 7.5c0 4-8 3-8 5",
};

// Iconos de herramientas heredados de Contraluz VI (rejilla de 16, trazo fino).
const C: Record<string, string> = {
  "flow": "<circle cx=\"4\" cy=\"4\" r=\"2\" fill=\"currentColor\" fill-opacity=\".18\"/><circle cx=\"12\" cy=\"12\" r=\"2\" fill=\"currentColor\" fill-opacity=\".18\"/><path d=\"M4 6v1a2.5 2.5 0 0 0 2.5 2.5h3A2.5 2.5 0 0 1 12 10\"/>",
  "brain": "<path d=\"M6.5 3a2 2 0 0 0-3.2 1.6A2 2 0 0 0 2.9 8a2 2 0 0 0 2.6 3.4A1.7 1.7 0 0 0 8 12.6V4.3A1.6 1.6 0 0 0 6.5 3zM9.5 3a2 2 0 0 1 3.2 1.6A2 2 0 0 1 13.1 8a2 2 0 0 1-2.6 3.4A1.7 1.7 0 0 1 8 12.6\" fill=\"currentColor\" fill-opacity=\".12\"/>",
  "entrega": "<path d=\"M8 2c2 1.2 3.2 3.4 3.2 6L9.6 10.4H6.4L4.8 8C4.8 5.4 6 3.2 8 2z\" fill=\"currentColor\" fill-opacity=\".14\"/><path d=\"M6.4 10.4 5.3 13M9.6 10.4l1.1 2.6M8 12v2\"/><circle cx=\"8\" cy=\"6.5\" r=\"1\"/>",
  "studio": "<path d=\"M8 2.5 12 7l-2.3 6.5H6.3L4 7z\" fill=\"currentColor\" fill-opacity=\".14\"/><path d=\"M8 2.5v5\"/><circle cx=\"8\" cy=\"8.6\" r=\"1.1\"/>",
  "browser": "<circle cx=\"8\" cy=\"8\" r=\"5.8\" fill=\"currentColor\" fill-opacity=\".1\"/><path d=\"m10.4 5.6-1.3 3.5-3.5 1.3 1.3-3.5z\" fill=\"currentColor\" fill-opacity=\".35\"/>",
  "contenedores": "<path d=\"m8 2 5.5 3v6L8 14l-5.5-3V5z\"/><path d=\"M2.5 5 8 8l5.5-3\"/><path d=\"M8 8v6l5.5-3V5z\" fill=\"currentColor\" fill-opacity=\".16\"/>",
  "terminal": "<rect x=\"2\" y=\"2.8\" width=\"12\" height=\"10.4\" rx=\"2.2\" fill=\"currentColor\" fill-opacity=\".1\"/><path d=\"m5 6.3 2 1.7-2 1.7M8.5 10.2H11\"/>",
  "archivos": "<path d=\"M3 4.5A1.5 1.5 0 0 1 4.5 3h2.2l1.3 1.5h3.5A1.5 1.5 0 0 1 13 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 11.5z\" fill=\"currentColor\" fill-opacity=\".12\"/><path d=\"M3 7h10\"/>",
  "observar": "<path d=\"M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z\" fill=\"currentColor\" fill-opacity=\".1\"/><circle cx=\"8\" cy=\"8\" r=\"2.2\"/><circle cx=\"8.8\" cy=\"7.2\" r=\".55\" fill=\"currentColor\"/>",
  "ajustes": "<path d=\"M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6\"/><circle cx=\"10\" cy=\"5\" r=\"1.5\" fill=\"currentColor\" fill-opacity=\".2\"/><circle cx=\"6\" cy=\"11\" r=\"1.5\" fill=\"currentColor\" fill-opacity=\".2\"/>",
  "home": "<path d=\"M2.5 7.2 8 2.5l5.5 4.7v5.3a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z\" fill=\"currentColor\" fill-opacity=\".12\"/><path d=\"M6.3 14v-2.8a1.7 1.7 0 0 1 3.4 0V14\"/>",
  "search": "<circle cx=\"7\" cy=\"7\" r=\"4.5\" fill=\"currentColor\" fill-opacity=\".1\"/><path d=\"m10.4 10.4 3.4 3.4M5 6.2a2.2 2.2 0 0 1 1.8-1.5\"/>",
  "plus": "<path d=\"M8 3.5v9M3.5 8h9\"/>",
  "thread": "<path d=\"M2 12.5c3 0 3-9 6-9s3 9 6 9\"/><circle cx=\"8\" cy=\"3.5\" r=\"1.2\" fill=\"currentColor\"/>",
  "lens": "<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"2\"/><path d=\"M10 3h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2z\" fill=\"currentColor\" fill-opacity=\".16\"/><path d=\"M10 3v10\"/>",
  "side": "<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"2\"/><path d=\"M6 3H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2z\" fill=\"currentColor\" fill-opacity=\".16\"/><path d=\"M6 3v10\"/>",
  "caret": "<path d=\"m6 4.5 3.5 3.5L6 11.5\"/>",
};
export function CIcon(p: { name: string; size?: number; class?: string }) {
  const s = p.size ?? 16;
  return <svg class={'ico ' + (p.class ?? '')} width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" innerHTML={C[p.name] ?? ''} />;
}

export function Icon(p: { name: string; size?: number; class?: string }) {
  const s = p.size ?? 18;
  return (
    <svg class={'ico ' + (p.class ?? '')} width={s} height={s} viewBox="0 0 20 20" fill="none"
      stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={P[p.name] ?? P.more} />
    </svg>
  );
}
