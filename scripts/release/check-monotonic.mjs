import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Impide que una ejecución antigua sobrescriba `channel-<canal>/latest.json`
 * con una versión igual o anterior a la ya publicada (protección anti-downgrade).
 *
 * Uso: node scripts/release/check-monotonic.mjs <nueva-version> <ruta-manifest-actual>
 */
export function parseSemver(raw) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(raw ?? '').trim().replace(/^v/, ''));
  if (!m) throw new Error(`Versión semver no válida: ${raw}`);
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split('.') : null,
  };
}

export function compareSemver(aRaw, bRaw) {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (!a.pre && !b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  const len = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= a.pre.length) return -1;
    if (i >= b.pre.length) return 1;
    const x = a.pre[i];
    const y = b.pre[i];
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff;
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , nextVersion, currentManifestPath] = process.argv;
  if (!nextVersion || !currentManifestPath) {
    console.error('Uso: node scripts/release/check-monotonic.mjs <next-version> <current-latest.json>');
    process.exit(2);
  }
  const current = JSON.parse(readFileSync(currentManifestPath, 'utf8'));
  const publishedVersion = String(current.version ?? '').trim();
  if (!publishedVersion) {
    console.error('El manifiesto publicado no contiene un campo version válido.');
    process.exit(1);
  }
  const cmp = compareSemver(nextVersion, publishedVersion);
  if (cmp <= 0) {
    console.error(
      `Bloqueado: la versión candidata (${nextVersion}) no es estrictamente superior a la publicada (${publishedVersion}).`,
    );
    process.exit(1);
  }
  console.log(`Monotonicidad verificada: ${nextVersion} > ${publishedVersion}`);
}
