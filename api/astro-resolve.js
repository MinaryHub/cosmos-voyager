/**
 * COSMOS VOYAGER — Live Federated Astronomy Resolver API (Vercel Serverless Function)
 * Resolves virtually any known celestial object in the universe by querying:
 *  - CDS Sesame & SIMBAD TAP (18M+ stars, galaxies, nebulae, pulsars, black holes, quasars)
 *  - NASA Exoplanet Archive TAP (6,400+ confirmed exoplanets + full host star planetary systems)
 *  - NASA/IPAC NED (1B+ extragalactic objects, high-z JWST galaxies & quasars)
 *  - JPL Small-Body Database (1.4M+ Solar System asteroids, comets, dwarf planets, TNOs)
 * Returns normalized 3D coordinates, ΛCDM comoving distance, physical metadata & real telescope HiPS2FITS photo URLs.
 */

const PC_TO_LY = 3.261563777;

const KOREAN_ALIASES = new Map([
  ['세레스', 'Ceres'],
  ['베스타', 'Vesta'],
  ['팔라스', 'Pallas'],
  ['히기에이아', 'Hygieia'],
  ['에리스', 'Eris'],
  ['하우메아', 'Haumea'],
  ['마케마케', 'Makemake'],
  ['세드나', 'Sedna'],
  ['콰오아', 'Quaoar'],
  ['공공', 'Gonggong'],
  ['아포피스', 'Apophis'],
  ['베누', 'Bennu'],
  ['류구', 'Ryugu'],
  ['오무아무아', '1I/Oumuamua'],
  ['보리소프', '2I/Borisov'],
  ['할리 혜성', '1P'],
  ['핼리 혜성', '1P'],
  ['할리혜성', '1P'],
  ['핼리혜성', '1P'],
  ['헤일-밥', 'C/1995 O1'],
  ['헤일밥', 'C/1995 O1'],
  ['네오와이즈', 'C/2020 F3'],
  ['솜브레로 은하', 'M 104'],
  ['소용돌이 은하', 'M 51'],
  ['바람개비 은하', 'M 101'],
  ['고리 성운', 'M 57'],
  ['아령 성운', 'M 27'],
  ['말머리 성운', 'Barnard 33'],
  ['장미 성운', 'NGC 2237'],
  ['나비 성운', 'NGC 6302'],
  ['고양이 눈 성운', 'NGC 6543'],
  ['나선 성운', 'NGC 7293'],
  ['오메가 성단', 'NGC 5139'],
  ['헤르쿨레스 성단', 'M 13'],
  ['플레이아데스', 'M 45'],
  ['히아데스', 'Melotte 25'],
  ['톤 618', 'TON 618'],
  ['피닉스 a', 'Phoenix Cluster']
]);

function normalizeQuery(raw) {
  let q = String(raw || '').trim();
  if (!q) return '';
  const low = q.toLowerCase();
  if (KOREAN_ALIASES.has(low)) return KOREAN_ALIASES.get(low);
  // Common Korean catalog prefixes -> international identifiers
  q = q
    .replace(/^케플러[\s-]?/i, 'Kepler-')
    .replace(/^글리제[\s-]?/i, 'GJ ')
    .replace(/^트라피스트[\s-]?/i, 'TRAPPIST-')
    .replace(/^와스프[\s-]?/i, 'WASP-')
    .replace(/^메시에[\s-]?/i, 'M ')
    .replace(/^바너드[\s-]?/i, 'Barnard ')
    .replace(/\s*은하$/u, '')
    .replace(/\s*성운$/u, '')
    .replace(/\s*성단$/u, '')
    .replace(/\s*혜성$/u, '')
    .trim();
  return q;
}

// Planck 2018 Lambda-CDM comoving distance (light-years)
function redshiftToComovingLy(z) {
  if (!Number.isFinite(z) || z <= 0) return null;
  const cOverH0Ly = 1.4525e10; // c / (67.4 km/s/Mpc)
  if (z < 0.002) return z * cOverH0Ly;
  const Om = 0.315;
  const Ol = 0.685;
  const steps = Math.min(240, Math.max(24, Math.ceil(z * 40)));
  const dz = z / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const zi = (i + 0.5) * dz;
    const zp1 = 1 + zi;
    sum += dz / Math.sqrt(Om * zp1 * zp1 * zp1 + Ol);
  }
  return cOverH0Ly * sum;
}

