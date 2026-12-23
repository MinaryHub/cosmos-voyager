/**
 * Distance resolution for COSMOS VOYAGER catalogs.
 *
 * Raw catalogue columns cannot be turned into a 3D position naively:
 *  - "parallaxes" listed for galaxies are noise from their nuclei (they would put M81 inside the Milky Way),
 *  - redshifts of nearby galaxies are dominated by peculiar motion (M31 is blueshifted),
 *  - cluster members scatter by thousands of km/s along the line of sight ("fingers of God"),
 *  - objects without any distance must not share one default value (that draws a fake spherical shell around the Sun).
 *
 * Every resolver returns { ly, q } where q says how the distance is known.
 */

export const PC_TO_LY = 3.261563777;
export const Q_MEASURED = 0;  // parallax, standard candles, TRGB, masers, cluster/host membership
export const Q_REDSHIFT = 1;  // Hubble flow (Planck 2018 ΛCDM comoving distance)
export const Q_ESTIMATED = 2; // no measurement: statistical placement along the true line of sight

const C_KMS = 299792.458;
const DEG = Math.PI / 180;

/** Planck 2018 ΛCDM comoving distance (ly) for redshift z */
export function redshiftToComovingLy(z) {
  if (!Number.isFinite(z) || z <= 0) return null;
  const cOverH0Ly = 1.4508e10; // c / (67.4 km/s/Mpc)
  const steps = Math.min(400, Math.max(24, Math.ceil(z * 60)));
  const dz = z / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const zp1 = 1 + (i + 0.5) * dz;
    sum += dz / Math.sqrt(0.315 * zp1 ** 3 + 0.685);
  }
  return cOverH0Ly * sum;
}

/** J2000 equatorial -> galactic, degrees */
export function toGalacticLB(raDeg, decDeg) {
  const ra = raDeg * DEG, dec = decDeg * DEG;
  const ngpRa = 192.85948 * DEG, ngpDec = 27.12825 * DEG;
  const sinB = Math.sin(dec) * Math.sin(ngpDec) + Math.cos(dec) * Math.cos(ngpDec) * Math.cos(ra - ngpRa);
  const y = Math.cos(dec) * Math.sin(ra - ngpRa);
  const x = Math.sin(dec) * Math.cos(ngpDec) - Math.cos(dec) * Math.sin(ngpDec) * Math.cos(ra - ngpRa);
  const l = (122.93192 - Math.atan2(y, x) / DEG + 720) % 360;
  return { l, b: Math.asin(Math.max(-1, Math.min(1, sinB))) / DEG };
}

export function angSepDeg(ra1, dec1, ra2, dec2) {
  const a = Math.sin(((dec2 - dec1) * DEG) / 2) ** 2 +
    Math.cos(dec1 * DEG) * Math.cos(dec2 * DEG) * Math.sin(((ra2 - ra1) * DEG) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(a)))) / DEG;
}

/** Deterministic per-object random stream (rebuilds never move an object) */
function seeded(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gaussian(rng) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng());
}

