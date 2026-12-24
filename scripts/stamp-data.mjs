#!/usr/bin/env node
/**
 * Last step of `npm run build`: writes a fingerprint of public/data into the addresses that public/index.html asks for
 * (`?v=dev` -> `?v=1a2b3c4d`). Browsers may keep data files for weeks; with a new address they fetch all of them again
 * whenever any has changed, so files that only fit together (stars-sky and stars-rest) always come from the same build.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PAGE = path.join('public', 'index.html'), DATA = path.join('public', 'data');

const hash = createHash('sha256');
const files = fs.readdirSync(DATA, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(DATA, f)).isFile()).sort();
for (const f of files) hash.update(f).update(fs.readFileSync(path.join(DATA, f)));
const version = hash.digest('hex').slice(0, 8);

const page = fs.readFileSync(PAGE, 'utf8');
if (page.split('?v=dev').length !== 2) throw new Error('expected exactly one "?v=dev" in public/index.html');
fs.writeFileSync(PAGE, page.replace('?v=dev', `?v=${version}`));
console.log(`data version ${version} (${files.length} files)`);
