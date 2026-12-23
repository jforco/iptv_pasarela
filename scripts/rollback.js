#!/usr/bin/env node

/**
 * Rollback manual de un país a una versión inmutable.
 *
 * Uso:
 *   node scripts/rollback.js bo 2026-11-28T12-00-00-000Z
 *   node scripts/rollback.js py canales/versions/py-2026-11-28T12-00-00-000Z.json
 *
 * Copia la versión indicada a canales/<país>.json y actualiza canales/latest.json.
 * No hace commit: revisá el resultado y publicá con el flujo habitual.
 */

const fs = require('fs');
const path = require('path');

const CANALES_DIR = path.join(__dirname, '..', 'canales');
const VERSIONES_DIR = path.join(CANALES_DIR, 'versions');

/** Ruta de la versión; acepta el nombre con o sin `.json`. */
function rutaVersion(version) {
  const nombre = version.endsWith('.json') ? version : `${version}.json`;
  return path.isAbsolute(nombre) ? nombre : path.join(VERSIONES_DIR, nombre);
}

function main() {
  const [codigo, versionArg] = process.argv.slice(2);

  if (!codigo || !versionArg) {
    console.error('Uso: node scripts/rollback.js <bo|py> <archivo-de-version>');
    process.exit(1);
  }

  const versionPath = rutaVersion(versionArg);

  if (!fs.existsSync(versionPath)) {
    console.error(`No existe la versión: ${versionPath}`);
    process.exit(1);
  }

  const data = JSON.parse(fs.readFileSync(versionPath, 'utf-8'));
  if (!Array.isArray(data) || data.length === 0) {
    console.error('La versión no parece un JSON de canales válido.');
    process.exit(1);
  }

  const targetPath = path.join(CANALES_DIR, `${codigo}.json`);
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(targetPath, json);

  const latestPath = path.join(CANALES_DIR, 'latest.json');
  let latest = {};
  if (fs.existsSync(latestPath)) {
    try { latest = JSON.parse(fs.readFileSync(latestPath, 'utf-8')); } catch { latest = {}; }
  }
  const total = data.reduce((acc, g) => acc + (Array.isArray(g.signals) ? g.signals.length : 0), 0);
  latest[codigo] = {
    version: path.basename(versionPath),
    generatedAt: new Date().toISOString(),
    groups: data.length,
    signals: total,
    rollback: true
  };
  fs.writeFileSync(latestPath, JSON.stringify(latest, null, 2));

  console.log(`✓ ${codigo}.json restaurado desde ${path.basename(versionPath)} (${total} señales).`);
  console.log('  Revisá y publicá los cambios con el flujo habitual.');
}

if (require.main === module) {
  main();
}

module.exports = { rutaVersion };