const M = 1e6;
/** Redshift-independent literature distances (ly): Cepheids, TRGB, SBF, masers, RR Lyrae, Gaia */
export const KNOWN = {
  // Local Group
  'NGC 224': 2.537 * M, 'NGC 221': 2.49 * M, 'NGC 205': 2.69 * M, 'NGC 598': 2.73 * M, 'NGC 147': 2.53 * M, 'NGC 185': 2.05 * M,
  'NGC 6822': 1.63 * M, 'IC 10': 2.2 * M, 'IC 1613': 2.38 * M, 'NGC 3109': 4.35 * M, 'IC 5152': 6.4 * M,
  'NGC 292': 203700, 'ESO056-115': 163000, 'ESO356-004': 466000, 'ESO351-030': 280000, 'PGC088608': 281000, 'UGC05470': 829000, 'UGC06253': 760000,
  'PGC000143': 3.04 * M, 'UGC05373': 4.44 * M, 'PGC029653': 4.67 * M,
  // Sculptor, M81, Centaurus and IC 342 groups
  'NGC 55': 6.5 * M, 'NGC 300': 6.07 * M, 'NGC 253': 11.4 * M, 'NGC 247': 12.1 * M, 'NGC 7793': 12.1 * M, 'NGC 45': 21.7 * M,
  'NGC 3031': 11.8 * M, 'NGC 3034': 11.5 * M, 'NGC 3077': 12.5 * M, 'NGC 2976': 11.7 * M, 'NGC 2403': 10.4 * M, 'NGC 2366': 10.7 * M,
  'IC 2574': 13.0 * M, 'UGC04305': 11.1 * M, 'NGC 4236': 14.5 * M, 'IC 342': 10.7 * M, 'NGC 1569': 11.0 * M, 'NGC 4605': 18.1 * M,
  'NGC 5128': 12.4 * M, 'NGC 5236': 15.2 * M, 'NGC 4945': 11.7 * M, 'NGC 5102': 11.1 * M, 'NGC 5253': 11.8 * M,
  'ESO383-087': 11.3 * M, 'NGC 5237': 11.1 * M, 'NGC 5264': 14.7 * M, 'NGC 1560': 9.8 * M, 'IC 4662': 8.3 * M, 'NGC 6789': 11.7 * M,
  // Nearby field, Canes Venatici, M101, Leo I
  'NGC 5457': 20.9 * M, 'NGC 5194': 28.0 * M, 'NGC 5195': 28.0 * M, 'NGC 5055': 29.3 * M, 'NGC 4258': 24.7 * M, 'NGC 4736': 15.2 * M,
  'NGC 4826': 17.3 * M, 'NGC 4594': 31.1 * M, 'NGC 4565': 38.8 * M, 'NGC 4631': 24.0 * M, 'NGC 4244': 14.1 * M, 'NGC 4449': 13.1 * M,
  'NGC 4395': 14.0 * M, 'NGC 4214': 9.6 * M, 'NGC 4163': 9.7 * M, 'NGC 4190': 9.3 * M, 'NGC 4068': 14.3 * M, 'NGC 3741': 10.5 * M,
  'NGC 5204': 15.1 * M, 'NGC 5238': 14.7 * M, 'NGC 3738': 17.3 * M, 'NGC 784': 17.0 * M, 'NGC 1313': 13.7 * M, 'NGC 1705': 18.0 * M,
  'NGC 628': 32.0 * M, 'NGC 6946': 25.2 * M, 'NGC 6503': 20.4 * M, 'NGC 891': 30.0 * M, 'NGC 1023': 36.0 * M, 'NGC 2903': 30.0 * M,
  'NGC 3115': 31.6 * M, 'NGC 3351': 32.6 * M, 'NGC 3368': 34.2 * M, 'NGC 3379': 36.0 * M, 'NGC 3384': 37.0 * M, 'NGC 3627': 36.0 * M,
  'NGC 3623': 35.0 * M, 'NGC 3628': 35.0 * M, 'NGC 1068': 47.0 * M, 'NGC 4151': 51.5 * M, 'NGC 1365': 59.6 * M, 'NGC 1316': 62.0 * M,
  'NGC 1399': 65.0 * M, 'NGC 1300': 61.0 * M, 'NGC 1566': 57.7 * M, 'NGC 3992': 83.5 * M, 'NGC 3556': 45.0 * M, 'NGC 4725': 40.4 * M,
  'NGC 7331': 40.0 * M, 'NGC 5866': 50.0 * M, 'NGC 7320': 39.0 * M, 'NGC 5907': 54.0 * M, 'IC 4182': 14.4 * M,
  // Virgo cluster (surface-brightness fluctuations / Cepheids)
  'NGC 4472': 54.5 * M, 'NGC 4649': 56.7 * M, 'NGC 4486': 53.5 * M, 'NGC 4374': 60.0 * M, 'NGC 4406': 56.0 * M, 'NGC 4382': 57.9 * M,
  'NGC 4569': 54.8 * M, 'NGC 4621': 49.0 * M, 'NGC 4254': 49.0 * M, 'NGC 4501': 62.0 * M, 'NGC 4548': 53.0 * M, 'NGC 4552': 50.0 * M,
  'NGC 4579': 62.0 * M, 'NGC 4192': 45.0 * M, 'NGC 4321': 55.0 * M, 'NGC 4303': 52.5 * M, 'NGC 4438': 52.0 * M,
  // Nebulae and star-forming regions
  'NGC 1952': 6500, 'NGC 1976': 1344, 'NGC 1982': 1344, 'NGC 2068': 1350, 'NGC 2024': 1350, 'IC 434': 1300, 'NGC 6523': 4100, 'NGC 6514': 4100,
  'NGC 6611': 5700, 'NGC 6618': 5500, 'NGC 650': 2500, 'NGC 6720': 2570, 'NGC 6853': 1360, 'NGC 7293': 655, 'NGC 3372': 8500,
  'NGC 2237': 5000, 'NGC 2238': 5000, 'NGC 2239': 5000, 'NGC 2244': 5000, 'NGC 2246': 5000, 'NGC 281': 9200, 'NGC 7000': 2590, 'IC 5070': 2590,
  'IC 1805': 7500, 'IC 1848': 7500, 'NGC 6960': 2400, 'NGC 6992': 2400, 'NGC 6995': 2400, 'NGC 7635': 7100, 'NGC 6888': 5000, 'NGC 6543': 3300,
  'NGC 7027': 3000, 'NGC 3132': 2000, 'NGC 6302': 3400, 'NGC 2264': 2350, 'NGC 6334': 5500, 'NGC 6357': 5500, 'NGC 1333': 980, 'NGC 3603': 22800, 'IC 405': 1500,
  'NGC 1049': 479000 // globular cluster of the Fornax dwarf
};