function spectralToColor(sp, teff) {
  if (Number.isFinite(teff)) {
    if (teff >= 25000) return '#9bc4ff';
    if (teff >= 10000) return '#bdd7ff';
    if (teff >= 7500) return '#e5eeff';
    if (teff >= 6000) return '#fff7e6';
    if (teff >= 5200) return '#ffe8b6';
    if (teff >= 3900) return '#ffc285';
    return '#ff8a54';
  }
  const ch = String(sp || '').trim().toUpperCase().charAt(0);
  return ({
    O: '#96c2ff',
    B: '#b8d6ff',
    A: '#e4eeff',
    F: '#fff6e4',
    G: '#ffe8b6',
    K: '#ffc285',
    M: '#ff8a54',
    L: '#e66444',
    T: '#c95048',
    D: '#d8ecff',
    W: '#9ad4ff'
  })[ch] || '#ffe8b6';
}

function classifyOtype(otype, mtype, zVal) {
  const o = String(otype || '').trim();
  const ol = o.toLowerCase().replace(/\?$/, '');
  const isHighZQuasar = (['qso', 'quasar', 'bll', 'bla', 'agn', 'sy1'].includes(ol) && Number.isFinite(zVal) && zVal > 0.5) || ['qso', 'quasar', 'bll'].includes(ol);
  if (isHighZQuasar) {
    return { cat: 'bh', morph: 'QSO', color: '#b8d8ff' };
  }
  if (['agn', 'sy1', 'sy2', 'syg', 'liner', 'rga'].includes(ol)) {
    return { cat: 'galaxy', morph: mtype || 'S', color: '#d6c4ff' };
  }
  if (['bh', 'bh?', 'hxb', 'lmxb', 'xb'].includes(ol)) {
    return { cat: 'bh', morph: 'BH', color: '#ffae66' };
  }
  if (['g', 'gig', 'gic', 'gin', 'biga', 'paG'.toLowerCase(), 'igr', 'clg', 'grg', 'lsb', 'emg', 'h2g', 'bcg'].includes(ol) || /^g/i.test(o) && !['gcl', 'glc'].includes(ol)) {
    const isEllip = /^E/i.test(mtype || '');
    const isIrr = /^I/i.test(mtype || '');
    return { cat: 'galaxy', morph: isEllip ? 'E' : isIrr ? 'Irr' : (mtype && mtype.startsWith('SB') ? 'SB' : 'S'), color: isEllip ? '#ffe2b8' : '#b8d2ff' };
  }
  if (['clg', 'sc'].includes(ol) || ol.includes('clg')) {
    return { cat: 'deep', morph: 'CLUSTER', color: '#ffd89e' };
  }
  if (['pn', 'pn?', 'hii', 'rfn', 'ism', 'snr', 'neb', 'dne', 'bub', 'sh', 'mol', 'gneb', 'glc', 'opc', 'cl*', 'ass'].includes(ol)) {
    const isCluster = ['glc', 'opc', 'cl*', 'ass'].includes(ol);
    return { cat: 'nebula', morph: isCluster ? 'CLUSTER' : (ol === 'pn' ? 'PN' : ol === 'snr' ? 'SNR' : 'HII'), color: isCluster ? '#ffe6b8' : (ol === 'pn' ? '#8de4ff' : '#ff92b4') };
  }
  if (ol === 'psr') {
    return { cat: 'star', morph: 'PSR', color: '#9ee8ff' };
  }
  return { cat: 'star', morph: 'STAR', color: '#ffe8b6' };
}

function makePhotoUrls(ra, dec, cat, majArcmin) {
  if (!Number.isFinite(ra) || !Number.isFinite(dec)) return null;
  let fov = 0.25;
  if (cat === 'galaxy') fov = Math.min(2.4, Math.max(0.08, (majArcmin ? (majArcmin / 60) * 2.4 : 0.22)));
  else if (cat === 'nebula') fov = Math.min(3.0, Math.max(0.12, (majArcmin ? (majArcmin / 60) * 2.2 : 0.45)));
  else if (cat === 'bh') fov = 0.08;
  else if (cat === 'deep') fov = 0.35;
  else fov = 0.14;
  const base = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits';
  const params = `ra=${ra.toFixed(5)}&dec=${dec.toFixed(5)}&fov=${fov.toFixed(4)}&width=420&height=240&format=jpg`;
  return {
    optical: `${base}?hips=CDS%2FP%2FDSS2%2Fcolor&${params}`,
    infrared: `${base}?hips=CDS%2FP%2F2MASS%2Fcolor&${params}`
  };
}

