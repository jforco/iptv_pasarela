const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { procesarPais } = require('../scripts/verify-channels.js');
const { validateSalida } = require('../scripts/validate-output.js');
const { rutaVersion } = require('../scripts/rollback.js');

const m3u = nombres => nombres.map(n => `#EXTINF:-1,${n}\nhttp://ejemplo.test/${n}\n`).join('');
const lista = n => Array.from({ length: n }, (_, i) => `canal${i}`);

/** Prepara un país en una carpeta temporal, con la red simulada. */
function preparar(t, { manual = [], previo } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-'));
  fs.writeFileSync(path.join(dir, 'manual.json'), JSON.stringify(manual));
  const outputPath = path.join(dir, 'canales', 'xx.json');
  fs.mkdirSync(path.dirname(outputPath));
  if (previo) fs.writeFileSync(outputPath, JSON.stringify(previo));

  let texto = '';
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => texto }));
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const config = { nombre: 'Prueba', m3uUrl: 'http://ejemplo.test/m3u', manualPath: path.join(dir, 'manual.json'), outputPath };
  return {
    correr: nombres => { texto = m3u(nombres); return procesarPais('xx', config); },
    salida: () => JSON.parse(fs.readFileSync(outputPath, 'utf-8'))
  };
}

test('una URL repetida en la lista pública se publica una sola vez', async t => {
  const p = preparar(t);
  await p.correr(['uno', 'uno', 'dos']);
  assert.deepEqual(validateSalida(p.salida()), []);
  assert.equal(p.salida()[0].signals.length, 2);
});

test('una URL en dos grupos manuales queda en el primero', async t => {
  const senal = { name: 'a', url: 'http://ejemplo.test/a' };
  const p = preparar(t, { manual: [{ name: 'A', signals: [senal] }, { name: 'B', signals: [senal] }] });
  await p.correr([]);
  assert.deepEqual(validateSalida(p.salida()), []);
  assert.deepEqual(p.salida().map(g => g.name), ['A']);
});

test('una caída aislada se ignora y la tercera seguida se acepta', async t => {
  const p = preparar(t);
  await p.correr(lista(10));
  assert.equal((await p.correr(lista(5))).preservado, true);
  assert.equal((await p.correr(lista(10))).preservado, false); // se recupera: el conteo vuelve a cero
  assert.equal((await p.correr(lista(5))).preservado, true);
  assert.equal((await p.correr(lista(5))).preservado, true);
  assert.equal(p.salida()[0].signals.length, 10);
  assert.equal((await p.correr(lista(5))).preservado, false);
  assert.equal(p.salida()[0].signals.length, 5);
});

test('una corrida sin señales nunca vacía la lista', async t => {
  const p = preparar(t);
  await p.correr(lista(10));
  for (let i = 0; i < 5; i++) assert.equal((await p.correr([])).preservado, true);
  assert.equal(p.salida()[0].signals.length, 10);
});

test('conservar un JSON del formato anterior deja una salida válida', async t => {
  const previo = [{ name: 'Otros Canales', signals: lista(10).map(n => ({ name: n, url: `http://ejemplo.test/${n}`, idVideo: '', logo: '' })) }];
  for (const nombres of [lista(5), []]) {
    const p = preparar(t, { previo });
    assert.equal((await p.correr(nombres)).preservado, true);
    assert.deepEqual(validateSalida(p.salida()), []);
    assert.equal(p.salida()[0].signals.length, 10);
    t.mock.restoreAll();
  }
});

test('rollback acepta la versión con o sin .json', () => {
  assert.equal(rutaVersion('bo-2026-11-29T12-00-00-000Z'), rutaVersion('bo-2026-11-29T12-00-00-000Z.json'));
});
