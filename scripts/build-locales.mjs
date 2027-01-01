#!/usr/bin/env node
/**
 * i18n step 3 — write the localised static pages.
 *
 *   node scripts/i18n/build-locales.mjs --lang es,ru,pt-br
 *   node scripts/i18n/build-locales.mjs --lang all
 *
 * Reads   dist/                    English build (untouched)
 *         i18n/segments/*.json     byte ranges from extract.mjs
 *         i18n/tm/{lang}.json      translations from translate.mjs
 * Writes  dist/{lang}/{slug}/index.html
 *
 * ── How the HTML is produced ─────────────────────────────────────────────────
 * Each page is the English file with segment ranges spliced right-to-left. The
 * document is never re-serialised from a DOM, so everything outside those ranges —
 * inlined critical CSS, asset hashes, width/height attributes, script order — is
 * carried over byte for byte. That is what keeps the localised pages' Core Web
 * Vitals identical to the English ones rather than merely similar.
 *
 * On top of the text substitution each page gets its locale identity fixed:
 * <html lang>, dir=rtl, canonical, the hreflang set, JSON-LD @id/url/inLanguage,
 * og:locale and internal link prefixes (see locale-identity.mjs). Those three JSON-LD fields and the
 * en/x-default hreflang pair are exactly the sitewide defects the 2026-08-13 audit
 * found on ~13,035 proxy-served URLs; generating the pages ourselves closes them.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import {
  BUILD_DIR as DIST, SEG_DIR, TM_DIR, BASE_URL as BASE, LOCALES as LANG_ROWS,
  BY_PATH, RTL, getPages, ROOT_DIR, I18N_DIR, LOCALE_FORMAT, SOURCE_LOCALE, TRAILING_SLASH,
  INTERNAL_HOSTS, LINK_PARAMS, JSONLD_URLS, EXCLUDED, FIT_SNIPPETS, SOURCE_FILE,
} from './config.mjs';
import { fitSnippet } from './fit.mjs';
import { readSeed, storedHashes } from './provenance.mjs';
import { identityFor } from './locale-identity.mjs';
import { scriptSafeJson } from './html.mjs';
import { formatText, intlLocale } from './format-locale.mjs';
import { applyPageMarkers, applyVisibleLink, markerBytes } from './credit.mjs';

const ROOT = ROOT_DIR;

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((s) => s.trim().split(/\s+/))
    .map(([k, ...v]) => [k, v.join(' ') || true])
);

// ── Locale table ─────────────────────────────────────────────────────────────



const requested = String(args.lang ?? '').trim();
if (!requested) {
  console.error('Usage: node scripts/i18n/build-locales.mjs --lang es[,ru,...] | --lang all');
  process.exit(1);
}
const LANGS = requested === 'all' ? LANG_ROWS.map((r) => r.pathCode) : requested.split(',').map((s) => s.trim());

for (const l of LANGS) {
  if (!BY_PATH[l]) {
    console.error(`Unknown locale "${l}" — not in the locales config`);
    process.exit(1);
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escHtml(s).replace(/"/g, '&quot;');
const escJson = (s) => scriptSafeJson(JSON.stringify(s).slice(1, -1));

/** An attribute value, in whatever quoting the template used for it. */
function renderAttr(text, quote) {
  if (quote === "'") return escAttr(text).replace(/'/g, '&#39;');
  // Unquoted in the source (minified builds): a translation may contain spaces.
  if (quote === '') return `"${escAttr(text)}"`;
  return escAttr(text);
}

/** Rebuild a block's innerHTML from its translated placeholder text + tag table. */
function renderBlock(text, tags) {
  let out = '';
  let last = 0;
  let m;
  const re = /<(\/?)(\d+)(\/?)>/g;
  while ((m = re.exec(text))) {
    out += escHtml(text.slice(last, m.index));
    const pair = tags[Number(m[2])];
    if (pair) {
      const [open, close] = pair;
      out += m[3] === '/' ? open : m[1] === '/' ? (close ?? '') : open;
    }
    last = m.index + m[0].length;
  }
  return out + escHtml(text.slice(last));
}

// ── Locale identity ──────────────────────────────────────────────────────────

const SITEMAP_SLUGS = getPages();

const applyIdentity = identityFor({
  base: BASE,
  locales: LANG_ROWS,
  rtl: RTL,
  sourceLocale: SOURCE_LOCALE,
  trailingSlash: TRAILING_SLASH,
  internalHosts: INTERNAL_HOSTS,
  linkParams: LINK_PARAMS,
  jsonldUrls: JSONLD_URLS,
  excluded: EXCLUDED,
  pages: new Set(SITEMAP_SLUGS),
});

function applyLocaleIdentity(html, lang, slug, report) {
  let out = applyIdentity(html, lang, slug, report);
  // Attribution last, so it cannot shift any offset the substitution relied on.
  out = applyPageMarkers(out, BY_PATH[lang], report);
  return applyVisibleLink(out, report);
}

// ── Build ────────────────────────────────────────────────────────────────────

const segFiles = readdirSync(SEG_DIR).filter((f) => f.endsWith('.json'));
if (segFiles.length === 0) {
  console.error('i18n/segments/ is empty. Run: node scripts/i18n/extract.mjs');
  process.exit(1);
}

/**
 * The page set is SITEMAP_SLUGS (above), not "whatever is in dist/". dist/ also holds pages
 * that must never be localised — the Decap CMS admin shell (no lang attribute, no
 * content) and 404.html. Driving the build off the sitemap is also what makes the
 * URL-parity gate meaningful: 237 slugs × N locales, no more and no less.
 */
/** page key (as written by extract.mjs) → segment file */
const segByPage = new Map();
for (const f of segFiles) {
  const parsed = JSON.parse(readFileSync(join(SEG_DIR, f), 'utf8'));
  segByPage.set(parsed.page, parsed);
}

const targets = [];
const missingSource = [];
for (const slug of SITEMAP_SLUGS) {
  const key = slug === '' ? 'index' : slug;
  const entry = segByPage.get(key);
  if (!entry) missingSource.push(slug || '(home)');
  else targets.push({ slug, ...entry });
}
if (missingSource.length) {
  console.error(
    `${missingSource.length} sitemap slug(s) have no built English page: ${missingSource.slice(0, 10).join(', ')}`
  );
  process.exit(1);
}
console.log(
  `localising ${targets.length} slugs × ${LANGS.length} locale(s) = ${(targets.length * LANGS.length).toLocaleString()} pages\n`
);

let builtPages = 0;

/** Units that are names or acronyms: published as written unless a stored text replaced them. */
const KEPT = new Set(
  Object.entries(existsSync(SOURCE_FILE) ? JSON.parse(readFileSync(SOURCE_FILE, 'utf8')) : {})
    .filter(([, unit]) => unit.keep)
    .map(([hash]) => hash)
);

/**
 * Every monetary amount seen, across every locale, written to i18n/locale-format.json.
 *
 * This is the deliberate answer to "does it convert currency?" — no, and here is the
 * list so you can decide per market. A price is a commercial commitment; a build script
 * is the wrong thing to be making one on your behalf at a rate it cannot check.
 */
const moneyFindings = [];

for (const lang of LANGS) {
  const tmFile = join(TM_DIR, `${lang}.json`);
  if (!existsSync(tmFile)) {
    console.error(`No translation memory for "${lang}". Run: node scripts/i18n/translate.mjs --lang ${lang}`);
    process.exit(1);
  }
  const tm = JSON.parse(readFileSync(tmFile, 'utf8'));
  // Reused text is published exactly as it was stored: no number reformatting.
  const stored = storedHashes(readSeed(TM_DIR, lang));

  // A stale locale directory would leave orphan pages behind after a slug is removed.
  rmSync(join(DIST, lang), { recursive: true, force: true });

  const report = { pages: 0, replaced: 0, untranslated: 0, misses: new Set() };
  const INTL_TAG = intlLocale(BY_PATH[lang]);
  let formatCount = 0;

  for (const target of targets) {
    const { slug, file, segments } = target;
    const source = join(ROOT, file);
    if (!existsSync(source)) continue;

    let html = readFileSync(source, 'utf8');

    /** The memory's translation with this locale's number forms, or undefined. */
    const lookup = (hash) => {
      const translated = tm[hash];
      if (translated === undefined) {
        report.untranslated++;
        return undefined;
      }
      // Locale conventions are applied HERE, not in the model: rule 4 of the translation
      // prompt tells the model to leave numbers alone precisely so this step can rewrite
      // their presentation deterministically. Values are never changed — see
      // format-locale.mjs for why currency conversion is permanently out of scope.
      let localized = translated;
      if (LOCALE_FORMAT.enabled && !stored.has(hash) && !KEPT.has(hash)) {
        const formatted = formatText(translated, INTL_TAG, LOCALE_FORMAT);
        localized = formatted.text;
        formatCount += formatted.changes.length;
        for (const m of formatted.money) {
          moneyFindings.push({ page: slug || '(home)', currency: m.currency, value: m.value, wrote: m.wrote });
        }
      }
      report.replaced++;
      return localized;
    };

    const splice = (text, from, to, replacement) => text.slice(0, from) + replacement + text.slice(to);

    // Right-to-left: segments are already sorted descending, so earlier offsets stay valid.
    for (const seg of segments) {
      // Attributes of inline tags inside a block, last one first.
      const inner = (seg.inner ?? [])
        .map((a) => ({ ...a, text: lookup(a.hash) }))
        .filter((a) => a.text !== undefined)
        .sort((a, b) => b.start - a.start);
      let localized = lookup(seg.hash);
      if (localized !== undefined && seg.fit && FIT_SNIPPETS && !KEPT.has(seg.hash)) {
        localized = fitSnippet(localized, seg.fit, FIT_SNIPPETS);
      }

      if (localized === undefined) {
        // The block stays in the source language; its translated attributes still apply.
        for (const a of inner) html = splice(html, a.start, a.end, renderAttr(a.text, a.quote));
        continue;
      }

      let replacement;
      if (seg.kind === 'block') {
        const tags = (seg.tags ?? []).map((pair) => [...pair]);
        for (const a of inner) {
          tags[a.tag][0] = splice(tags[a.tag][0], a.start - a.at, a.end - a.at, renderAttr(a.text, a.quote));
        }
        replacement = renderBlock(localized, tags);
      } else if (seg.kind === 'jsonld') replacement = escJson(localized);
      else if (seg.kind.startsWith('attr:')) replacement = renderAttr(localized, seg.quote);
      else replacement = escHtml(localized);

      html = splice(html, seg.start, seg.end, replacement);
    }

    html = applyLocaleIdentity(html, lang, slug, report);

    const outPath = slug ? join(DIST, lang, slug, 'index.html') : join(DIST, lang, 'index.html');
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, html);
    report.pages++;
  }

  console.log(
    `${lang}: ${report.pages} pages, ${report.replaced.toLocaleString()} segments replaced, ` +
      `${report.untranslated.toLocaleString()} left in English`
  );
  if (LOCALE_FORMAT.enabled && formatCount) {
    console.log(`  ${formatCount.toLocaleString()} number/currency/percent forms rewritten for ${INTL_TAG}`);
  }
  if (report.misses.size) {
    console.log(`  ⚠ identity rules that matched nothing: ${[...report.misses].join(', ')}`);
  }
  builtPages += report.pages;
}

