#!/usr/bin/env node
/**
 * i18n step 1b (optional): fill the translation memory from translations you already
 * have, so translate.mjs only pays for what is new.
 *
 *   node scripts/i18n/seed-tm.mjs --lang fr --from stored/fr.json
 *   node scripts/i18n/seed-tm.mjs --lang fr,de --from "stored/{lang}.json"
 *   node scripts/i18n/seed-tm.mjs --lang fr --from base.json,reviewed.json   # later wins
 *   node scripts/i18n/seed-tm.mjs --lang fr --from stored/fr.json --dry      # report only
 *
 * The input is a flat JSON object, { "source text": "translated text" }: the shape of a
 * ConveyThis edge dictionary, and of most string exports.
 *
 * A stored translation wins over every built-in "leave this in English" rule: if the file
 * translates "FAQ", that is used. Names and acronyms the file does not cover stay as they
 * are written.
 *
 * Writes  i18n/tm/{lang}.json       hash → translation (existing entries are kept unless
 *                                   you pass --overwrite)
 *         i18n/tm/{lang}.seed.json  how each entry was matched, which were joined from
 *                                   several pieces, what is missing, and reuse per page.
 *                                   The builder and the numeric gate read it too.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'fs';
import { join, resolve } from 'path';
import { parseArgs } from 'util';

import {
  SOURCE_FILE, TM_DIR, SEG_DIR, LOCALES, DNT, GLOSSARY, ROOT_DIR as ROOT,
} from './config.mjs';
import { checkMap, makeLookup, seedUnit, RULES } from './tm-lookup.mjs';
import { flatSegments, isUntranslatable, textNodes } from './units.mjs';
import { readSeed, writeSeed } from './provenance.mjs';

const { values: args } = parseArgs({
  options: {
    lang: { type: 'string' },
    from: { type: 'string', multiple: true },
    overwrite: { type: 'boolean' },
    dry: { type: 'boolean' },
  },
});

const LANGS = (args.lang ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const FROM = (args.from ?? []).flatMap((f) => f.split(',')).filter(Boolean);
if (!LANGS.length || !FROM.length) {
  console.error('Usage: node scripts/i18n/seed-tm.mjs --lang fr[,de] --from map.json[,more.json] [--overwrite] [--dry]');
  process.exit(1);
}
if (LANGS.length > 1 && !FROM.every((f) => f.includes('{lang}'))) {
  console.error('With several languages, --from must contain {lang}, e.g. "stored/{lang}.json".');
  process.exit(1);
}
if (!existsSync(SOURCE_FILE)) {
  console.error('i18n/source.json missing. Run: node scripts/i18n/extract.mjs');
  process.exit(1);
}

const source = JSON.parse(readFileSync(SOURCE_FILE, 'utf8'));
const pages = readdirSync(SEG_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(SEG_DIR, f), 'utf8')))
  .map((p) => ({ page: p.page, hashes: flatSegments(p.segments).map((s) => s.hash) }));

const kept = new Set([
  ...DNT.brands,
  ...DNT.formats,
  ...GLOSSARY.filter((t) => t.rule === 'keep').map((t) => t.source),
]);
const keep = (s) => isUntranslatable(s) || kept.has(s);

const pct = (part, whole) => (whole ? Math.round((part * 1000) / whole) / 10 : 100);
const words = (s) => s.split(/\s+/).filter(Boolean).length;

for (const lang of LANGS) {
  if (!LOCALES.some((l) => l.pathCode === lang)) {
    console.error(`Unknown locale "${lang}": not in the locales config`);
    process.exit(1);
  }

  const map = {};
  for (const file of FROM) {
    const path = resolve(ROOT, file.replaceAll('{lang}', lang));
    try {
      Object.assign(map, checkMap(JSON.parse(readFileSync(path, 'utf8')), path));
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
  }
  const find = makeLookup(map);

  const tmFile = join(TM_DIR, `${lang}.json`);
  const tm = existsSync(tmFile) ? JSON.parse(readFileSync(tmFile, 'utf8')) : {};

  const rules = Object.fromEntries([...RULES.map(([name]) => [name, 0]), ['kept', 0]]);
  const previous = readSeed(TM_DIR, lang);
  const matched = {};
  const nodes = {};
  const misses = [];
  const have = new Set();
  /** Names and acronyms with nothing stored: nothing to translate, nothing reused. */
  const asWritten = new Set();
  let added = 0;
  let joinedCount = 0;

  /** Stored pieces of a unit that still has to be translated. */
  const rememberPieces = (text) => {
    for (const node of textNodes(text)) {
      const hit = /\p{L}/u.test(node) && find(node);
      if (hit) nodes[node] = hit.translation;
    }
  };

  for (const [hash, unit] of Object.entries(source)) {
    // A kept unit that translate.mjs copied is a placeholder, not a translation.
    const copied = unit.keep && tm[hash] === unit.text;
    if (hash in tm && !args.overwrite && !copied) {
      have.add(hash);
      if (previous.units[hash]) matched[hash] = previous.units[hash];
      continue;
    }
    const result = seedUnit(unit.text, find, keep);
    if (unit.keep && (result.text === undefined || result.rule === 'kept')) {
      tm[hash] = unit.text;
      asWritten.add(hash);
      continue;
    }
    if (result.text === undefined) {
      misses.push({ hash, count: unit.count, page: unit.sample, text: unit.text, missing: result.missing });
      rememberPieces(unit.text);
      if (hash in tm) have.add(hash);
      continue;
    }
    tm[hash] = result.text;
    have.add(hash);
    added++;
    rules[result.rule]++;
    if (result.joined) joinedCount++;
    matched[hash] = { rule: result.rule, ...(result.joined ? { joined: true } : {}) };
  }

  // Reuse per page counts every place a string appears, which is what a visitor sees.
  const byPage = {};
  let seen = 0;
  let reused = 0;
  for (const p of pages) {
    const hashes = p.hashes.filter((h) => !asWritten.has(h));
    const hit = hashes.filter((h) => have.has(h)).length;
    byPage[p.page] = { segments: hashes.length, reused: hit, percent: pct(hit, hashes.length) };
    seen += hashes.length;
    reused += hit;
  }

  const total = Object.keys(source).length - asWritten.size;
  const missingNodes = new Set(misses.flatMap((m) => textNodes(m.text).filter((n) => !keep(n) && !find(n))));
  const missingWords = [...missingNodes].reduce((n, s) => n + words(s), 0);
  const percents = Object.values(byPage).map((p) => p.percent).sort((a, b) => a - b);

  const summary = {
    units: total,
    reused: have.size,
    unitsPercent: pct(have.size, total),
    segmentsPercent: pct(reused, seen),
    added,
    joined: joinedCount,
    keptAsWritten: asWritten.size,
    rules,
    pages: pages.length,
    pagesComplete: percents.filter((p) => p === 100).length,
    pageMin: percents[0] ?? 100,
    pageMedian: percents[Math.floor(percents.length / 2)] ?? 100,
    missingUnits: misses.length,
    missingStrings: missingNodes.size,
    missingWords,
  };

  misses.sort((a, b) => b.count - a.count);

  console.log(
    `${lang}: ${summary.unitsPercent}% of units reused (${have.size.toLocaleString()} of ${total.toLocaleString()}), ` +
      `${summary.segmentsPercent}% of the strings on pages`
  );
  console.log(
    `  pages: ${summary.pagesComplete} of ${pages.length} complete · median ${summary.pageMedian}% · lowest ${summary.pageMin}%`
  );
  console.log(
    `  matched by: ${Object.entries(rules).filter(([, n]) => n).map(([r, n]) => `${r} ${n.toLocaleString()}`).join(', ') || 'nothing new'}` +
      ` · ${joinedCount.toLocaleString()} joined from several pieces`
  );
  if (asWritten.size) console.log(`  ${asWritten.size.toLocaleString()} names and acronyms kept as written`);
  console.log(
    `  still to translate: ${misses.length.toLocaleString()} units, ` +
      `${missingNodes.size.toLocaleString()} distinct strings, ${missingWords.toLocaleString()} words`
  );
  for (const m of misses.slice(0, 5)) {
    console.log(`    ${m.count}×  ${JSON.stringify(m.missing[0].slice(0, 70))}`);
  }

  if (args.dry) continue;
  mkdirSync(TM_DIR, { recursive: true });
  writeFileSync(tmFile, JSON.stringify(tm, null, 2));
  const partial = previous.partial.filter((h) => h in tm && !matched[h]);
  writeSeed(TM_DIR, lang, { summary, pages: byPage, units: matched, partial, nodes, misses });
  console.log(`  wrote i18n/tm/${lang}.json and i18n/tm/${lang}.seed.json (every miss is listed there)`);
}
