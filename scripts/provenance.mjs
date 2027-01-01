/**
 * Which entries of a translation memory came from translations you already had.
 *
 * i18n/tm/{lang}.seed.json, written by seed-tm.mjs and kept up to date by translate.mjs:
 *   units    hash → { rule, joined }   filled entirely from stored translations
 *   partial  [hash]                    some pieces stored, some translated since
 *   nodes    { source: translation }   stored pieces of units that still need translating
 *
 * Stored text is already published somewhere, so the builder does not reformat it and the
 * numeric gate reports on it without failing.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

export const seedFile = (tmDir, lang) => join(tmDir, `${lang}.seed.json`);

export function readSeed(tmDir, lang) {
  const file = seedFile(tmDir, lang);
  const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return { ...data, units: data.units ?? {}, partial: data.partial ?? [], nodes: data.nodes ?? {} };
}

export const writeSeed = (tmDir, lang, seed) =>
  writeFileSync(seedFile(tmDir, lang), JSON.stringify(seed, null, 2));

/** Hashes whose text must be published exactly as stored. */
export const storedHashes = (seed) => new Set([...Object.keys(seed.units), ...seed.partial]);
