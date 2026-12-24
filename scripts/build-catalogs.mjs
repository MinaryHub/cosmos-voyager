#!/usr/bin/env node
/**
 * Builds compact real-astronomy static catalogs for COSMOS VOYAGER from official archives:
 *  1. NASA Exoplanet Archive (pscomppars)  -> data/exoplanets.cols.json  (ALL ~6,400+ confirmed exoplanets)
 *  2. OpenNGC (NGC.csv + addendum.csv)     -> data/openngc.cols.json     (ALL ~14,000 NGC/IC/Messier DSOs)
 *  3. CDS SIMBAD TAP (Pulsars & BHs)       -> data/exotic.cols.json      (ALL ~4,000 pulsars & black holes)
 *  4. CDS SIMBAD TAP (Naked-eye & Nearby)  -> data/stars-sky.cols.json + stars-rest.cols.json (~11,000 real stars with parallax)
 *  5. CDS SIMBAD TAP (3D galaxies & QSOs)  -> data/galaxies-3d.cols.json
 *
 * Files are written column by column, see ./columns.mjs.
 *
 * Distances go through ./distances.mjs; the last column of each deep-sky row (distQ) says how they are known:
 *   0 = measured, 1 = redshift (Hubble flow), 2 = estimated (no measurement exists in the source catalogue)
 *
 * Offline mode: `node scripts/build-catalogs.mjs --offline [--ongc=NGC.csv,addendum.csv]` re-derives distances from
 * the files already in data/ (and OpenNGC CSVs on disk) without contacting any archive.
 *
 * Star gaps: `node scripts/build-catalogs.mjs --fill-stars` keeps every file as it is and only asks SIMBAD for the
 * naked-eye stars that data/ still lacks (scripts/naked-eye-gaps.json).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

import {
  PC_TO_LY, KNOWN, KNOWN_GAL3D_MLY, Q_MEASURED, Q_REDSHIFT, Q_ESTIMATED, redshiftToComovingLy,
  hostDistance, galaxyDistanceFromVelocity, estimateDiskDistance, angSepDeg
} from './distances.mjs';
import { packColumns, unpackColumns, packStars, unpackStars } from './columns.mjs';

const fileOf = (name) => path.join(DATA_DIR, `${name}.cols.json`);
function save(name, payload) {
  fs.writeFileSync(fileOf(name), JSON.stringify(payload));
  return `${fileOf(name)} (${(fs.statSync(fileOf(name)).size / 1024).toFixed(1)} KB)`;
}
const load = (name) => JSON.parse(fs.readFileSync(fileOf(name), 'utf8'));
const writeCatalog = (name, { items, ...meta }) => save(name, { ...meta, cols: packColumns(items) });
function readCatalog(name) {
  const { cols, ...meta } = load(name);
  return { ...meta, items: unpackColumns(cols) };
}
const source = (name) => JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), `${name}.json`), 'utf8'));
function writeStars(payload) {
  const { sky, rest } = packStars({ ...payload, figures: constellationFigures(payload.items) });
  return `${save('stars-sky', sky)} + ${save('stars-rest', rest)}`;
}
const readStars = () => unpackStars(load('stars-sky'), load('stars-rest'));

const C_KMS = 299792.458;

function round(v, d = 3) {
  if (!Number.isFinite(v)) return null;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function parseRA(hms) {
  if (!hms) return null;
  const p = hms.trim().split(':').map(Number);
  if (p.length < 2 || p.some(Number.isNaN)) return null;
  return (p[0] + p[1] / 60 + (p[2] || 0) / 3600) * 15;
}

function parseDec(dms) {
  if (!dms) return null;
  const s = dms.trim();
  const sign = s.startsWith('-') ? -1 : 1;
  const p = s.replace(/^[+-]/, '').split(':').map(Number);
  if (p.length < 2 || p.some(Number.isNaN)) return null;
  return sign * (p[0] + p[1] / 60 + (p[2] || 0) / 3600);
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'COSMOS-VOYAGER/2.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.slice(0, 120)}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'COSMOS-VOYAGER/2.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.slice(0, 120)}`);
  return res.text();
}

// 1) NASA Exoplanet Archive (ALL confirmed exoplanets grouped by host star)
async function buildExoplanets() {
  console.log('1/4 Fetching NASA Exoplanet Archive (pscomppars)...');
  const adql = [
    'select pl_name,hostname,ra,dec,sy_dist,pl_orbper,pl_orbsmax,pl_rade,pl_bmasse,pl_eqt,pl_orbeccen,st_teff,st_rad,st_mass,st_spectype,disc_year',
    'from pscomppars where ra is not null and dec is not null'
  ].join(' ');
  const url = `https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${encodeURIComponent(adql)}&format=json`;
  const rows = await fetchJson(url);

  const hosts = new Map();
  let planetCount = 0;
  for (const r of rows) {
    if (!r.hostname || !r.pl_name) continue;
    let h = hosts.get(r.hostname);
    if (!h) {
      const known = Number.isFinite(r.sy_dist) && r.sy_dist > 0;
      const distLy = known ? r.sy_dist * PC_TO_LY : estimateDiskDistance(r.hostname, r.ra, r.dec, { scaleHeight: 900, reach: 4000 }).ly;
      h = {
        distQ: known ? Q_MEASURED : Q_ESTIMATED,
        name: r.hostname,
        ra: round(r.ra, 4),
        dec: round(r.dec, 4),
        distLy: round(distLy, 2),
        sp: (r.st_spectype || '').trim().slice(0, 10) || '',
        teff: Number.isFinite(r.st_teff) ? Math.round(r.st_teff) : null,
        rad: round(r.st_rad, 2),
        mass: round(r.st_mass, 2),
        planets: []
      };
      hosts.set(r.hostname, h);
    }
    const perYr = Number.isFinite(r.pl_orbper) && r.pl_orbper > 0 ? round(r.pl_orbper / 365.25, 5) : null;
    h.planets.push([
      r.pl_name,
      perYr,
      round(r.pl_orbsmax, 4),
      round(r.pl_rade, 2),
      round(r.pl_bmasse, 2),
      Number.isFinite(r.pl_eqt) ? Math.round(r.pl_eqt) : null,
      round(r.pl_orbeccen, 3),
      Number.isFinite(r.disc_year) ? r.disc_year : null
    ]);
    planetCount++;
  }

  // Sort systems by distance (nearest first) and sort each system's planets by orbital semi-major axis / period
  const list = [...hosts.values()]
    .sort((a, b) => (a.distLy || 1e9) - (b.distLy || 1e9))
    .map((h) => {
      h.planets.sort((a, b) => ((a[2] ?? a[1] ?? 999) - (b[2] ?? b[1] ?? 999)));
      return [h.name, h.ra, h.dec, h.distLy, h.sp, h.teff, h.rad, h.mass, h.planets, h.distQ];
    });

  const payload = {
    source: 'NASA Exoplanet Archive (pscomppars)',
    updated: new Date().toISOString().slice(0, 10),
    planetCount,
    hostCount: list.length,
    fields: ['host', 'ra', 'dec', 'distLy', 'sp', 'teff', 'radSol', 'massSol', 'planets[name,periodYr,smaAU,radE,massE,eqT,ecc,year]', 'distQ'],
    items: list
  };
  console.log(`  -> Wrote ${writeCatalog('exoplanets', payload)}: ${planetCount} exoplanets across ${list.length} host stars`);
}

// 2) OpenNGC (ALL NGC + IC + Messier deep-sky objects)
async function buildOpenNGC() {
  console.log('2/4 Fetching OpenNGC (NGC.csv + addendum.csv)...');
  const local = (process.argv.find((a) => a.startsWith('--ongc=')) || '').slice(7).split(',').filter(Boolean);
  const [ngcCsv, addCsv = ''] = local.length ? local.map((f) => fs.readFileSync(f, 'utf8')) : await Promise.all([
    fetchText('https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/NGC.csv'),
    fetchText('https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/addendum.csv')
  ]);

  const KEEP_TYPES = new Set([
    'G', 'GPair', 'GTrpl', 'GGroup', // Galaxies & groups
    'PN', 'HII', 'EmN', 'RfN', 'Neb', 'SNR', 'DrkN', 'Cl+N', // Nebulae
    'GCl', 'OCl' // Star clusters
  ]);

  const items = [];
  const seen = new Set();

  for (const csv of [ngcCsv, addCsv]) {
    const lines = csv.split(/\r?\n/);
    const header = lines[0].split(';');
    const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const cols = line.split(';');
      const rawName = (cols[idx.Name] || '').trim();
      const type = (cols[idx.Type] || '').trim();
      if (!rawName || !KEEP_TYPES.has(type)) continue;
      const ra = parseRA(cols[idx.RA]);
      const dec = parseDec(cols[idx.Dec]);
      if (ra === null || dec === null) continue;

      // Normalize display ID (e.g. NGC0224 -> NGC 224, IC0002 -> IC 2)
      const dispId = rawName.replace(/^(NGC|IC)0+(\d)/, '$1 $2').replace(/^(NGC|IC)(\d)/, '$1 $2');
      if (seen.has(dispId)) continue;
      seen.add(dispId);

      const mNum = (cols[idx.M] || '').trim().replace(/^0+/, '');
      const messier = mNum ? `M${mNum}` : '';
      const common = (cols[idx['Common names']] || '').split(',')[0].trim();
      const label = messier && common ? `${messier} · ${common}` : (messier || common || '');

      const vMag = parseFloat(cols[idx['V-Mag']]);
      const bMag = parseFloat(cols[idx['B-Mag']]);
      const mag = Number.isFinite(vMag) ? round(vMag, 2) : Number.isFinite(bMag) ? round(bMag, 2) : null;
      const majAx = parseFloat(cols[idx.MajAx]);
      const z = parseFloat(cols[idx.Redshift]);
      const radVel = parseFloat(cols[idx.RadVel]);
      const pax = parseFloat(cols[idx.Pax]);
      const minAx = parseFloat(cols[idx.MinAx]);
      const posAng = parseFloat(cols[idx.PosAng]);
      const hubble = (cols[idx.Hubble] || '').trim().slice(0, 10);

      // Best physical distance (never a parallax for a galaxy, never a redshift for a Milky Way object)
      const isGal = type === 'G' || type === 'GPair' || type === 'GTrpl' || type === 'GGroup';
      let d = KNOWN[dispId] ? { ly: KNOWN[dispId], q: Q_MEASURED } : null;
      if (!d && isGal) {
        const v = Number.isFinite(radVel) ? radVel : Number.isFinite(z) ? z * C_KMS : NaN;
        if (Number.isFinite(z) && z > 0.03) d = { ly: redshiftToComovingLy(z), q: Q_REDSHIFT };
        else d = galaxyDistanceFromVelocity(dispId, ra, dec, v);
        // No redshift at all: brightness-based estimate
        if (!d) d = { ly: Math.min(2.5e9, Math.max(2e7, 3.5e7 * Math.pow(10, ((mag ?? 14.0) - 11.5) * 0.2))), q: Q_ESTIMATED };
      }
      if (!d) d = hostDistance(dispId, ra, dec, type === 'GCl');
      if (!d && Number.isFinite(pax) && pax > 0.05) d = { ly: (1000 / pax) * PC_TO_LY, q: Q_MEASURED };
      if (!d) d = estimateDiskDistance(dispId, ra, dec, type === 'GCl' ? { scaleHeight: 9000, reach: 60000 } : { scaleHeight: 260, reach: 12000 });
      const distLy = d.ly;

      items.push([
        dispId,
        label,
        type,
        round(ra, 4),
        round(dec, 4),
        Math.round(distLy),
        mag,
        Number.isFinite(majAx) ? round(majAx, 2) : null,
        hubble,
        isGal && Number.isFinite(minAx) ? round(minAx, 2) : null,
        isGal && Number.isFinite(posAng) ? Math.round(posAng) : null,
        d.q
      ]);
    }
  }

  // Sort Messier + brightest objects first for fast search & LOD rendering
  items.sort((a, b) => {
    const aM = a[1].startsWith('M') ? 0 : 1;
    const bM = b[1].startsWith('M') ? 0 : 1;
    if (aM !== bM) return aM - bM;
    return (a[6] ?? 22) - (b[6] ?? 22);
  });

  const payload = {
    source: 'OpenNGC (NGC/IC/Messier)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    fields: ['id', 'label', 'type', 'ra', 'dec', 'distLy', 'mag', 'majArcmin', 'morph', 'minArcmin', 'posAngle', 'distQ'],
    items
  };
  console.log(`  -> Wrote ${writeCatalog('openngc', payload)}: ${items.length} NGC/IC/Messier objects`);
}

// 3) CDS SIMBAD Pulsars & Black Holes (ALL cataloged pulsars + BHs)
async function buildExotic() {
  console.log('3/4 Fetching SIMBAD Pulsars & Black Holes...');
  const adql = `
    SELECT TOP 6000 main_id, otype, ra, dec, plx_value, rvz_redshift, sp_type
    FROM basic
    WHERE ra IS NOT NULL AND dec IS NOT NULL
      AND (otype = 'PSR' OR otype = 'BH' OR otype = 'BH?' OR otype = 'X' AND main_id LIKE 'Cyg X%' OR otype = 'HXB')
    ORDER BY nbref DESC
  `.replace(/\s+/g, ' ').trim();
  const url = `https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(adql)}`;
  const res = await fetchJson(url);
  const items = [];
  for (const row of res.data || []) {
    const [rawId, otype, ra, dec, plx, z, sp] = row;
    if (!rawId || !Number.isFinite(ra) || !Number.isFinite(dec)) continue;
    const id = String(rawId).replace(/\s+/g, ' ').trim();
    let d = null;
    if (Number.isFinite(plx) && plx > 0.05) d = { ly: Math.min(2e5, (1000 / plx) * PC_TO_LY), q: Q_MEASURED };
    else if (Number.isFinite(z) && z > 0.001) d = { ly: redshiftToComovingLy(z), q: Q_REDSHIFT };
    const kind = (otype === 'BH' || otype === 'BH?' || otype === 'HXB') ? 'BH' : 'PSR';
    if (!d) d = exoticDistance(id, kind, ra, dec);
    items.push([id, kind, round(ra, 4), round(dec, 4), Math.round(d.ly), (sp || '').trim().slice(0, 10), d.q]);
  }
  writeExotic(items);
}

// Pulsars & X-ray binaries without parallax: host galaxy / globular cluster membership first, disk model last
let globulars = null;
function exoticDistance(id, kind, ra, dec) {
  if (!globulars) {
    globulars = readCatalog('openngc').items.filter((n) => n[2] === 'GCl' && n[11] === Q_MEASURED && n[5] < 3e5);
  }
  const host = hostDistance(id, ra, dec);
  if (host) return host;
  const gc = globulars.find((n) => angSepDeg(ra, dec, n[3], n[4]) < 0.08);
  if (gc) return { ly: gc[5], q: Q_MEASURED };
  return estimateDiskDistance(id, ra, dec, { scaleHeight: kind === 'BH' ? 700 : 1300, reach: 15000 });
}

function writeExotic(items) {
  const payload = {
    source: 'CDS SIMBAD (Pulsars & Black Holes)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    fields: ['id', 'kind', 'ra', 'dec', 'distLy', 'sp', 'distQ'],
    items
  };
  console.log(`  -> Wrote ${writeCatalog('exotic', payload)}: ${items.length} pulsars & black holes`);
}

// 4) CDS SIMBAD Naked-Eye & Bright Real Stars (V <= 6.5) + Nearest Real Stars (within ~65 ly)
async function buildBrightStars() {
  console.log('4/4 Fetching SIMBAD Naked-Eye (V <= 6.5) & Nearest Real Stars (plx >= 50 mas)...');
  const qBright = `
    SELECT TOP 9500 b.main_id, b.ra, b.dec, b.plx_value, b.sp_type, f.V, b.pmra, b.pmdec
    FROM allfluxes AS f
    JOIN basic AS b ON b.oid = f.oidref
    WHERE f.V <= 6.5 AND b.ra IS NOT NULL AND b.dec IS NOT NULL AND b.plx_value > 0.08
    ORDER BY V ASC
  `.replace(/\s+/g, ' ').trim();
  const qNear = `
    SELECT TOP 2500 main_id, ra, dec, plx_value, sp_type, pmra, pmdec
    FROM basic
    WHERE plx_value >= 50 AND ra IS NOT NULL AND dec IS NOT NULL
    ORDER BY plx_value DESC
  `.replace(/\s+/g, ' ').trim();

  const [resBright, resNear] = await Promise.all([
    fetchJson(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(qBright)}`),
    fetchJson(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(qNear)}`)
  ]);

  const items = [];
  const seen = new Set();
  for (const row of resBright.data || []) {
    const [rawId, ra, dec, plx, sp, vMag, pmra, pmdec] = row;
    if (!rawId || !Number.isFinite(ra) || !Number.isFinite(dec) || !Number.isFinite(plx) || plx <= 0) continue;
    const id = String(rawId).replace(/^\*\s+/, '').replace(/\s+/g, ' ').trim();
    if (seen.has(id)) continue;
    seen.add(id);
    items.push([
      id,
      round(ra, 4),
      round(dec, 4),
      round((1000 / plx) * PC_TO_LY, 2),
      round(vMag, 2),
      (sp || '').trim().slice(0, 10),
      round(pmra, 1),
      round(pmdec, 1)
    ]);
  }
  for (const row of resNear.data || []) {
    const [rawId, ra, dec, plx, sp, pmra, pmdec] = row;
    if (!rawId || !Number.isFinite(ra) || !Number.isFinite(dec) || !Number.isFinite(plx) || plx <= 0) continue;
    const id = String(rawId).replace(/^\*\s+/, '').replace(/\s+/g, ' ').trim();
    if (seen.has(id)) continue;
    seen.add(id);
    items.push([
      id,
      round(ra, 4),
      round(dec, 4),
      round((1000 / plx) * PC_TO_LY, 2),
      null,
      (sp || '').trim().slice(0, 10),
      round(pmra, 1),
      round(pmdec, 1)
    ]);
  }

  await fillNakedEyeGaps(items);
  addMissingBrightStars(items);

  const payload = {
    source: 'CDS SIMBAD / Hipparcos / Gaia (Naked-Eye & Nearby Stars)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    fields: ['id', 'ra', 'dec', 'distLy', 'magV', 'sp', 'pmra', 'pmdec'],
    items
  };
  console.log(`  -> Wrote ${writeStars(payload)}: ${items.length} real bright/nearby stars`);
}

// 5) Real 3D Cosmic Web — 20,000 Spectroscopic Galaxies & Quasars (Local Supercluster -> Laniakea -> Sloan Great Wall -> High-z)
async function buildGalaxies3D() {
  console.log('5/5 Fetching SIMBAD 3D Spectroscopic Galaxies & Quasars (Cosmic Web)...');
  // Stratified by redshift shell so nearby superclusters (Virgo, Coma, Laniakea, Shapley) AND deep cosmic web are densely represented!
  const qNear = `
    SELECT TOP 12000 main_id, ra, dec, rvz_redshift, otype
    FROM basic
    WHERE otype = 'G' AND rvz_redshift > 0.0006 AND rvz_redshift <= 0.06 AND ra IS NOT NULL AND dec IS NOT NULL
    ORDER BY nbref DESC
  `.replace(/\s+/g, ' ').trim();
  const qMid = `
    SELECT TOP 6000 main_id, ra, dec, rvz_redshift, otype
    FROM basic
    WHERE otype = 'G' AND rvz_redshift > 0.06 AND rvz_redshift <= 0.6 AND ra IS NOT NULL AND dec IS NOT NULL
    ORDER BY nbref DESC
  `.replace(/\s+/g, ' ').trim();
  const qQso = `
    SELECT TOP 2500 main_id, ra, dec, rvz_redshift, otype
    FROM basic
    WHERE otype = 'QSO' AND rvz_redshift > 0.1 AND rvz_redshift <= 7.5 AND ra IS NOT NULL AND dec IS NOT NULL
    ORDER BY nbref DESC
  `.replace(/\s+/g, ' ').trim();

  const [rNear, rMid, rQso] = await Promise.all([
    fetchJson(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(qNear)}`),
    fetchJson(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(qMid)}`),
    fetchJson(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(qQso)}`)
  ]);

  const items = [];
  const seen = new Set();
  for (const res of [rNear, rMid, rQso]) {
    for (const row of res.data || []) {
      const [rawId, ra, dec, z, otype] = row;
      if (!rawId || !Number.isFinite(ra) || !Number.isFinite(dec) || !Number.isFinite(z) || z <= 0) continue;
      const id = String(rawId).replace(/\s+/g, ' ').trim();
      if (seen.has(id)) continue;
      seen.add(id);
      const distMly = gal3dDistanceMly(id, ra, dec, z, otype === 'QSO');
      if (!Number.isFinite(distMly) || distMly <= 0) continue;
      // Compact 5-tuple: [id, raDeg, decDeg, distMly, kind(0=G, 1=QSO)]
      items.push([id, round(ra, 3), round(dec, 3), round(distMly, distMly < 10 ? 3 : 1), otype === 'QSO' ? 1 : 0]);
    }
  }
  writeGalaxies3D(items);
}

function gal3dDistanceMly(id, ra, dec, z, isQso) {
  if (KNOWN_GAL3D_MLY[id]) return KNOWN_GAL3D_MLY[id];
  const ngc = KNOWN[id.replace(/^(NGC|IC)\s+/, '$1 ')];
  if (ngc) return ngc / 1e6;
  const d = !isQso && z < 0.045 ? galaxyDistanceFromVelocity(id, ra, dec, z * C_KMS) : { ly: redshiftToComovingLy(z) };
  return d.ly / 1e6;
}

function writeGalaxies3D(items) {

  const payload = {
    source: 'CDS SIMBAD / SDSS / HyperLEDA (3D Spectroscopic Galaxies & Quasars)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    refined: true,
    fields: ['id', 'ra', 'dec', 'distMly', 'isQso'],
    items
  };
  console.log(`  -> Wrote ${writeCatalog('galaxies-3d', payload)}: ${items.length} real 3D galaxies & quasars`);
}

// Naked-eye neighbours that come from the parallax query, which has no magnitudes (V from XHIP, VizieR V/137D)
const HIPPARCOS_V = {
  'gam Cep': 3.21, 'iot Per': 4.05, '36 UMa': 4.82, 'del Tri': 4.84, 'm Tau': 4.91, '111 Tau': 5, '47 UMa': 5.03, '9 Pup': 5.16,
  'b Aql': 5.17, 'psi05 Aur': 5.24, 'HD 55575': 5.54, 'HD 3443': 5.57, 'HD 190360': 5.73, 'HD 16160': 5.79, 'psi Ser': 5.86,
  'HD 193664': 5.91, 'rho01 Cnc': 5.96, 'HD 111395': 6.29, 'HD 182488': 6.37, 'HD 158633': 6.44, 'HD 115404': 6.49, 'HD 122064': 6.49
};

// Naked-eye doubles that SIMBAD lists without a parallax on the combined entry (Hipparcos values)
function addMissingBrightStars(items) {
  const rows = [
    ['alf Cru', 186.6496, -63.0991, 322, 0.76, 'B0.5IV', -35.8, -14.9],
    ['del Vel', 131.1759, -54.7088, 80.6, 1.95, 'A1Va', 28.8, -104.1],
    ['gam Leo', 154.9931, 19.8415, 130, 2.01, 'K1III', 304.3, -154.3],
    ['alf Her', 258.6619, 14.3903, 360, 3.06, 'M5Ib', -7.3, 36.1],
    ['gam CrB', 235.6857, 26.2956, 146, 3.84, 'B9V', -112.2, 48.6],
    ['eta UMi', 244.3761, 75.7553, 97, 4.95, 'F0V', -91.2, 258.2]
  ];
  const known = new Set(items.map((s) => s[0]));
  for (const row of rows) if (!known.has(row[0])) items.push(row);
  for (const s of items) if (s[4] === null && HIPPARCOS_V[s[0]]) s[4] = HIPPARCOS_V[s[0]];
  items.sort((a, b) => (a[4] ?? 99) - (b[4] ?? 99));
}

// The brightest catalogue star within an arcminute of a place
function starFinder(items) {
  const rows = new Map();
  for (const s of items) {
    if (s[4] === null) continue;
    const k = Math.floor(s[2]);
    if (!rows.has(k)) rows.set(k, []);
    rows.get(k).push(s);
  }
  return (ra, dec) => {
    let best = null;
    for (let k = Math.floor(dec) - 1; k <= Math.floor(dec) + 1; k++) {
      for (const s of rows.get(k) || []) if (angSepDeg(ra, dec, s[1], s[2]) < 1 / 60 && (!best || s[4] < best[4])) best = s;
    }
    return best;
  };
}

// Stars that the magnitude query misses because SIMBAD keeps no V for them: asked for by Hipparcos number
async function fillNakedEyeGaps(items) {
  const { v } = source('naked-eye-gaps'), hips = Object.keys(v), byId = new Map(items.map((s) => [s[0], s]));
  let added = 0;
  for (let i = 0; i < hips.length; i += 150) {
    const adql = `
      SELECT i.id, b.main_id, b.ra, b.dec, b.plx_value, b.sp_type, b.pmra, b.pmdec
      FROM ident AS i JOIN basic AS b ON b.oid = i.oidref
      WHERE i.id IN (${hips.slice(i, i + 150).map((h) => `'HIP ${h}'`).join(', ')})
    `.replace(/\s+/g, ' ').trim();
    const res = await fetchJson(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(adql)}`);
    const known = starFinder(items);
    for (const [hip, rawId, ra, dec, plx, sp, pmra, pmdec] of res.data || []) {
      if (!Number.isFinite(plx) || plx <= 0.08 || known(ra, dec)) continue;
      const id = String(rawId).replace(/^\*\s+/, '').replace(/\s+/g, ' ').trim(), mag = v[hip.replace(/\D+/g, '')];
      if (byId.has(id)) byId.get(id)[4] = mag; // came with the nearest stars, which have no magnitude
      else items.push([id, round(ra, 4), round(dec, 4), round((1000 / plx) * PC_TO_LY, 2), mag, (sp || '').trim().slice(0, 10), round(pmra, 1), round(pmdec, 1)]);
      added++;
    }
  }
  console.log(`  -> ${added} of ${hips.length} naked-eye stars without a V magnitude in SIMBAD filled in`);
}

// The 88 IAU figures as chains of catalogue rows. A corner that is not in the catalogue is passed over, its neighbours joined
function constellationFigures(items) {
  const { figures, places } = source('constellation-figures'), find = starFinder(items), missing = [];
  const corner = (hip) => {
    const s = find(...places[hip]);
    if (!s) missing.push(hip);
    return s;
  };
  const out = figures.map(([, name, chains]) => [name, chains.map((c) => c.map(corner).filter(Boolean)).filter((c) => c.length > 1)])
    .filter(([, chains]) => chains.length);
  if (missing.length) console.log(`  -> constellation corners without a catalogue star: HIP ${[...new Set(missing)].join(', ')}`);
  return out;
}

// Re-derive distances from the committed files (no network)
function refineOffline() {
  const exo = readCatalog('exoplanets');
  for (const h of exo.items) {
    if (h[9] !== undefined) continue;
    const missing = h[3] === 320;
    if (missing) h[3] = round(estimateDiskDistance(h[0], h[1], h[2], { scaleHeight: 900, reach: 4000 }).ly, 2);
    h[9] = missing ? Q_ESTIMATED : Q_MEASURED;
  }
  if (!exo.fields.includes('distQ')) exo.fields.push('distQ');
  writeCatalog('exoplanets', exo);

  writeExotic(readCatalog('exotic').items.map(([id, kind, ra, dec, ly, sp, q]) => {
    if (q !== undefined) return [id, kind, ra, dec, ly, sp, q];
    const d = ly === 8500 ? exoticDistance(id, kind, ra, dec) : { ly, q: ly > 3e6 ? Q_REDSHIFT : Q_MEASURED };
    return [id, kind, ra, dec, Math.round(d.ly), sp, d.q];
  }));

  const stars = readStars();
  addMissingBrightStars(stars.items);
  stars.count = stars.items.length;
  writeStars(stars);

  const gal = readCatalog('galaxies-3d');
  if (!gal.refined) {
    writeGalaxies3D(gal.items.map(([id, ra, dec, mly, qso]) => {
      const z = redshiftFromComovingLy(mly * 1e6);
      const d = gal3dDistanceMly(id, ra, dec, z, qso === 1);
      return [id, ra, dec, round(d, d < 10 ? 3 : 1), qso];
    }));
  }
}

function redshiftFromComovingLy(ly) {
  if (ly < 2.9e7) return ly / 1.4525e10; // the linear law these rows were built with
  let lo = 0, hi = 12;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (redshiftToComovingLy(mid) < ly) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

async function main() {
  const t0 = Date.now();
  if (process.argv.includes('--fill-stars')) {
    const stars = readStars();
    await fillNakedEyeGaps(stars.items);
    stars.count = stars.items.length;
    stars.updated = new Date().toISOString().slice(0, 10);
    console.log(`  -> Wrote ${writeStars(stars)}: ${stars.count} real bright/nearby stars`);
    return;
  }
  if (process.argv.includes('--offline')) {
    if (process.argv.some((a) => a.startsWith('--ongc='))) await buildOpenNGC();
    refineOffline();
    return;
  }
  await buildExoplanets();
  await buildOpenNGC();
  await buildExotic();
  await buildBrightStars();
  await buildGalaxies3D();
  console.log(`All 5 real astronomical catalogs built in ${((Date.now() - t0) / 1000).toFixed(1)}s!`);
}

main().catch((err) => {
  console.error('Catalog build failed:', err);
  process.exit(1);
});
