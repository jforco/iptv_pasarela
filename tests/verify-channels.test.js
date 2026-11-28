const test = require('node:test');
const assert = require('node:assert/strict');

const {
  slugify,
  normalizarUrl,
  generarId,
  construirSenal,
  debePreservarAnterior,
  contarSenales,
  extraerClaves,
  parsearM3U
} = require('../scripts/verify-channels');

test('slugify normaliza acentos y símbolos', () => {
  assert.equal(slugify('Red Uno HD'), 'red-uno-hd');
  assert.equal(slugify('Señal 7.1'), 'senal-7-1');
  assert.equal(slugify('  Otros Canales  '), 'otros-canales');
});

test('normalizarUrl quita puertos por defecto', () => {
  assert.equal(normalizarUrl('https://example.com:443/live.m3u8'), 'https://example.com/live.m3u8');
  assert.equal(normalizarUrl('http://example.com:80/live.m3u8'), 'http://example.com/live.m3u8');
});

test('generarId es estable para la misma URL', () => {
  const a = generarId({ url: 'https://example.com/live.m3u8', groupName: 'G', signalName: 'S' });
  const b = generarId({ url: 'https://example.com:443/live.m3u8', groupName: 'Otro', signalName: 'Otro' });
  assert.equal(a, b);
  assert.match(a, /^s:[0-9a-f]{12}$/);
});

test('generarId usa el ID de DailyMotion cuando existe', () => {
  assert.equal(generarId({ idVideo: 'x123abc' }), 'dm:x123abc');
});

test('generarId usa slug manual cuando no hay URL ni ID', () => {
  const id = generarId({ groupName: 'Red Uno', signalName: 'La Paz' });
  assert.equal(id, 'm:red-uno-la-paz');
});

test('construirSenal incluye esquema v2', () => {
  const senal = construirSenal({
    name: 'Señal 1',
    url: 'https://example.com/live.m3u8',
    groupName: 'Gigavision',
    lastChecked: '2026-11-28T12:00:00Z'
  });

  assert.equal(senal.name, 'Señal 1');
  assert.equal(senal.status, 'online');
  assert.equal(senal.lastChecked, '2026-11-28T12:00:00Z');
  assert.match(senal.id, /^s:[0-9a-f]{12}$/);
});

test('debePreservarAnterior detecta caídas mayores al umbral', () => {
  assert.equal(debePreservarAnterior(67, 10), true);
  assert.equal(debePreservarAnterior(67, 60), false);
  assert.equal(debePreservarAnterior(0, 0), false);
});

test('contarSenales suma señales de todos los grupos', () => {
  const grupos = [
    { name: 'A', signals: [{}, {}] },
    { name: 'B', signals: [{}] },
    { name: 'C', signals: [] }
  ];
  assert.equal(contarSenales(grupos), 3);
  assert.equal(contarSenales(null), 0);
});

test('extraerClaves usa id y cae a URL/nombre', () => {
  const grupos = [
    { name: 'A', signals: [{ id: 's:abc' }, { url: 'https://x/y.m3u8' }, { name: 'Sin id' }] }
  ];
  const claves = extraerClaves(grupos);
  assert.ok(claves.has('s:abc'));
  assert.ok(claves.has('https://x/y.m3u8'));
  assert.ok(claves.has('A|Sin id'));
});

test('parsearM3U extrae nombre y URL', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1, Canal Uno',
    'https://example.com/uno.m3u8',
    '#EXTINF:-1, Canal Dos',
    'http://example.com/dos.m3u8'
  ].join('\n');

  const canales = parsearM3U(m3u);
  assert.equal(canales.length, 2);
  assert.deepEqual(canales[0], { name: 'Canal Uno', url: 'https://example.com/uno.m3u8' });
  assert.deepEqual(canales[1], { name: 'Canal Dos', url: 'http://example.com/dos.m3u8' });
});