async function fetchWithTimeout(url, timeoutMs = 6500) {
  const ac = new AbortController();
  const id = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'COSMOS-VOYAGER/2.0' } });
    return res;
  } finally {
    clearTimeout(id);
  }
}

function xmlTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
  return m ? m[1].trim() : null;
}

// 1) CDS Sesame + SIMBAD TAP enrichment
async function querySimbad(q) {
  try {
    const sesRes = await fetchWithTimeout(`https://vizier.cfa.harvard.edu/viz-bin/nph-sesame/-oxp/SNV?${encodeURIComponent(q)}`, 5500);
    if (!sesRes.ok) return null;
    const xml = await sesRes.text();
    const raStr = xmlTag(xml, 'jradeg');
    const decStr = xmlTag(xml, 'jdedeg');
    if (!raStr || !decStr) return null;

    const ra = parseFloat(raStr);
    const dec = parseFloat(decStr);
    const oname = (xmlTag(xml, 'oname') || q).replace(/\s+/g, ' ').trim();
    const otype = xmlTag(xml, 'otype') || 'Star';
    const spType = xmlTag(xml, 'spType') || '';
    const mType = xmlTag(xml, 'MType') || '';
    const nrefs = parseInt(xmlTag(xml, 'nrefs') || '0', 10) || 0;

    // Parse nested <plx><v>..</v></plx>, <Vel><v>..</v></Vel>, <z><v>..</v></z>
    const plxBlock = xml.match(/<plx>[\s\S]*?<\/plx>/i);
    const velBlock = xml.match(/<Vel>[\s\S]*?<\/Vel>/i);
    const zBlock = xml.match(/<z>[\s\S]*?<\/z>/i);
    const pmRA = parseFloat(xmlTag(xml, 'pmRA') || '');
    const pmDE = parseFloat(xmlTag(xml, 'pmDE') || '');
    const plx = plxBlock ? parseFloat(xmlTag(plxBlock[0], 'v') || '') : NaN;
    const vel = velBlock ? parseFloat(xmlTag(velBlock[0], 'v') || '') : NaN;
    let z = zBlock ? parseFloat(xmlTag(zBlock[0], 'v') || '') : NaN;

    // Optional fast SIMBAD TAP enrichment for V magnitude & accurate redshift/spectral type
    let magV = null;
    let tapSp = spType;
    try {
      const safeId = oname.replace(/'/g, "''");
      const adql = `SELECT TOP 1 b.sp_type, b.plx_value, b.rvz_redshift, f.V FROM basic AS b LEFT JOIN allfluxes AS f ON b.oid = f.oidref WHERE b.main_id = '${safeId}'`;
      const tapRes = await fetchWithTimeout(`https://simbad.harvard.edu/simbad/sim-tap/sync?request=doQuery&lang=adql&format=json&query=${encodeURIComponent(adql)}`, 3200);
      if (tapRes.ok) {
        const tapJson = await tapRes.json();
        const row = tapJson.data && tapJson.data[0];
        if (row) {
          if (row[0] && !tapSp) tapSp = String(row[0]).trim();
          if (Number.isFinite(row[2]) && !Number.isFinite(z)) z = row[2];
          if (Number.isFinite(row[3])) magV = Math.round(row[3] * 100) / 100;
        }
      }
    } catch (_) {}

    const cls = classifyOtype(otype, mType, z);
    // Compute distance in light-years
    let distLy = null;
    if (cls.cat === 'star' || cls.cat === 'nebula') {
      if (Number.isFinite(plx) && plx > 0.04) distLy = (1000 / plx) * PC_TO_LY;
      else distLy = cls.cat === 'nebula' ? 4200 : 850;
    } else {
      if (Number.isFinite(z) && z > 0.0001) distLy = redshiftToComovingLy(z);
      else if (Number.isFinite(vel) && vel > 80) distLy = (vel / 67.4) * 1e6 * PC_TO_LY;
      else if (Number.isFinite(plx) && plx > 0.05) distLy = (1000 / plx) * PC_TO_LY;
      else distLy = cls.cat === 'bh' ? 1.5e9 : 6.5e7;
    }

    const color = cls.cat === 'star' ? spectralToColor(tapSp, null) : cls.color;

    return {
      source: 'CDS SIMBAD / Sesame',
      sourceUrl: `https://simbad.cds.unistra.fr/simbad/sim-id?Ident=${encodeURIComponent(oname)}`,
      id: 'live-' + oname.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      code: oname,
      kr: oname,
      en: oname,
      cat: cls.cat,
      ra,
      dec,
      dist: Math.max(0.1, distLy),
      color,
      spec: tapSp || (mType || otype),
      morph: cls.morph,
      magV,
      z: Number.isFinite(z) ? z : null,
      velKmS: Number.isFinite(vel) ? vel : null,
      pmRA: Number.isFinite(pmRA) ? pmRA : null,
      pmDec: Number.isFinite(pmDE) ? pmDE : null,
      nrefs,
      otype,
      radiusLy: cls.cat === 'galaxy' ? 50000 : cls.cat === 'nebula' ? 18 : cls.cat === 'deep' ? 450000 : 0.0002,
      desc: `CDS SIMBAD 실측 천체 (${otype}${tapSp ? ', 분광형 ' + tapSp : ''}${mType ? ', 형태 ' + mType : ''}${Number.isFinite(z) && z > 0.001 ? ', 적색편이 z=' + z.toFixed(4) : ''}${nrefs ? ', 인용 논문 ' + nrefs.toLocaleString() + '편' : ''}).`,
      photos: makePhotoUrls(ra, dec, cls.cat, null)
    };
  } catch (_) {
    return null;
  }
}

// 2) NASA Exoplanet Archive TAP (exact exoplanet or host star lookup -> full planetary system!)
async function queryExoplanet(q) {
  try {
    const clean = q.replace(/'/g, "''").trim();
    // Strip trailing planet letter (e.g. "Kepler-186 f" -> "Kepler-186") to pull ALL planets in the system
    const hostGuess = clean.replace(/\s+[b-h]$/i, '').trim();
    const adql = `select pl_name,hostname,ra,dec,sy_dist,pl_orbper,pl_orbsmax,pl_rade,pl_bmasse,pl_eqt,pl_orbeccen,st_teff,st_rad,st_mass,st_spectype,disc_year from pscomppars where upper(hostname)=upper('${hostGuess}') or upper(pl_name)=upper('${clean}') or upper(hostname)=upper('${clean}')`;
    const url = `https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${encodeURIComponent(adql)}&format=json`;
    const res = await fetchWithTimeout(url, 5500);
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;

    // Fetch complete system for the matched hostname
    const hostName = rows[0].hostname;
    let sysRows = rows;
    if (rows.length === 1 && hostGuess.toLowerCase() !== hostName.toLowerCase()) {
      const adql2 = `select pl_name,hostname,ra,dec,sy_dist,pl_orbper,pl_orbsmax,pl_rade,pl_bmasse,pl_eqt,pl_orbeccen,st_teff,st_rad,st_mass,st_spectype,disc_year from pscomppars where hostname='${hostName.replace(/'/g, "''")}'`;
      const res2 = await fetchWithTimeout(`https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${encodeURIComponent(adql2)}&format=json`, 4500);
      if (res2.ok) {
        const j2 = await res2.json();
        if (Array.isArray(j2) && j2.length) sysRows = j2;
      }
    }

    const r0 = sysRows[0];
    const ra = Number(r0.ra);
    const dec = Number(r0.dec);
    if (!Number.isFinite(ra) || !Number.isFinite(dec)) return null;
    const distLy = Number.isFinite(r0.sy_dist) && r0.sy_dist > 0 ? r0.sy_dist * PC_TO_LY : 320;
    const color = spectralToColor(r0.st_spectype, r0.st_teff);

    sysRows.sort((a, b) => ((a.pl_orbsmax ?? a.pl_orbper ?? 999) - (b.pl_orbsmax ?? b.pl_orbper ?? 999)));
    const planets = sysRows.map((p, idx) => {
      const radE = Number.isFinite(p.pl_rade) ? p.pl_rade : 2.0;
      const eqT = Number.isFinite(p.pl_eqt) ? Math.round(p.pl_eqt) : null;
      const hab = eqT !== null && eqT >= 185 && eqT <= 320 && radE <= 2.6;
      const pColor = hab ? '#5ca9e6'
        : eqT !== null && eqT > 900 ? '#e67848'
        : radE > 6 ? '#d9b589'
        : radE > 2.4 ? '#7ea8d8'
        : '#b8a898';
      return {
        name: p.pl_name,
        r: Number((0.46 + idx * 0.44).toFixed(2)),
        size: Number(Math.max(2.1, Math.min(6.4, 2.0 + Math.log2(Math.max(1, radE)) * 1.15)).toFixed(1)),
        color: pColor,
        periodYr: Number.isFinite(p.pl_orbper) && p.pl_orbper > 0 ? Number((p.pl_orbper / 365.25).toFixed(5)) : Number((0.15 + idx * 0.4).toFixed(3)),
        ecc: Number.isFinite(p.pl_orbeccen) ? Math.min(0.75, Math.max(0, p.pl_orbeccen)) : 0.03,
        incDeg: Number((0.5 + (idx % 4) * 0.6).toFixed(1)),
        phase: Number(((idx * 2.13) % (Math.PI * 2)).toFixed(2)),
        hab,
        ring: radE > 8.5,
        smaAU: Number.isFinite(p.pl_orbsmax) ? Number(p.pl_orbsmax.toFixed(4)) : null,
        radEarth: Number.isFinite(p.pl_rade) ? Number(p.pl_rade.toFixed(2)) : null,
        massEarth: Number.isFinite(p.pl_bmasse) ? Number(p.pl_bmasse.toFixed(2)) : null,
        eqTempK: eqT,
        discYear: p.disc_year || null
      };
    });

    const pNames = planets.map((p) => p.name).join(', ');
    return {
      source: 'NASA Exoplanet Archive',
      sourceUrl: `https://exoplanetarchive.ipac.caltech.edu/overview/${encodeURIComponent(hostName)}`,
      id: 'exo-' + hostName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      code: hostName,
      kr: hostName,
      en: `${hostName} System (${planets.length} Exoplanet${planets.length > 1 ? 's' : ''})`,
      cat: 'star',
      ra,
      dec,
      dist: Math.max(1, Number(distLy.toFixed(2))),
      color,
      spec: (r0.st_spectype || '').trim() || (r0.st_teff ? `${Math.round(r0.st_teff)}K` : 'G'),
      morph: 'STAR',
      astro: {
        tempK: Number.isFinite(r0.st_teff) ? Math.round(r0.st_teff) : 5500,
        mass: Number.isFinite(r0.st_mass) ? Number(r0.st_mass.toFixed(2)) : 1.0,
        rad: Number.isFinite(r0.st_rad) ? Number(r0.st_rad.toFixed(2)) : 1.0,
        lum: Number.isFinite(r0.st_rad) && Number.isFinite(r0.st_teff)
          ? Number(((r0.st_rad ** 2) * ((r0.st_teff / 5778) ** 4)).toFixed(3))
          : 1.0
      },
      planets,
      desc: `NASA 외계행성 아카이브 실측 항성계. 확인된 외계행성 ${planets.length}개(${pNames})가 실제 케플러 공전 주기로 공전하고 있습니다.`,
      photos: makePhotoUrls(ra, dec, 'star', null)
    };
  } catch (_) {
    return null;
  }
}

// 3) NASA/IPAC NED (extragalactic galaxies, quasars, JWST high-z objects)
async function queryNED(q) {
  try {
    const res = await fetchWithTimeout(`https://ned.ipac.caltech.edu/srs/ObjectLookup?name=${encodeURIComponent(q)}`, 5500);
    if (!res.ok) return null;
    const j = await res.json();
    const pref = j && j.Preferred;
    const pos = pref && pref.Position;
    if (!pref || !pos || !Number.isFinite(pos.RA) || !Number.isFinite(pos.Dec)) return null;
    const z = pref.Redshift && Number.isFinite(pref.Redshift.Value) ? pref.Redshift.Value : null;
    const otype = (pref.ObjectType && pref.ObjectType.Value) || 'G';
    const cls = classifyOtype(otype, '', z);
    const distLy = z && z > 0.0001 ? redshiftToComovingLy(z) : 1.2e8;
    const name = pref.Name || q;
    return {
      source: 'NASA/IPAC NED',
      sourceUrl: `https://ned.ipac.caltech.edu/byname?objname=${encodeURIComponent(name)}`,
      id: 'ned-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      code: name,
      kr: name,
      en: name,
      cat: cls.cat === 'star' ? 'galaxy' : cls.cat,
      ra: pos.RA,
      dec: pos.Dec,
      dist: Math.max(1e5, distLy),
      color: cls.color,
      spec: z !== null ? `z = ${z.toFixed(4)}` : otype,
      morph: cls.morph,
      z,
      otype,
      radiusLy: 55000,
      desc: `NASA/IPAC NED 실측 외부 은하/천체 (${otype}${z !== null ? ', 적색편이 z=' + z.toFixed(4) : ''}).`,
      photos: makePhotoUrls(pos.RA, pos.Dec, cls.cat === 'star' ? 'galaxy' : cls.cat, null)
    };
  } catch (_) {
    return null;
  }
}

// 4) JPL Small-Body Database (1.4M+ Solar System asteroids, comets, dwarf planets, TNOs)
async function queryJPL(q, depth = 0) {
  try {
    const res = await fetchWithTimeout(`https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=${encodeURIComponent(q)}&phys-par=1`, 5500);
    const j = await res.json().catch(() => null);
    if (!j) return null;
    // JPL returns HTTP 300 with j.list when multiple designations match (e.g. "1P" or "Halley")
    if (Array.isArray(j.list) && j.list.length > 0 && depth < 1) {
      const first = j.list[0];
      const nextKey = first.pdes || first.spkid || first.name;
      if (nextKey) return queryJPL(nextKey, depth + 1);
    }
    if (!res.ok || !j.object || !j.orbit || !Array.isArray(j.orbit.elements)) return null;
    const el = Object.fromEntries(j.orbit.elements.map((e) => [e.name, parseFloat(e.value)]));
    const phys = Object.fromEntries((j.phys_par || []).map((p) => [p.name, p.value]));
    const aAU = Number.isFinite(el.a) ? Math.abs(el.a) : 2.5;
    const e = Number.isFinite(el.e) ? el.e : 0.1;
    const incDeg = Number.isFinite(el.i) ? el.i : 4.0;
    const perYr = Number.isFinite(el.per) ? el.per / 365.25 : Math.pow(Math.max(0.2, aAU), 1.5);
    const diamKm = phys.diameter ? parseFloat(phys.diameter) : null;
    const clsName = (j.object.orbit_class && j.object.orbit_class.name) || 'Small Body';
    const isComet = j.object.kind === 'c' || j.object.kind === 'cn' || /comet/i.test(clsName);

    // Map heliocentric AU distance into COSMOS VOYAGER Solar System visual orbit units (Earth 1 AU = 1.04, Jupiter 5.2 AU = 2.45, Neptune 30 AU = 4.92)
    let visualR;
    if (aAU <= 1.6) visualR = 0.42 + (aAU / 1.6) * 1.1;
    else if (aAU <= 6) visualR = 1.52 + ((aAU - 1.6) / 4.4) * 1.15;
    else visualR = Math.min(7.8, 2.67 + Math.log10(Math.max(1, aAU / 5.2)) * 3.1);

    return {
      source: 'NASA JPL Small-Body DB',
      sourceUrl: `https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${encodeURIComponent(j.object.des || q)}`,
      kind: 'solar-body',
      id: 'jpl-' + String(j.object.des || q).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: j.object.fullname || j.object.shortname || q,
      shortName: j.object.shortname || j.object.des || q,
      orbitClass: clsName,
      isComet,
      neo: Boolean(j.object.neo),
      pha: Boolean(j.object.pha),
      aAU: Number(aAU.toFixed(4)),
      ecc: Number(Math.min(0.995, Math.max(0, e)).toFixed(4)),
      incDeg: Number(incDeg.toFixed(2)),
      // Orientation and phase of the orbit, so the body is drawn where it really is
      nodeDeg: Number.isFinite(el.om) ? el.om : undefined,
      argDeg: Number.isFinite(el.w) ? el.w : undefined,
      maDeg: Number.isFinite(el.ma) ? el.ma : undefined,
      epochJD: Number.isFinite(parseFloat(j.orbit.epoch)) ? parseFloat(j.orbit.epoch) : undefined,
      periodYr: Number(Math.max(0.15, Math.min(50000, perYr)).toFixed(3)),
      diameterKm: Number.isFinite(diamKm) ? Number(diamKm.toFixed(2)) : null,
      visualR: Number(visualR.toFixed(2)),
      color: isComet ? '#9ce6ff' : (aAU > 30 ? '#a8b8d0' : '#c6b49e'),
      desc: `NASA JPL 소천체 DB 실측 궤도 (${clsName}, 궤도장반경 ${aAU.toFixed(3)} AU, 이심률 ${e.toFixed(3)}, 공전주기 ${perYr.toFixed(2)}년${Number.isFinite(diamKm) ? ', 지름 ' + diamKm.toFixed(1) + ' km' : ''}).`
    };
  } catch (_) {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const rawQ = (req.query && req.query.q) || '';
  const q = normalizeQuery(rawQ);
  if (!q || q.length < 1 || q.length > 90) {
    return res.status(400).json({ ok: false, error: '검색어를 입력해 주세요.' });
  }

  try {
    // Run Exoplanet + SIMBAD in parallel first (fastest & covers ~18M+ objects + all exoplanets)
    const [exo, simbad] = await Promise.all([queryExoplanet(q), querySimbad(q)]);

    if (exo) {
      // Enrich exoplanet host with SIMBAD V-mag / proper motion if available
      if (simbad && simbad.magV !== null) exo.magV = simbad.magV;
      res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
      return res.status(200).json({ ok: true, query: q, result: exo });
    }

    if (simbad) {
      // If SIMBAD resolved a star, check if it hosts confirmed NASA exoplanets!
      if (simbad.cat === 'star') {
        const hostExo = await queryExoplanet(simbad.code);
        if (hostExo && hostExo.planets && hostExo.planets.length) {
          simbad.planets = hostExo.planets;
          simbad.astro = hostExo.astro;
          simbad.desc = `${hostExo.desc} (${simbad.source})`;
          simbad.source = 'NASA Exoplanet Archive + CDS SIMBAD';
        }
      } else if ((simbad.cat === 'galaxy' || simbad.cat === 'bh') && simbad.z === null && simbad.velKmS === null) {
        // Cross-check NASA NED for missing extragalactic redshift (e.g. JWST high-z galaxies like JADES-GS-z14-0)
        const nedEnrich = await queryNED(q);
        if (nedEnrich && nedEnrich.z !== null) {
          simbad.z = nedEnrich.z;
          simbad.dist = nedEnrich.dist;
          simbad.spec = `z = ${nedEnrich.z.toFixed(4)}`;
          simbad.desc = `${simbad.desc} (NED 적색편이 z=${nedEnrich.z.toFixed(4)} 반영)`;
          simbad.source = 'CDS SIMBAD + NASA/IPAC NED';
        }
      }
      res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
      return res.status(200).json({ ok: true, query: q, result: simbad });
    }

    // Fallback: try NASA/IPAC NED (high-z galaxies/quasars) + JPL Small-Body DB (asteroids/comets/dwarf planets)
    const [ned, jpl] = await Promise.all([queryNED(q), queryJPL(q)]);
    const best = jpl || ned;
    if (best) {
      res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
      return res.status(200).json({ ok: true, query: q, result: best });
    }

    res.setHeader('Cache-Control', 'public, s-maxage=600');
    return res.status(404).json({ ok: false, query: q, error: `'${rawQ}'에 해당하는 실측 천체를 공식 DB(SIMBAD·NASA·NED·JPL)에서 찾지 못했습니다.` });
  } catch (err) {
    return res.status(500).json({ ok: false, error: '천문학 DB 조회 중 오류가 발생했습니다.', detail: String(err && err.message || err) });
  }
}