// Milky Way globular clusters, kpc (Baumgardt & Vasiliev 2021): individual parallaxes are useless this far out
const GLOBULARS_KPC = {
  104: 4.52, 288: 8.99, 362: 8.83, 1261: 16.4, 1851: 11.95, 1904: 13.08, 2298: 9.83, 2419: 88.47, 2808: 10.06, 3201: 4.74, 4147: 18.54, 4372: 5.71,
  4590: 10.4, 4833: 6.48, 5024: 18.5, 5053: 17.54, 5139: 5.43, 5272: 10.18, 5286: 11.1, 5466: 16.12, 5634: 25.96, 5694: 34.84, 5824: 31.71, 5897: 12.55,
  5904: 7.48, 5927: 8.27, 5946: 9.64, 5986: 10.54, 6093: 10.34, 6101: 14.45, 6121: 1.85, 6139: 10.04, 6144: 8.15, 6171: 5.63, 6205: 7.42, 6218: 5.11,
  6229: 30.11, 6235: 11.94, 6254: 5.07, 6256: 7.24, 6266: 6.41, 6273: 8.34, 6284: 14.21, 6287: 7.93, 6293: 9.19, 6304: 6.15, 6316: 11.15, 6325: 7.53,
  6333: 8.3, 6341: 8.5, 6342: 8.01, 6352: 5.54, 6355: 8.65, 6356: 15.66, 6362: 7.65, 6366: 3.44, 6380: 9.61, 6388: 11.17, 6397: 2.48, 6401: 8.06,
  6402: 9.14, 6426: 20.71, 6440: 8.25, 6441: 12.73, 6453: 10.07, 6496: 9.64, 6517: 9.23, 6522: 7.29, 6528: 7.83, 6535: 6.36, 6539: 8.16, 6540: 5.91,
  6541: 7.61, 6544: 2.58, 6553: 5.33, 6558: 7.47, 6569: 10.53, 6584: 13.61, 6624: 8.02, 6626: 5.37, 6637: 8.9, 6638: 9.78, 6642: 8.05, 6652: 9.46,
  6656: 3.3, 6681: 9.36, 6712: 7.38, 6715: 26.28, 6717: 7.52, 6723: 8.27, 6749: 7.59, 6752: 4.12, 6760: 8.41, 6779: 10.43, 6809: 5.35, 6838: 4.0,
  6864: 20.52, 6934: 15.72, 6981: 16.66, 7006: 39.32, 7078: 10.71, 7089: 11.69, 7099: 8.46, 7492: 24.39
};
for (const [n, kpc] of Object.entries(GLOBULARS_KPC)) KNOWN[`NGC ${n}`] = Math.round(kpc * 1000 * PC_TO_LY);
Object.assign(KNOWN, { 'IC 1257': 86700, 'IC 1276': 14800, 'IC 4499': 61600 });

/** SIMBAD identifiers of nearby dwarfs whose velocity says nothing about their distance (Mly) */
export const KNOWN_GAL3D_MLY = {
  'NAME LMC': 0.163, 'NAME Segue 1': 0.075, 'NAME Tuc Galaxy': 2.89, 'NAME Antlia Dwarf Galaxy': 4.3, 'NAME Hydra II': 0.437, 'NAME Bootes III': 0.15,
  'NAME Antlia II Dwarf Galaxy': 0.424, 'NAME Carina II Dwarf Galaxy': 0.118, 'NAME Car III Dwarf Galaxy': 0.091, 'NAME Andromeda IV': 23.5,
  'NAME Antlia B': 4.4, 'M 74': 32.0, 'NGC 5248': 55.0
};

/** Galaxies that contain catalogued clusters, nebulae, pulsars and X-ray binaries: sky position -> host distance */
const HOSTS = [
  { ra: 80.89, dec: -69.0, r: 6.0, ly: 163000, depth: 4000 },     // LMC
  { ra: 13.9, dec: -72.8, r: 3.2, ly: 203700, depth: 8000 },      // SMC
  { ra: 10.685, dec: 41.269, r: 1.4, ly: 2.537e6, depth: 20000 }, // M31
  { ra: 23.462, dec: 30.66, r: 0.55, ly: 2.73e6, depth: 8000 },   // M33
  { ra: 210.8, dec: 54.35, r: 0.24, ly: 20.9e6, depth: 20000 },   // M101
  { ra: 6.024, dec: -72.081, r: 0.5, ly: 14500, depth: 60 }       // 47 Tucanae (in front of the SMC)
];
export function hostDistance(id, raDeg, decDeg, isGlobular = false) {
  let best = null;
  for (const h of HOSTS) {
    const s = angSepDeg(raDeg, decDeg, h.ra, h.dec);
    // Every Milky Way globular is in KNOWN, so an unlisted one near the Clouds is one of their far-flung halo clusters
    if (s <= h.r * (isGlobular && h.ly < 3e5 && h.r > 3 ? 2.7 : 1) && (!best || h.r < best.r)) best = h;
  }
  return best ? { ly: best.ly + (seeded('host' + id)() - 0.5) * best.depth, q: Q_MEASURED } : null;
}

