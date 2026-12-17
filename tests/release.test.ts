import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const scripts = resolve('scripts/release');
test('versionado de CI sincroniza manifiestos sin modificar main y distingue canales', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-release-'));
  try {
    mkdirSync(join(dir, 'src-tauri'));
    writeFileSync(join(dir, 'package.json'), '{"version":"0.1.0"}');
    writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), '{"version":"0.1.0","bundle":{}}');
    for (const file of ['Cargo.toml', 'Cargo.lock']) writeFileSync(join(dir, 'src-tauri', file), 'name = "filigranas"\nversion = "0.1.0"\n');
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'fixture'], { cwd: dir });
    for (const channel of ['development', 'stable']) {
      execFileSync(process.execPath, [join(scripts, 'prepare.mjs')], { cwd: dir, env: { ...process.env, CHANNEL: channel, GITHUB_RUN_NUMBER: '12', GITHUB_OUTPUT: '' } });
      const expected = channel === 'stable' ? '0.2.12' : '0.2.12-dev.0';
      assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version, expected);
      assert.equal(JSON.parse(readFileSync(join(dir, 'src-tauri/tauri.conf.json'), 'utf8')).version, expected);
      assert.ok(readFileSync(join(dir, 'src-tauri/Cargo.lock'), 'utf8').includes(`version = "${expected}"`));
    }
    assert.throws(() => execFileSync(process.execPath, [join(scripts, 'prepare.mjs')], {
      cwd: dir, stdio: 'pipe', env: { ...process.env, CHANNEL: 'development', GITHUB_RUN_NUMBER: '13', GITHUB_OUTPUT: '', FILIGRANAS_UPDATER_PUBLIC_KEY: 'incorrect-key' },
    }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('versionado de CI cambia Cargo con saltos CRLF (checkout de Windows) y falla si no puede', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-release-crlf-'));
  try {
    mkdirSync(join(dir, 'src-tauri'));
    writeFileSync(join(dir, 'package.json'), '{"version":"0.1.0"}');
    writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), '{"version":"0.1.0","bundle":{}}');
    for (const file of ['Cargo.toml', 'Cargo.lock']) writeFileSync(join(dir, 'src-tauri', file), '[package]\r\nname = "filigranas"\r\nversion = "0.1.0"\r\n');
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'fixture'], { cwd: dir });
    const run = () => execFileSync(process.execPath, [join(scripts, 'prepare.mjs')], { cwd: dir, stdio: 'pipe', env: { ...process.env, CHANNEL: 'development', GITHUB_RUN_NUMBER: '23', GITHUB_OUTPUT: '' } });
    run();
    for (const file of ['Cargo.toml', 'Cargo.lock']) assert.ok(readFileSync(join(dir, 'src-tauri', file), 'utf8').includes('version = "0.2.23-dev.0"\r\n'));
    writeFileSync(join(dir, 'src-tauri/Cargo.toml'), '[package]\nname = "otro"\nversion = "0.1.0"\n');
    assert.throws(run);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('manifiesto rechaza una matriz incompleta y enlaza cada arquitectura a su paquete firmado', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-manifest-'));
  try {
    writeFileSync(join(dir, 'release-info.json'), '{"version":"0.2.12","channel":"stable","sha":"fixture"}');
    writeFileSync(join(dir, 'release-notes.md'), 'Notas de prueba');
    mkdirSync(join(dir, 'assets'));
    assert.throws(() => execFileSync(process.execPath, [join(scripts, 'manifest.mjs'), 'assets'], { cwd: dir, stdio: 'pipe' }));
    for (const target of ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc']) {
      const base = join(dir, 'assets', target);
      mkdirSync(base);
      const name = target.includes('windows') ? `${target}-Filigranas_0.2.12_x64-setup.exe` : `${target}-Filigranas.app.tar.gz`;
      writeFileSync(join(base, name), 'fixture');
      writeFileSync(join(base, name + '.sig'), 'fixture-signature');
      if (!target.includes('windows')) writeFileSync(join(base, `${target}-Filigranas_0.2.12_${target.startsWith('aarch64') ? 'aarch64' : 'x64'}.dmg`), 'disk-image');
    }
    execFileSync(process.execPath, [join(scripts, 'manifest.mjs'), 'assets'], { cwd: dir, env: { ...process.env, RELEASE_DATE: '2026-12-05T00:00:00Z' } });
    const manifest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8'));
    assert.equal(Object.keys(manifest.platforms).length, 3);
    assert.match(manifest.platforms['darwin-aarch64'].url, /releases\/download\/v0.2.12\/aarch64-apple-darwin/);
    assert.equal(readFileSync(join(dir, 'SHASUMS256.txt'), 'utf8').trim().split('\n').length, 10);
    const dmg = join(dir, 'assets/aarch64-apple-darwin/aarch64-apple-darwin-Filigranas_0.2.12_aarch64.dmg');
    rmSync(dmg);
    assert.throws(() => execFileSync(process.execPath, [join(scripts, 'manifest.mjs'), 'assets'], { cwd: dir, stdio: 'pipe' }));
    writeFileSync(dmg.replace('0.2.12', '0.2.11'), 'obsolete');
    assert.throws(() => execFileSync(process.execPath, [join(scripts, 'manifest.mjs'), 'assets'], { cwd: dir, stdio: 'pipe' }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('canal rechaza versiones antiguas, iguales, cruces de canal y procedencia inválida', async () => {
  const { assertAdvance } = await import('../scripts/release/channel-guard.mjs');
  const info = (version: string, channel = 'development') => ({ version, channel, sha: 'a'.repeat(40) });
  assert.doesNotThrow(() => assertAdvance(info('0.2.100-dev.0'), info('0.2.99-dev.0')));
  assert.doesNotThrow(() => assertAdvance(info('0.2.100', 'stable'), info('0.2.99', 'stable')));
  assert.doesNotThrow(() => assertAdvance(info('0.2.100-dev.0'), null));
  for (const version of ['0.2.99-dev.0', '0.2.98-dev.0']) assert.throws(() => assertAdvance(info(version), info('0.2.99-dev.0')));
  assert.throws(() => assertAdvance(info('0.2.100-dev.0'), info('0.2.99', 'stable')));
  assert.throws(() => assertAdvance(info('0.2.100', 'development'), null));
  assert.throws(() => assertAdvance({ ...info('0.2.100-dev.0'), sha: 'missing' }, null));
});

test('Development solo acepta CI completa de main sobre el SHA exacto y falla ante API o historia inválidas', async () => {
  const { validateSource } = await import('../scripts/release/validate-source.mjs');
  const sha = 'a'.repeat(40);
  const ci = { id: 42, head_sha: sha, head_branch: 'main', event: 'push', conclusion: 'success' };
  const options = (runs = [ci]) => ({
    channel: 'development', revision: sha, candidate: '', ref: 'refs/heads/main',
    api: (route: string) => route ? { workflow_runs: runs } : { visibility: 'public' },
    asset: () => { throw Error('No candidate expected'); }, git: () => '',
  });
  assert.deepEqual(validateSource(options()), { sha, channel: 'development', ci: 42 });
  for (const invalid of [{ event: 'pull_request' }, { head_sha: 'b'.repeat(40) }, { head_branch: 'other' }, { conclusion: 'failure' }]) {
    assert.throws(() => validateSource(options([{ ...ci, ...invalid }])));
  }
  assert.throws(() => validateSource(options([])));
  assert.throws(() => validateSource({ ...options(), ref: 'refs/heads/other' }));
  assert.throws(() => validateSource({ ...options(), revision: 'main' }));
  assert.throws(() => validateSource({ ...options(), api: () => { throw Error('API down'); } }));
  assert.throws(() => validateSource({ ...options(), git: () => { throw Error('Not an ancestor'); } }));
});

test('Stable exige candidata publicada con procedencia, tag inmóvil y CI del SHA de la candidata', async () => {
  const { validateSource } = await import('../scripts/release/validate-source.mjs');
  const sha = 'b'.repeat(40);
  const candidate = 'v0.2.42-dev.0';
  const release = { draft: false, prerelease: true, assets: [{ name: 'release-info.json', id: 7 }] };
  const options = {
    channel: 'stable', candidate, revision: 'a'.repeat(40), ref: 'refs/heads/main',
    api: (route: string) => !route ? { visibility: 'public' } : route.startsWith('releases/') ? release : { workflow_runs: [{ id: 42, head_sha: sha, head_branch: 'main', event: 'push', conclusion: 'success' }] },
    asset: () => ({ channel: 'development', sha, version: '0.2.42-dev.0' }),
    git: () => sha,
  };
  assert.equal(validateSource(options).sha, sha);
  assert.throws(() => validateSource({ ...options, candidate: '' }));
  assert.throws(() => validateSource({ ...options, git: () => 'c'.repeat(40) }));
  assert.throws(() => validateSource({ ...options, asset: () => ({ channel: 'stable', sha, version: '0.2.42-dev.0' }) }));
  release.draft = true;
  assert.throws(() => validateSource(options));
});

test('la publicación exige borrador y todos los hashes remotos correctos antes de hacerlo público', async () => {
  const { assertUploadedAssets } = await import('../scripts/release/verify-upload.mjs');
  const assets = [{ name: 'installer', digest: 'sha256:abc', state: 'uploaded' }];
  assert.doesNotThrow(() => assertUploadedAssets({ draft: true, assets }, [['abc', 'installer']]));
  assert.throws(() => assertUploadedAssets({ draft: false, assets }, [['abc', 'installer']]));
  assert.throws(() => assertUploadedAssets({ draft: true, assets: [] }, [['abc', 'installer']]));
  assert.throws(() => assertUploadedAssets({ draft: true, assets }, [['modified', 'installer']]));
  assert.throws(() => assertUploadedAssets({ draft: true, assets: [{ ...assets[0], state: 'new' }] }, [['abc', 'installer']]));
});

test('la publicación coteja el tag remoto con el SHA validado antes de publicar', async () => {
  const { assertSourceTag } = await import('../scripts/release/verify-upload.mjs');
  const sha = 'a'.repeat(40);
  assert.doesNotThrow(() => assertSourceTag({ object: { type: 'commit', sha } }, sha));
  assert.throws(() => assertSourceTag({ object: { type: 'commit', sha: 'b'.repeat(40) } }, sha));
  assert.throws(() => assertSourceTag({ object: { type: 'tag', sha } }, sha));
});

test('la verificación encuentra el borrador por listado autenticado paginado, sin consultar releases/tags', async () => {
  const { readDraftRelease } = await import('../scripts/release/verify-upload.mjs');
  const tag = 'v0.2.70-dev.0';
  const draft = { id: 42, tag_name: tag, draft: true, assets: [] };
  const api = (route: string, paginate: boolean) => {
    assert.equal(route, 'releases?per_page=100');
    assert.equal(paginate, true);
    return [[{ ...draft, tag_name: 'otra-release' }], [draft]];
  };
  assert.equal(readDraftRelease(api, tag), draft);
  assert.throws(() => readDraftRelease(() => [[]], tag));
  assert.throws(() => readDraftRelease(() => [[{ ...draft, draft: false }]], tag));
  assert.throws(() => readDraftRelease(() => [[draft], [draft]], tag));
  assert.throws(() => readDraftRelease(() => { throw Error('API unavailable'); }, tag));
});

test('CI/CD separa validación automática en main de releases bajo demanda y protege monotonicidad del manifiesto', () => {
  const ciYml = readFileSync(resolve('.github/workflows/ci.yml'), 'utf8');
  const relYml = readFileSync(resolve('.github/workflows/release.yml'), 'utf8');
  // CI valida tanto PRs como push a main, sin depender del workflow de Release.
  assert.match(ciYml, /pull_request:/);
  assert.match(ciYml, /push:\s*\n\s*branches:\s*\[main\]/);
  // Release NO se dispara en push a main ni usa queue: max; publicación es explícita.
  assert.doesNotMatch(relYml, /^\s*push:/m);
  assert.doesNotMatch(relYml, /queue:\s*max/);
  assert.match(relYml, /workflow_dispatch:/);
  assert.match(relYml, /channel-guard\.mjs|check-monotonic\.mjs/);

  const dir = mkdtempSync(join(tmpdir(), 'filigranas-monotonic-'));
  try {
    const currentPath = join(dir, 'current-latest.json');
    writeFileSync(currentPath, JSON.stringify({ version: '0.2.50-dev.0' }));
    // Versión estrictamente superior pasa.
    execFileSync(process.execPath, [join(scripts, 'check-monotonic.mjs'), '0.2.51-dev.0', currentPath]);
    execFileSync(process.execPath, [join(scripts, 'check-monotonic.mjs'), '0.2.50', currentPath]);
    // Versión igual o inferior (downgrade por ejecución atrasada) debe fallar.
    assert.throws(() =>
      execFileSync(process.execPath, [join(scripts, 'check-monotonic.mjs'), '0.2.50-dev.0', currentPath], { stdio: 'pipe' }),
    );
    assert.throws(() =>
      execFileSync(process.execPath, [join(scripts, 'check-monotonic.mjs'), '0.2.49-dev.0', currentPath], { stdio: 'pipe' }),
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('verifica la versión PE aunque la clave aparezca antes en el código compilado', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-pe-version-'));
  try {
    const version = '0.2.75-dev.0';
    const utf16 = (s: string) => Buffer.from(s, 'utf16le');
    const field = (key: string, value: string) => Buffer.concat([utf16(`${key}\0`), utf16(value), Buffer.from([0, 0])]);
    // La cadena "ProductVersion" puede aparecer por azar en el código; el
    // binario real de Windows la tenía antes que el recurso de versión.
    const header = Buffer.alloc(0x100);
    header.write('MZ', 0, 'latin1');
    header.writeUInt32LE(0x80, 0x3C);
    header.write('PE\0\0', 0x80, 'latin1');
    header.writeUInt16LE(0x8664, 0x84);
    const exe = join(dir, 'filigranas.exe');
    writeFileSync(exe, Buffer.concat([
      header,
      field('ProductVersion', 'ruido'),
      field('FileVersion', version),
      field('ProductVersion', version),
    ]));
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const verify = (expected: string) => execFileSync(python, [join(scripts, 'verify-package-metadata.py'), exe, 'x86_64-pc-windows-msvc', expected, '--binary'], { stdio: 'pipe' });
    verify(version);
    assert.throws(() => verify('0.2.74-dev.0'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('la presentación distingue instaladores estables, pruebas y manifiestos técnicos', async () => {
  const { releasePresentation } = await import('../scripts/release/publish.mjs');
  const dev = { version: '0.2.78-dev.0', channel: 'development' };
  const stable = { version: '0.2.78', channel: 'stable' };
  assert.equal(releasePresentation(dev).name, 'Filigranas 0.2.78-dev.0 · Development');
  assert.match(releasePresentation(dev).intro, /No es una versión estable/);
  assert.match(releasePresentation(stable).intro, /Versión estable/);
  for (const info of [dev, stable]) {
    const pointer = releasePresentation(info, true);
    assert.match(pointer.name, /^Actualizador · .*no es un instalador/);
    assert.match(pointer.intro, /Uso interno del actualizador/);
    assert.match(releasePresentation(info).intro, /x64-setup\.exe/);
  }
});
