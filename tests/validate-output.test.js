const test = require('node:test');
const assert = require('node:assert/strict');

const { validateSalida } = require('../scripts/validate-output');

function grupo(signals, extra = {}) {
  return { id: 'g1', name: 'Grupo', order: 1, signals, ...extra };
}

test('salida válida pasa', () => {
  const data = [
    grupo([
      { id: 's:1', name: 'Señal 1', url: 'https://example.com/live.m3u8', status: 'online' }
    ])
  ];
  assert.deepEqual(validateSalida(data), []);
});

test('detecta señal sin id', () => {
  const data = [grupo([{ name: 'Señal', url: 'https://example.com/live.m3u8' }])];
  const errors = validateSalida(data);
  assert.ok(errors.some((e) => e.includes('sin id')));
});

test('detecta id duplicado', () => {
  const data = [
    grupo([
      { id: 's:1', name: 'Una', url: 'https://example.com/a.m3u8' },
      { id: 's:1', name: 'Otra', url: 'https://example.com/b.m3u8' }
    ])
  ];
  const errors = validateSalida(data);
  assert.ok(errors.some((e) => e.includes('duplicado')));
});

test('detecta URL inválida', () => {
  const data = [grupo([{ id: 's:1', name: 'Señal', url: 'ftp://example.com/live.m3u8' }])];
  const errors = validateSalida(data);
  assert.ok(errors.some((e) => e.includes('url inválida')));
});

test('detecta nombre vacío', () => {
  const data = [grupo([{ id: 's:1', name: '   ', url: 'https://example.com/live.m3u8' }])];
  const errors = validateSalida(data);
  assert.ok(errors.some((e) => e.includes('sin name')));
});

test('detecta salida que no es array', () => {
  assert.deepEqual(validateSalida({}), ['La salida debe ser un array de grupos']);
});