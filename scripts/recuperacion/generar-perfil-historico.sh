#!/usr/bin/env bash
# Genera un fixture de perfil histórico ejecutando el `db::open` real de una revisión antigua.
# Uso: scripts/recuperacion/generar-perfil-historico.sh <revisión> <salida.sql> [datos-sinteticos.sql]
# Crea un worktree temporal desacoplado, añade un test temporal (no versionado) que abre una
# base nueva, aplica datos-sinteticos-perfil.sql y vuelca el resultado con su user_version.
# No toca el perfil de uso diario ni la carpeta principal del repositorio.
set -euo pipefail
rev="$1"; out="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(git -C "$here" rev-parse --show-toplevel)"
tmp="$(mktemp -d)"; wt="$tmp/wt"; db="$tmp/perfil.sqlite3"
trap 'git -C "$repo" worktree remove --force "$wt" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
git -C "$repo" worktree add --detach "$wt" "$rev" >/dev/null
mkdir -p "$wt/dist"
cat >> "$wt/src-tauri/src/db.rs" <<'RS'

#[cfg(test)]
mod fixture_generator_recuperacion {
    #[test]
    fn genera_perfil_historico() {
        let Ok(out) = std::env::var("FILIGRANAS_FIXTURE_OUT") else { return };
        let conn = super::open(std::path::Path::new(&out)).expect("open histórico");
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
    }
}
RS
(cd "$wt/src-tauri" && CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$tmp/target}" FILIGRANAS_FIXTURE_OUT="$db" \
  cargo test --lib --quiet genera_perfil_historico >/dev/null)
sqlite3 "$db" < "${3:-$here/datos-sinteticos-perfil.sql}"
version="$(sqlite3 "$db" 'PRAGMA user_version')"
{
  echo "-- Perfil histórico generado por db::open de $(git -C "$repo" rev-parse "$rev") ($rev)"
  echo "-- con scripts/recuperacion/generar-perfil-historico.sh y $(basename "${3:-datos-sinteticos-perfil.sql}")."
  echo "-- SQLite $(sqlite3 --version | cut -d' ' -f1). No editar a mano: regenerar."
  sqlite3 "$db" .dump
  echo "PRAGMA user_version=$version;"
} > "$out"
shasum -a 256 "$out"
