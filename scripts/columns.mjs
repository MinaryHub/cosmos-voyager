/**
 * Catalogue files (data/*.cols.json) are stored column by column: like values sit next to each other, so they are about
 * a fifth smaller on the wire than row arrays, and the page can fetch the columns of the first view before the others.
 *
 *   { ...meta, fields, cols: [column, ...] }
 *   column = "a\nb\nc"                 text, one value per line
 *          | [1, 2, null]              whole numbers
 *          | { e: 4, v: [1012872] }    decimals: value = v / 10^e
 *          | { n: [2, 1], cols }       a nested table with n[i] rows for row i; "~" in its text stands for column 0 of row i
 *
 * index.html holds the matching reader (`unpackColumns`).
 */

const decimals = (v) => {
  const s = String(v);
  if (s.includes('e')) throw new Error(`number out of range for a column: ${s}`);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
};

function packColumn(values, first) {
  if (values.every((v) => typeof v === 'string')) {
    if (values.some((v) => v.includes('\n'))) throw new Error('line break inside a text value');
    return values.join('\n');
  }
  if (values.every(Array.isArray)) {
    const rows = values.flatMap((list, i) => list.map((row) => row.map((v) => {
      if (typeof v !== 'string') return v;
      if (v.includes('~')) throw new Error('"~" is reserved in nested text');
      return v.replace(first[i], () => '~');
    })));
    return { n: values.map((list) => list.length), cols: packColumns(rows) };
  }
  const e = values.reduce((m, v) => (v === null ? m : Math.max(m, decimals(v))), 0);
  return e ? { e, v: values.map((v) => (v === null ? null : Math.round(v * 10 ** e))) } : values;
}

export function packColumns(rows) {
  const width = Math.max(...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, c) => rows.map((r) => r[c] ?? null));
  return cols.map((values) => packColumn(values, cols[0]));
}

export function unpackColumns(cols) {
  const plain = [];
  for (const c of cols) {
    if (typeof c === 'string') plain.push(c.split('\n'));
    else if (Array.isArray(c)) plain.push(c);
    else if (c.v) plain.push(c.v.map((x) => (x === null ? null : x / 10 ** c.e)));
    else {
      let at = 0;
      const rows = unpackColumns(c.cols);
      plain.push(c.n.map((n, i) => rows.slice(at, at += n).map((r) => r.map((x) => (typeof x === 'string' ? x.replace('~', () => plain[0][i]) : x)))));
    }
  }
  return plain[0].map((_, i) => plain.map((c) => c[i]));
}

// ---------------------------------------------------------------------------------------------------------------------
// Stars come in two files. "stars-sky" is all the first view needs: place, brightness, colour and motion of every star
// with a magnitude, brightest first, and the constellation figures as chains of places in that list ("0 9 41|9 77").
// "stars-rest" holds the names, the full spectral types and the nearby stars without a magnitude, in the same order.
// ---------------------------------------------------------------------------------------------------------------------
export function packStars({ items, figures, ...meta }) {
  const rows = [...items].sort((a, b) => (a[4] ?? 99) - (b[4] ?? 99));
  const lit = rows.filter((r) => r[4] !== null), dark = rows.filter((r) => r[4] === null);
  const place = new Map(rows.map((r, i) => [r, i]));
  const measures = (list) => packColumns(list.map(([, ra, dec, ly, , , pmra, pmdec]) => [ra, dec, ly, pmra, pmdec]));
  return {
    sky: {
      ...meta, fields: ['ra', 'dec', 'distLy', 'pmra', 'pmdec'], cols: measures(lit),
      magV: packColumns(lit.map((r) => [r[4]]))[0],
      cls: lit.map((r) => (r[5] || '').charAt(0).toUpperCase() || '-').join(''),
      figures: figures.map(([name, chains]) => [name, chains.map((c) => c.map((r) => place.get(r)).join(' ')).join('|')])
    },
    rest: { id: rows.map((r) => r[0]).join('\n'), sp: rows.map((r) => r[5]).join('\n'), cols: measures(dark) }
  };
}

export function unpackStars(sky, rest) {
  const { fields, cols, magV, cls, figures, ...meta } = sky;
  const names = rest.id.split('\n'), sp = rest.sp.split('\n');
  const mags = unpackColumns([magV]).map((r) => r[0]);
  const items = [...unpackColumns(cols), ...unpackColumns(rest.cols)]
    .map(([ra, dec, ly, pmra, pmdec], i) => [names[i], ra, dec, ly, mags[i] ?? null, sp[i], pmra, pmdec]);
  return { ...meta, fields: ['id', 'ra', 'dec', 'distLy', 'magV', 'sp', 'pmra', 'pmdec'], items };
}
