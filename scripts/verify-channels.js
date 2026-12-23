const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ─── CONFIGURACIÓN DE PAÍSES ────────────────────────────────────
const PAISES = {
  bo: {
    nombre: 'Bolivia',
    m3uUrl: 'https://raw.githubusercontent.com/iptv-org/iptv/refs/heads/master/streams/bo.m3u',
    manualPath: path.join(__dirname, '..', 'manual-channels', 'bo.json'),
    outputPath: path.join(__dirname, '..', 'canales', 'bo.json')
  },
  py: {
    nombre: 'Paraguay',
    m3uUrl: 'https://raw.githubusercontent.com/iptv-org/iptv/refs/heads/master/streams/py.m3u',
    manualPath: path.join(__dirname, '..', 'manual-channels', 'py.json'),
    outputPath: path.join(__dirname, '..', 'canales', 'py.json')
  }
};

const VERIFY_TIMEOUT_MS = 4000;
const BATCH_SIZE = 15;
const MAX_VERSIONES_POR_PAIS = 24;
const UMBRAL_DEGRADACION = 0.7; // No publicar si cae por debajo del 70% de la corrida anterior.
const MAX_CAIDAS_SEGUIDAS = 3; // A la tercera caída seguida se acepta como real y se publica.

const HTTP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
};

// ─── UTILIDADES ─────────────────────────────────────────────────

/** Convierte texto a un slug ASCII estable. */
function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Normaliza URLs para deduplicar (quita puertos por defecto). */
function normalizarUrl(u) {
  return String(u || '').replace(/:443\//, '/').replace(/:80\//, '/');
}

/**
 * Genera un ID estable para una señal.
 * - DailyMotion: `dm:<idVideo>`
 * - Stream: `s:<hash de la URL normalizada>`
 * - Manual sin URL: `m:<slug grupo-nombre>`
 */
function generarId({ url = '', idVideo = '', groupName = '', signalName = '' }) {
  if (idVideo) return `dm:${idVideo}`;
  if (url) {
    const hash = crypto.createHash('sha1').update(normalizarUrl(url)).digest('hex').slice(0, 12);
    return `s:${hash}`;
  }
  const slug = slugify(`${groupName}-${signalName}`);
  return slug ? `m:${slug}` : '';
}

/** Construye una señal con el esquema v2 (campos nuevos opcionales). */
function construirSenal({ name, url = '', idVideo = '', logo = '', groupName = '', lastChecked = '' }) {
  const signalName = String(name || '').trim();
  const streamUrl = String(url || '').trim();
  return {
    id: generarId({ url: streamUrl, idVideo, groupName, signalName }),
    name: signalName,
    url: streamUrl,
    idVideo: String(idVideo || '').trim(),
    logo: String(logo || '').trim(),
    status: 'online',
    lastChecked
  };
}

/** Decide si la corrida actual debe preservar el JSON anterior. */
function debePreservarAnterior(anteriorTotal, actualTotal, umbral = UMBRAL_DEGRADACION) {
  if (anteriorTotal <= 0) return false;
  return actualTotal < Math.floor(anteriorTotal * umbral);
}

/** Completa los ids que faltan en un JSON con formato anterior. Descarta señales repetidas. */
function completarIds(grupos) {
  const vistos = new Set();
  return grupos.map(grupo => ({
    ...grupo,
    signals: (grupo.signals || [])
      .map(s => ({
        ...s,
        id: s.id || generarId({ url: s.url, idVideo: s.idVideo, groupName: grupo.name, signalName: s.name })
      }))
      .filter(s => !vistos.has(s.id) && vistos.add(s.id))
  }));
}

/** Lee un JSON; devuelve el valor por defecto si no existe o está dañado. */
function leerJson(ruta, porDefecto) {
  try { return JSON.parse(fs.readFileSync(ruta, 'utf-8')); } catch { return porDefecto; }
}

/** Cuenta señales de un array de grupos. */
function contarSenales(grupos) {
  if (!Array.isArray(grupos)) return 0;
  return grupos.reduce((acc, g) => acc + (Array.isArray(g.signals) ? g.signals.length : 0), 0);
}

/** Extrae IDs (o fallback URL/nombre) de un array de grupos para diff. */
function extraerClaves(grupos) {
  const claves = new Set();
  for (const grupo of grupos || []) {
    for (const sig of grupo.signals || []) {
      claves.add(sig.id || sig.url || `${grupo.name}|${sig.name}`);
    }
  }
  return claves;
}

/** Elimina versiones antiguas, conservando las N más recientes por país. */
function limpiarVersiones(versionDir, codigo, maximo = MAX_VERSIONES_POR_PAIS) {
  if (!fs.existsSync(versionDir)) return;
  const archivos = fs.readdirSync(versionDir)
    .filter(f => f.startsWith(`${codigo}-`) && f.endsWith('.json'))
    .sort()
    .reverse();
  for (const archivo of archivos.slice(maximo)) {
    try { fs.unlinkSync(path.join(versionDir, archivo)); } catch { /* ignore */ }
  }
}

// ─── FUNCIONES DE VERIFICACIÓN ─────────────────────────────────

/** Fetch resiliente con reintentos y backoff para conexiones remotas */
async function fetchConReintentos(url, opciones = {}, maxIntentos = 3) {
  let ultimoError;
  for (let intento = 1; intento <= maxIntentos; intento++) {
    try {
      const res = await fetch(url, { ...opciones, signal: AbortSignal.timeout(10000) });
      if (res.ok) return res;
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      ultimoError = err;
      if (intento < maxIntentos) {
        await new Promise(r => setTimeout(r, intento * 1000));
      }
    }
  }
  throw ultimoError;
}

/** Verifica flujos M3U8 usando HEAD con fallback a GET parcial (Range) */
async function verificarUrl(url) {
  try {
    let respuesta = await fetch(url, {
      method: 'HEAD',
      headers: HTTP_HEADERS,
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS)
    });

    if (respuesta.ok) return true;

    if ([400, 403, 405, 501].includes(respuesta.status)) {
      respuesta = await fetch(url, {
        method: 'GET',
        headers: { ...HTTP_HEADERS, 'Range': 'bytes=0-1024' },
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS)
      });
      return respuesta.ok;
    }

    return false;
  } catch {
    return false;
  }
}