// Disclosed at the point of action, not buried in a README: this is what the pages
// now carry, and which key removes it.
if (LOCALE_FORMAT.enabled) {
  const byCurrency = {};
  for (const m of moneyFindings) byCurrency[m.currency] = (byCurrency[m.currency] ?? 0) + 1;
  writeFileSync(
    join(I18N_DIR, 'locale-format.json'),
    JSON.stringify({ counts: byCurrency, total: moneyFindings.length, findings: moneyFindings }, null, 2)
  );
  if (moneyFindings.length) {
    const summary = Object.entries(byCurrency).map(([c, n]) => `${n} ${c}`).join(', ');
    console.log(
      `\n\u2139 ${moneyFindings.length.toLocaleString()} monetary amount(s) reformatted, never converted (${summary}).` +
        `\n  Values are unchanged in every locale. Review i18n/locale-format.json to decide` +
        `\n  whether any market needs a different price — this pipeline will not guess one.`
    );
  }
}

const attrBytes = markerBytes(BY_PATH[LANGS[0]]);
if (attrBytes) {
  console.log(
    `\n${builtPages.toLocaleString()} pages written \u00b7 each carries ${attrBytes} bytes of ` +
      `ConveyThis attribution (0 requests, 0 layout shift; disable with credit.generatorTag / credit.htmlComment)`
  );
}