/** Rich clusters: members get the cluster distance instead of their velocity-smeared one */
const CLUSTERS = [
  { name: 'Virgo', ra: 187.7, dec: 12.39, r: 7.0, v: 1150, dv: 1950, ly: 53.8e6, sigma: 3.2e6 },
  { name: 'Fornax', ra: 54.62, dec: -35.45, r: 3.0, v: 1420, dv: 950, ly: 62e6, sigma: 1.6e6 },
  { name: 'Centaurus', ra: 192.2, dec: -41.31, r: 1.6, v: 3450, dv: 1700, ly: 165e6, sigma: 3e6 },
  { name: 'Hydra', ra: 159.17, dec: -27.52, r: 1.3, v: 3700, dv: 1700, ly: 178e6, sigma: 3e6 },
  { name: 'Perseus', ra: 49.95, dec: 41.51, r: 1.4, v: 5370, dv: 3000, ly: 240e6, sigma: 4e6 },
  { name: 'Coma', ra: 194.95, dec: 27.98, r: 1.6, v: 6925, dv: 2900, ly: 321e6, sigma: 5e6 },
  { name: 'Abell 1367', ra: 176.12, dec: 19.84, r: 1.2, v: 6600, dv: 2300, ly: 308e6, sigma: 4e6 },
  { name: 'Hercules', ra: 241.3, dec: 17.75, r: 1.0, v: 11000, dv: 2400, ly: 500e6, sigma: 5e6 }
];

/** Distance of an external galaxy from its heliocentric velocity (km/s) */
export function galaxyDistanceFromVelocity(id, raDeg, decDeg, v) {
  if (!Number.isFinite(v)) return null;
  for (const c of CLUSTERS) {
    if (Math.abs(v - c.v) <= c.dv && angSepDeg(raDeg, decDeg, c.ra, c.dec) <= c.r) {
      const g = Math.max(-2.2, Math.min(2.2, gaussian(seeded('cl' + id))));
      return { ly: c.ly + g * c.sigma, q: Q_MEASURED };
    }
  }
  if (v < 3000) {
    // Remove the Sun's motion in the Local Group; below that, random motions rival the Hubble flow
    const { l, b } = toGalacticLB(raDeg, decDeg);
    const vLG = v + 300 * Math.sin(l * DEG) * Math.cos(b * DEG);
    if (vLG < 330) return { ly: (9 + 7 * seeded('nb' + id)()) * 1e6, q: Q_ESTIMATED };
    return { ly: redshiftToComovingLy(vLG / C_KMS), q: Q_REDSHIFT };
  }
  return { ly: redshiftToComovingLy(v / C_KMS), q: Q_REDSHIFT };
}

/**
 * No distance measured: draw one from an exponential Galactic disk along the object's true line of sight.
 * scaleHeight: ~1300 ly pulsars, ~250 ly young clusters & nebulae; reach: how deep the survey sees.
 */
export function estimateDiskDistance(id, raDeg, decDeg, { scaleHeight = 1300, reach = 14000 } = {}) {
  const { l, b } = toGalacticLB(raDeg, decDeg);
  const R0 = 26670, Rd = 8500, cb = Math.cos(b * DEG), sb = Math.sin(b * DEG), cl = Math.cos(l * DEG);
  const cdf = [];
  let sum = 0;
  const N = 160, sMax = 60000;
  for (let i = 0; i < N; i++) {
    const s = ((i + 0.5) / N) * sMax;
    const R = Math.sqrt(R0 * R0 + (s * cb) ** 2 - 2 * R0 * s * cb * cl);
    sum += Math.exp(-(R - R0) / Rd) * Math.exp(-Math.abs(s * sb) / scaleHeight) * s * s * Math.exp(-s / (reach / 3));
    cdf.push(sum);
  }
  const rng = seeded('disk' + id);
  const u = rng() * sum;
  const k = Math.max(0, cdf.findIndex((c) => c >= u));
  return { ly: Math.max(300, ((k + rng()) / N) * sMax), q: Q_ESTIMATED };
}