/** Consulta la API de DailyMotion usando los owners extraídos dinámicamente */
async function obtenerCanalesDailyMotion(ownersIds) {
  if (!ownersIds || ownersIds.length === 0) return [];

  const ownersParam = ownersIds.join(',');
  const urlApi = `https://api.dailymotion.com/videos?owners=${ownersParam}&fields=id,title,owner,owner.avatar_120_url&flags=live_onair&limit=20`;

  try {
    const res = await fetchConReintentos(urlApi, { headers: HTTP_HEADERS });
    if (!res.ok) return [];
    const datos = await res.json();
    return datos.list || [];
  } catch (error) {
    console.error('⚠ Error al consultar la API de DailyMotion:', error.message);
    return [];
  }
}

function parsearM3U(contenido) {
  const lineas = contenido.split('\n');
  const canales = [];
  let nombreActual = 'Canal Sin Nombre';

  for (const linea of lineas) {
    const trim = linea.trim();
    if (trim.startsWith('#EXTINF:')) {
      nombreActual = trim.split(',').pop().trim() || 'Canal Sin Nombre';
    } else if (trim.startsWith('http')) {
      canales.push({ name: nombreActual, url: trim });
      nombreActual = 'Canal Sin Nombre';
    }
  }
  return canales;
}

// ─── PROCESAMIENTO POR PAÍS ────────────────────────────────────

