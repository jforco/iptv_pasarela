#!/usr/bin/env node

/**
 * Valida el esquema de salida de canales.
 *
 * Uso:
 *   node scripts/validate-output.js canales/bo.json canales/py.json
 */

const fs = require('fs');

function validateSalida(data) {
  const errors = [];

  if (!Array.isArray(data)) {
    return ['La salida debe ser un array de grupos'];
  }

  const ids = new Set();

  data.forEach((group, groupIndex) => {
    if (!group || typeof group.name !== 'string' || !group.name.trim()) {
      errors.push(`Grupo ${groupIndex} sin name`);
    }
    if (!Array.isArray(group.signals)) {
      errors.push(`Grupo ${groupIndex} sin signals`);
      return;
    }

    group.signals.forEach((signal, signalIndex) => {
      const loc = `grupo ${groupIndex} señal ${signalIndex}`;

      if (!signal || typeof signal.name !== 'string' || !signal.name.trim()) {
        errors.push(`${loc} sin name`);
      }

      const url = typeof signal.url === 'string' ? signal.url.trim() : '';
      if (url && !/^https?:\/\//i.test(url)) {
        errors.push(`${loc} url inválida`);
      }
      if (!url && !signal.idVideo) {
        errors.push(`${loc} sin url ni idVideo`);
      }

      if (signal.id) {
        if (ids.has(signal.id)) {
          errors.push(`${loc} id duplicado ${signal.id}`);
        }
        ids.add(signal.id);
      } else {
        errors.push(`${loc} sin id`);
      }
    });
  });

  return errors;
}

function main() {
  const files = process.argv.slice(2);

  if (files.length === 0) {
    console.error('Uso: node scripts/validate-output.js <archivo.json> [ ... ]');
    process.exit(1);
  }

  let hasErrors = false;

  for (const file of files) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch (error) {
      console.error(`❌ ${file}: JSON inválido (${error.message})`);
      hasErrors = true;
      continue;
    }

    const errors = validateSalida(data);
    if (errors.length > 0) {
      hasErrors = true;
      console.error(`❌ ${file}`);
      errors.forEach((error) => console.error(`  - ${error}`));
    } else {
      console.log(`✅ ${file}`);
    }
  }

  if (hasErrors) process.exit(1);
}

if (require.main === module) {
  main();
}

module.exports = { validateSalida };