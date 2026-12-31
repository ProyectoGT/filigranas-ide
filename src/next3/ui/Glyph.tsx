// Identidad procedural de cada proyecto: anillos elípticos superpuestos, como líneas
// de campo de AmbientField vistas a contraluz. Semilla → forma; tono → color.
import { For } from 'solid-js';

function rng(seed: number) { let s = seed * 9301 + 49297; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

export function Glyph(p: { seed: number; hue: number; class?: string; live?: boolean; rings?: number; /** Los trazos se dibujan y se borran: hay trabajo en marcha. */ teje?: boolean }) {
  const r = rng(p.seed);
  const base = 0.5 + r() * 0.35, skew = 0.3 + r() * 0.7;
  const rings = Array.from({ length: p.rings ?? 16 }, (_, i) => ({
    rx: 72 + r() * 12, ry: 72 * base + r() * 10, rot: i * (180 / (p.rings ?? 16)) * skew + r() * 18, dx: (r() - .5) * 8, dy: (r() - .5) * 8, o: .35 + r() * .5,
  }));
  return (
    <svg class={'glyph ' + (p.class ?? '')} classList={{ live: p.live, teje: p.teje }} viewBox="0 0 200 200" style={{ '--h': p.hue } as any} aria-hidden="true">
      <g class="glyph-rings">
        <For each={rings}>{g => <ellipse pathLength="1" cx={100 + g.dx} cy={100 + g.dy} rx={g.rx} ry={g.ry} transform={`rotate(${g.rot} 100 100)`} opacity={g.o} />}</For>
      </g>
    </svg>
  );
}