async function procesarPais(codigo, config, opciones = {}) {
  const ahora = new Date().toISOString();
  const forzar = opciones.forzar === true;

  console.log(`\n======================================================`);
  console.log(`=== Backend Pasarela Dinámico: ${config.nombre} (${codigo.toUpperCase()}) ===`);
  console.log(`======================================================\n`);

  const resultadoFinal = {};
  const idsPublicados = new Set();

  /** Agrega la señal una sola vez por país: el id debe ser único en toda la salida. */
  const agregar = (grupo, senal) => {
    if (idsPublicados.has(senal.id)) return;
    idsPublicados.add(senal.id);
    if (!resultadoFinal[grupo]) resultadoFinal[grupo] = [];
    resultadoFinal[grupo].push(senal);
  };

  // 1. LEER CONFIGURACIÓN Y SEPARAR FUENTES
  let canalesManualesRaw = [];
  if (fs.existsSync(config.manualPath)) {
    try {
      canalesManualesRaw = JSON.parse(fs.readFileSync(config.manualPath, 'utf-8'));
    } catch (e) {
      console.warn(`⚠ Advertencia al leer ${config.manualPath}: ${e.message}`);
    }
  }

  const listaM3uAVerificar = [];
  const mapaDailyMotion = {}; // ownerId -> [{ grupo }]

  for (const grupo of canalesManualesRaw) {
    for (const sig of grupo.signals || []) {
      if (sig.url) {
        listaM3uAVerificar.push({ grupo: grupo.name, nombre: sig.name, url: sig.url });
      } else if (sig.dailymotionOwner) {
        if (!mapaDailyMotion[sig.dailymotionOwner]) mapaDailyMotion[sig.dailymotionOwner] = [];
        mapaDailyMotion[sig.dailymotionOwner].push({ grupo: grupo.name });
      }
    }
  }

  // 2. VERIFICAR SEÑALES MANUALES M3U8
  if (listaM3uAVerificar.length > 0) {
    console.log(`Verificando ${listaM3uAVerificar.length} señales de streaming tradicionales...`);
    for (let i = 0; i < listaM3uAVerificar.length; i += BATCH_SIZE) {
      const lote = listaM3uAVerificar.slice(i, i + BATCH_SIZE);
      const resLote = await Promise.all(lote.map(async (c) => ({ ...c, online: await verificarUrl(c.url) })));

      for (const r of resLote) {
        if (r.online) {
          agregar(r.grupo, construirSenal({
            name: r.nombre,
            url: r.url,
            groupName: r.grupo,
            lastChecked: ahora
          }));
        }
      }
    }
  }

  // 3. PROCESAR DAILYMOTION (EXTRACCIÓN DINÁMICA)
  const ownersDMNecesarios = Object.keys(mapaDailyMotion);
  if (ownersDMNecesarios.length > 0) {
    console.log(`\nConsultando transmisiones activas en DailyMotion para ${ownersDMNecesarios.length} cuentas...`);
    const enVivoDM = await obtenerCanalesDailyMotion(ownersDMNecesarios);
    console.log(`✓ DailyMotion reporta ${enVivoDM.length} señales en vivo en este momento.`);

    for (const live of enVivoDM) {
      const gruposOwner = mapaDailyMotion[live.owner];
      if (gruposOwner) {
        for (const { grupo } of gruposOwner) {
          agregar(grupo, construirSenal({
            name: live.title,
            url: '',
            idVideo: live.id,
            logo: live['owner.avatar_120_url'] || '',
            groupName: grupo,
            lastChecked: ahora
          }));
        }
      }
    }
  }

  // 4. PROCESAR LISTA M3U PÚBLICA (IPTV-ORG)
  console.log(`\nDescargando e indexando lista M3U pública (iptv-org: ${config.m3uUrl})...`);
  try {
    const resM3u = await fetchConReintentos(config.m3uUrl, { headers: HTTP_HEADERS });
    if (resM3u.ok) {
      const textoM3u = await resM3u.text();
      const canalesM3U = parsearM3U(textoM3u);

      const urlsExistentes = new Set();
      Object.values(resultadoFinal).flat().forEach(s => { if (s.url) urlsExistentes.add(normalizarUrl(s.url)); });

      const m3uFiltrado = canalesM3U.filter(c => !urlsExistentes.has(normalizarUrl(c.url)));
      console.log(`Verificando ${m3uFiltrado.length} canales públicos de iptv-org...`);

      for (let i = 0; i < m3uFiltrado.length; i += BATCH_SIZE) {
        const lote = m3uFiltrado.slice(i, i + BATCH_SIZE);
        const resLote = await Promise.all(lote.map(async (c) => ({ ...c, online: await verificarUrl(c.url) })));

        for (const r of resLote) {
          if (r.online) {
            agregar('Otros Canales', construirSenal({
              name: r.name,
              url: r.url,
              groupName: 'Otros Canales',
              lastChecked: ahora
            }));
          }
        }
      }
    }
  } catch (errM3u) {
    console.error('⚠ Error con la lista M3U externa, se generará salida con locales/DM:', errM3u.message);
  }

  // 5. CONSTRUIR ESTRUCTURA DE SALIDA
  const totalSenales = Object.values(resultadoFinal).reduce((acc, curr) => acc + curr.length, 0);

  let previo = null;
  let anteriorTotal = 0;
  if (fs.existsSync(config.outputPath)) {
    try {
      previo = JSON.parse(fs.readFileSync(config.outputPath, 'utf-8'));
      anteriorTotal = contarSenales(previo);
    } catch {
      // Ignorar error
    }
  }

  const dir = path.dirname(config.outputPath);
  const latestPath = path.join(dir, 'latest.json');
  const latest = leerJson(latestPath, {});

  /** El JSON que se conserva también debe pasar la validación, aunque venga del formato anterior. */
  const conservarPrevio = () => {
    const completo = completarIds(previo);
    if (JSON.stringify(completo) !== JSON.stringify(previo)) {
      fs.writeFileSync(config.outputPath, JSON.stringify(completo, null, 2));
    }
  };

  // 5.1 Umbral anti-degradación: una caída aislada se ignora; si se repite, se acepta.
  // Una corrida sin ninguna señal nunca se publica (caso siguiente).
  if (!forzar && totalSenales > 0 && debePreservarAnterior(anteriorTotal, totalSenales)) {
    const caidas = (latest[codigo]?.caidasSeguidas || 0) + 1;
    if (caidas < MAX_CAIDAS_SEGUIDAS) {
      console.warn(`\n⚠ Alerta: ${config.nombre} pasó de ${anteriorTotal} a ${totalSenales} señales ` +
        `(< ${Math.round(UMBRAL_DEGRADACION * 100)}%). Se preserva el JSON anterior (caída ${caidas} de ${MAX_CAIDAS_SEGUIDAS}).`);
      conservarPrevio();
      latest[codigo] = { ...latest[codigo], caidasSeguidas: caidas };
      fs.writeFileSync(latestPath, JSON.stringify(latest, null, 2));
      return { preservado: true, anteriorTotal, actualTotal: totalSenales };
    }
    console.warn(`\n⚠ ${config.nombre}: ${caidas} caídas seguidas. Se acepta la baja de ${anteriorTotal} a ${totalSenales} señales.`);
  }

  if (totalSenales === 0 && previo && previo.length > 0) {
    conservarPrevio();
    console.warn(`\n⚠ Alerta: No se encontraron canales online en esta ejecución para ${config.nombre}. Se preserva el archivo de producción previo (${previo.length} grupos).`);
    return { preservado: true, anteriorTotal, actualTotal: totalSenales };
  }

  // 5.2 Diff
  const clavesPrevias = extraerClaves(previo);
  const clavesActuales = extraerClaves(Object.entries(resultadoFinal).map(([name, signals]) => ({ name, signals })));
  let agregadas = 0;
  let eliminadas = 0;
  for (const c of clavesActuales) if (!clavesPrevias.has(c)) agregadas++;
  for (const c of clavesPrevias) if (!clavesActuales.has(c)) eliminadas++;
  console.log(`Diff vs corrida anterior: +${agregadas} / -${eliminadas} (total ${totalSenales}).`);

  // 5.3 Ordenar grupos: "Otros Canales" al final.
  const gruposOrdenados = Object.entries(resultadoFinal).sort(([a], [b]) => {
    if (a === 'Otros Canales') return 1;
    if (b === 'Otros Canales') return -1;
    return 0;
  });

  const jsonSalida = gruposOrdenados.map(([groupName, signals], index) => ({
    id: slugify(groupName),
    name: groupName,
    order: index + 1,
    signals
  }));

  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const jsonFinal = JSON.stringify(jsonSalida, null, 2);
  fs.writeFileSync(config.outputPath, jsonFinal);

  // 5.4 Versiones inmutables + latest.json
  const versionDir = path.join(dir, 'versions');
  if (!fs.existsSync(versionDir)) fs.mkdirSync(versionDir, { recursive: true });
  const stamp = ahora.replace(/[:.]/g, '-');
  const versionFileName = `${codigo}-${stamp}.json`;
  fs.writeFileSync(path.join(versionDir, versionFileName), jsonFinal);
  limpiarVersiones(versionDir, codigo);

  latest[codigo] = {
    version: versionFileName,
    generatedAt: ahora,
    groups: jsonSalida.length,
    signals: totalSenales
  };
  fs.writeFileSync(latestPath, JSON.stringify(latest, null, 2));

  console.log(`\n✅ Archivo de producción generado con éxito en: ${config.outputPath} (${totalSenales} señales)`);
  return { preservado: false, anteriorTotal, actualTotal: totalSenales, agregadas, eliminadas };
}

// ─── PROCESO PRINCIPAL ─────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const forzar = args.includes('--force');
  const argPais = args.find(a => !a.startsWith('--'))?.toLowerCase();

  if (argPais && PAISES[argPais]) {
    await procesarPais(argPais, PAISES[argPais], { forzar });
  } else if (argPais && !PAISES[argPais]) {
    console.error(`❌ País desconocido: "${argPais}". Países válidos: ${Object.keys(PAISES).join(', ')}`);
    process.exit(1);
  } else {
    for (const [codigo, config] of Object.entries(PAISES)) {
      await procesarPais(codigo, config, { forzar });
    }
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('\n❌ Fallo crítico en el script:', err.message);
    process.exit(1);
  });
}

module.exports = {
  PAISES,
  UMBRAL_DEGRADACION,
  slugify,
  normalizarUrl,
  generarId,
  construirSenal,
  debePreservarAnterior,
  completarIds,
  contarSenales,
  extraerClaves,
  parsearM3U,
  verificarUrl,
  procesarPais
};