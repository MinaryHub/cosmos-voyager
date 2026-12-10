#!/usr/bin/env node
/**
 * Builds compact real-astronomy static catalogs for COSMOS VOYAGER from official archives:
 *  1. NASA Exoplanet Archive (pscomppars)  -> data/exoplanets.json  (ALL ~6,400+ confirmed exoplanets)
 *  2. OpenNGC (NGC.csv + addendum.csv)     -> data/openngc.json     (ALL ~14,000 NGC/IC/Messier DSOs)
 *  3. CDS SIMBAD TAP (Pulsars & BHs)       -> data/exotic.json      (ALL ~4,000 pulsars & black holes)
 *  4. CDS SIMBAD TAP (Naked-eye & Nearby)  -> data/bright-stars.json (~9,000+ real stars with parallax)
 */

import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const PC_TO_LY = 3.261563777;

// Standard Planck 2018 Lambda-CDM comoving distance (light-years) for redshift z
function redshiftToComovingLy(z) {
  if (!Number.isFinite(z) || z <= 0) return null;
  if (z < 0.002) {
    // Low-z Hubble law: d = c*z / H0 (H0 = 67.4 km/s/Mpc -> c/H0 = 14.525 Gly)
    return z * 1.4525e10;
  }
  const cOverH0Ly = 1.4525e10; // c / (67.4 km/s/Mpc) in light-years
  const Om = 0.315;
  const Ol = 0.685;
  const steps = Math.min(200, Math.max(24, Math.ceil(z * 40)));
  const dz = z / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const zi = (i + 0.5) * dz;
    const zp1 = 1 + zi;
    sum += dz / Math.sqrt(Om * zp1 * zp1 * zp1 + Ol);
  }
  return cOverH0Ly * sum;
}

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
      const distLy = Number.isFinite(r.sy_dist) && r.sy_dist > 0 ? r.sy_dist * PC_TO_LY : 320;
      h = {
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
      return [h.name, h.ra, h.dec, h.distLy, h.sp, h.teff, h.rad, h.mass, h.planets];
    });

  const payload = {
    source: 'NASA Exoplanet Archive (pscomppars)',
    updated: new Date().toISOString().slice(0, 10),
    planetCount,
    hostCount: list.length,
    fields: ['host', 'ra', 'dec', 'distLy', 'sp', 'teff', 'radSol', 'massSol', 'planets[name,periodYr,smaAU,radE,massE,eqT,ecc,year]'],
    items: list
  };
  const outPath = path.join(DATA_DIR, 'exoplanets.json');
  fs.writeFileSync(outPath, JSON.stringify(payload));
  console.log(`  -> Wrote ${outPath}: ${planetCount} exoplanets across ${list.length} host stars (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
}

// 2) OpenNGC (ALL NGC + IC + Messier deep-sky objects)
async function buildOpenNGC() {
  console.log('2/4 Fetching OpenNGC (NGC.csv + addendum.csv)...');
  const [ngcCsv, addCsv] = await Promise.all([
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
      const hubble = (cols[idx.Hubble] || '').trim().slice(0, 10);

      // Compute best physical distance in light-years
      let distLy = null;
      if (Number.isFinite(pax) && pax > 0.05) {
        distLy = (1000 / pax) * PC_TO_LY;
      } else if (Number.isFinite(z) && z > 0.00015) {
        distLy = redshiftToComovingLy(z);
      } else if (Number.isFinite(radVel) && radVel > 80) {
        distLy = (radVel / 67.4) * 1e6 * PC_TO_LY;
      } else if (type === 'G' || type === 'GPair' || type === 'GTrpl' || type === 'GGroup') {
        // Empirical magnitude-distance estimate when redshift is absent in OpenNGC
        const mEst = mag !== null ? mag : 14.0;
        distLy = Math.min(2.5e9, Math.max(4e6, 3.5e7 * Math.pow(10, (mEst - 11.5) * 0.2)));
      } else if (type === 'GCl') {
        distLy = 32000;
      } else {
        distLy = 3800;
      }

      items.push([
        dispId,
        label,
        type,
        round(ra, 4),
        round(dec, 4),
        Math.round(distLy),
        mag,
        Number.isFinite(majAx) ? round(majAx, 2) : null,
        hubble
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
    fields: ['id', 'label', 'type', 'ra', 'dec', 'distLy', 'mag', 'majArcmin', 'morph'],
    items
  };
  const outPath = path.join(DATA_DIR, 'openngc.json');
  fs.writeFileSync(outPath, JSON.stringify(payload));
  console.log(`  -> Wrote ${outPath}: ${items.length} NGC/IC/Messier objects (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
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
    let distLy = 8500;
    if (Number.isFinite(plx) && plx > 0.05) {
      distLy = Math.min(2e5, (1000 / plx) * PC_TO_LY);
    } else if (Number.isFinite(z) && z > 0.001) {
      distLy = redshiftToComovingLy(z);
    }
    const kind = (otype === 'BH' || otype === 'BH?' || otype === 'HXB') ? 'BH' : 'PSR';
    items.push([id, kind, round(ra, 4), round(dec, 4), Math.round(distLy), (sp || '').trim().slice(0, 10)]);
  }
  const payload = {
    source: 'CDS SIMBAD (Pulsars & Black Holes)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    fields: ['id', 'kind', 'ra', 'dec', 'distLy', 'sp'],
    items
  };
  const outPath = path.join(DATA_DIR, 'exotic.json');
  fs.writeFileSync(outPath, JSON.stringify(payload));
  console.log(`  -> Wrote ${outPath}: ${items.length} pulsars & black holes (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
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

  const payload = {
    source: 'CDS SIMBAD / Hipparcos / Gaia (Naked-Eye & Nearby Stars)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    fields: ['id', 'ra', 'dec', 'distLy', 'magV', 'sp', 'pmra', 'pmdec'],
    items
  };
  const outPath = path.join(DATA_DIR, 'bright-stars.json');
  fs.writeFileSync(outPath, JSON.stringify(payload));
  console.log(`  -> Wrote ${outPath}: ${items.length} real bright/nearby stars (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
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
      const distMly = redshiftToComovingLy(z) / 1e6;
      if (!Number.isFinite(distMly) || distMly <= 0) continue;
      // Compact 5-tuple: [id, raDeg, decDeg, distMly, kind(0=G, 1=QSO)]
      items.push([id, round(ra, 3), round(dec, 3), round(distMly, 1), otype === 'QSO' ? 1 : 0]);
    }
  }

  const payload = {
    source: 'CDS SIMBAD / SDSS / HyperLEDA (3D Spectroscopic Galaxies & Quasars)',
    updated: new Date().toISOString().slice(0, 10),
    count: items.length,
    fields: ['id', 'ra', 'dec', 'distMly', 'isQso'],
    items
  };
  const outPath = path.join(DATA_DIR, 'galaxies-3d.json');
  fs.writeFileSync(outPath, JSON.stringify(payload));
  console.log(`  -> Wrote ${outPath}: ${items.length} real 3D galaxies & quasars (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
}

async function main() {
  const t0 = Date.now();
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
