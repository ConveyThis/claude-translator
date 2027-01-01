/**
 * ConveyThis website translation API: POST {host}/website/translate/
 *
 * Not a chat model, so this adapter does not use request()/parse(). It exports
 * translateUnits() and runs its own requests.
 *
 * ── Why a block is sent as its separate text nodes ───────────────────────────
 * The rest of this pipeline sends a whole block with placeholders, "With <0>Acme</0>".
 * The ConveyThis API has no notion of those placeholders: they start with a digit, so
 * nothing on the way treats them as markup, and nothing checks that they come back. A
 * damaged answer would also be stored and served again on every retry. So each block is
 * split at its placeholders, each piece of text is one segment, and the block is put back
 * together here. It is also how the translations already stored in a ConveyThis project
 * are keyed (one text node each), so they are found and reused.
 *
 * ── Every call writes ────────────────────────────────────────────────────────
 * A segment the project does not have yet is translated, stored against the page named in
 * `referrer`, and counted against the account's word quota. `--dry` shows what would be
 * sent without sending it.
 *
 * The answer can be partial and still say "success" (word limit reached, translation
 * stopped, a provider failed). A block with any piece missing is left in the source
 * language and reported, never shipped half translated.
 *
 * ── Full pages ───────────────────────────────────────────────────────────────
 * The API keeps a word count per page address, and a page that has reached its limit
 * serves what it already holds and silently translates nothing new. Strings a page does
 * not answer for are therefore sent again under the page's own file address
 * (".../index.html"), which has its own count. The text stays in the project either way.
 */

import { decodeEntities } from '../html.mjs';
import { splitUnit, joinUnit, textNodes, isUntranslatable } from '../units.mjs';

export const id = 'conveythis';
export const label = 'ConveyThis API';
export const defaultModel = 'website/translate';
export const envKeys = ['CONVEYTHIS_API_KEY'];
export const pricing = () => null; // billed in words by your ConveyThis plan

export const DEFAULT_HOST = 'https://api.conveythis.com';

/** The API drops longer segments without saying so. */
const MAX_SEGMENT_CHARS = 14000;

const DEFAULTS = {
  batchSegments: 100,
  batchChars: 20000,
  concurrency: 4,
  maxRetries: 5,
  retryBaseMs: 1000,
  missingRetries: 1,
  /** File names tried, in order, for strings their page address did not answer for. */
  overflowPages: ['index.html', 'index-2.html'],
  missingDelayMs: 5000,
  timeoutMs: 120000,
  /** Give up after this many requests in a row that yield nothing at all. */
  maxEmptyInARow: 10,
};

/** Refusals about one page. Anything else is about the account or the setup. */
const PAGE_ERRORS = /not whitelisted|translation is excluded|non-translatable technical|page is disabled/i;

export class ConveyThisError extends Error {
  constructor(message, { fatal = false, page = false } = {}) {
    super(message);
    this.name = 'ConveyThisError';
    this.fatal = fatal;
    this.page = page;
  }
}

/** Word count the way the API counts it: runs of non-space characters. */
export const countWords = (s) => s.trim().split(/\s+/).length;

/** Spacing and entity differences the server may introduce between what we send and get. */
const canonical = (s) => decodeEntities(s).replace(/[\s\u00a0]+/g, ' ').trim();

const pageUrl = (siteUrl, slug) => encodeURI(slug === 'index' || !slug ? `${siteUrl}/` : `${siteUrl}/${slug}`);

/** The page's own file address: "https://e.com/" → "https://e.com/index.html". */
export const overflowUrl = (referrer, file) => `${referrer.replace(/\/$/, '')}/${file}`;

const pathOf = (referrer) => new URL(referrer).pathname;

/** What kind of string this is, for the project's segment filter. Plain text is "text". */
function typeOf(unit) {
  if (unit.kind === 'jsonld') return 'structured_data';
  if (String(unit.el ?? '').startsWith('meta:')) return 'meta';
  if (unit.kind === 'attr:alt') return 'attr_alt';
  if (unit.kind === 'attr:title') return 'attr_title';
  if (unit.kind === 'attr:placeholder') return 'attr_placeholder';
  return 'text';
}

/**
 * Turn units into the segments to send, grouped by the page each was first seen on.
 * Every distinct string is sent once, however many blocks contain it.
 *
 *   units  [[hash, { text, sample, kind, el }]]
 *   keep   (string) => true when the string stays as written and is not sent
 *   known  Map(string -> translation) already stored: used as is, not sent
 */
export function plan(units, { siteUrl, keep = isUntranslatable, known = new Map() }) {
  const pages = new Map(); // referrer -> [segment]
  const types = new Map(); // segment -> Set
  const tooLong = new Set();
  const seen = new Set();

  for (const [, unit] of units) {
    for (const node of textNodes(unit.text)) {
      if (known.has(node) || keep(node)) continue;
      (types.get(node) ?? types.set(node, new Set()).get(node)).add(typeOf(unit));
      if (seen.has(node)) continue;
      seen.add(node);
      if (node.length > MAX_SEGMENT_CHARS) {
        tooLong.add(node);
        continue;
      }
      const referrer = pageUrl(siteUrl, unit.sample);
      (pages.get(referrer) ?? pages.set(referrer, []).get(referrer)).push(node);
    }
  }

  const segments = [...pages.values()].flat();
  return {
    pages,
    types,
    tooLong,
    segments: segments.length,
    words: segments.reduce((n, s) => n + countWords(s), 0),
  };
}

function chunk(segments, maxCount, maxChars) {
  const out = [];
  let current = [];
  let size = 0;
  for (const s of segments) {
    if (current.length && (current.length >= maxCount || size + s.length > maxChars)) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push(s);
    size += s.length;
  }
  if (current.length) out.push(current);
  return out;
}

/** The number of requests a plan turns into. */
export const requestCount = (planned, settings = {}) => {
  const s = { ...DEFAULTS, ...settings };
  return [...planned.pages.values()].reduce((n, list) => n + chunk(list, s.batchSegments, s.batchChars).length, 0);
};

export function endpoint(baseUrl) {
  const url = new URL(`${(baseUrl || DEFAULT_HOST).replace(/\/$/, '')}/website/translate/`);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) {
    throw new ConveyThisError(`Refusing to send the API key over ${url.protocol}//${url.host}. Use https.`, {
      fatal: true,
    });
  }
  return url.href;
}

/** One segment's translation, or why it cannot be used. */
function problemWith(source, translated) {
  if (typeof translated !== 'string' || !translated.trim()) return 'empty';
  if (/<\/?\d+\/?>/.test(translated) && !/<\/?\d+\/?>/.test(source)) return 'invented a placeholder';
  for (const junk of ['\ufffd', '\u2047']) {
    if (translated.includes(junk) && !source.includes(junk)) return 'broken characters';
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One request with retries. Resolves to Map(segment -> translation). */
export async function callApi(body, { url, key, settings, log, fetchImpl = fetch }) {
  const s = { ...DEFAULTS, ...settings };
  const redact = (text) => (key ? String(text).split(key).join('[key]') : String(text));

  for (let attempt = 1; ; attempt++) {
    let failure;
    let wait = Math.min(2 ** (attempt - 1) * s.retryBaseMs, 30000);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Api-Key': key, 'X-CT-Edge': '1' },
        body: JSON.stringify(body),
        redirect: 'error', // never carry the key to another host
        signal: AbortSignal.timeout(s.timeoutMs),
      });
      const text = await res.text();

      if (res.status === 429 || res.status >= 500) {
        failure = `HTTP ${res.status}`;
        const after = Number(res.headers.get('retry-after'));
        if (after > 0) wait = Math.min(after * 1000, 120000);
      } else if (!res.ok) {
        throw new ConveyThisError(`ConveyThis API HTTP ${res.status}: ${redact(text).slice(0, 200)}`, { fatal: true });
      } else {
        let answer;
        try {
          answer = JSON.parse(text);
        } catch {
          failure = 'an answer that is not JSON';
        }
        if (answer) return readAnswer(answer, body.segments, redact);
      }
    } catch (err) {
      if (err instanceof ConveyThisError) throw err;
      failure = err.name === 'TimeoutError' ? 'timeout' : redact(err.cause?.code ?? err.message);
    }

    if (attempt > s.maxRetries) {
      throw new ConveyThisError(`ConveyThis API failed after ${s.maxRetries} retries (${failure})`);
    }
    log?.(`  ${failure}, retry ${attempt} in ${wait}ms`);
    await sleep(wait);
  }
}

function readAnswer(answer, sent, redact) {
  if (answer.status !== 'success') {
    const message = redact([answer.message].flat().join(' ') || 'no message');
    const page = PAGE_ERRORS.test(message);
    throw new ConveyThisError(`ConveyThis API: ${message}`, { page, fatal: !page });
  }
  const rows = Array.isArray(answer.data) ? answer.data : Object.values(answer.data ?? {});
  const exact = new Set(sent);
  const loose = new Map();
  for (const s of sent) (loose.get(canonical(s)) ?? loose.set(canonical(s), []).get(canonical(s))).push(s);

  const found = new Map();
  const near = [];
  for (const row of rows) {
    if (typeof row?.source_text !== 'string' || typeof row.translate_text !== 'string') continue;
    if (exact.has(row.source_text)) found.set(row.source_text, row.translate_text);
    else near.push(row);
  }
  for (const row of near) {
    for (const s of loose.get(canonical(row.source_text)) ?? []) {
      if (!found.has(s)) found.set(s, row.translate_text);
    }
  }
  return found;
}

/**
 * Translate units for one language.
 *
 *   onResult(hash, translated, { stored })  a whole unit is ready; `stored` pieces of it
 *                                           came from `known`
 *   onFail({ hash, problem, source }) a unit stays in the source language
 *   onBatch(done, total)              after every request, for checkpoints
 *
 * Throws ConveyThisError for anything that makes continuing pointless. Units delivered
 * before the throw are already with the caller.
 */
export async function translateUnits({
  units, row, sourceLocale = 'en', key, baseUrl, siteUrl, settings = {}, keep = isUntranslatable,
  onResult, onFail, onBatch, log, fetchImpl, known = new Map(),
}) {
  const s = { ...DEFAULTS, ...settings };
  const url = endpoint(baseUrl);
  const planned = plan(units, { siteUrl, keep, known });
  const translations = new Map(); // segment -> translation
  const problems = new Map(); // segment -> why it has none
  const triedUnder = new Map(); // segment -> the page addresses it was sent with
  const stats = { requests: 0, segments: planned.segments, words: planned.words, translatedSegments: 0, overflow: 0 };

  const waiting = new Map(); // segment -> units that need it
  const open = new Map(); // hash -> { unit, left }

  const resolve = (core) => known.get(core) ?? (keep(core) ? core : translations.get(core));
  const finish = (hash, unit) => {
    const joined = joinUnit(splitUnit(unit.text), resolve);
    open.delete(hash);
    onResult(hash, joined.text, { stored: textNodes(unit.text).filter((n) => known.has(n)).length });
  };

  for (const [hash, unit] of units) {
    const needed = new Set(textNodes(unit.text).filter((n) => !known.has(n) && !keep(n)));
    if (needed.size === 0) {
      finish(hash, unit);
      continue;
    }
    open.set(hash, { unit, left: needed.size });
    for (const n of needed) (waiting.get(n) ?? waiting.set(n, []).get(n)).push(hash);
  }

  const accept = (segment, translated) => {
    translations.set(segment, translated);
    problems.delete(segment);
    stats.translatedSegments++;
    for (const hash of waiting.get(segment) ?? []) {
      const entry = open.get(hash);
      if (entry && --entry.left === 0) finish(hash, entry.unit);
    }
  };

  for (const segment of planned.tooLong) problems.set(segment, 'longer than the API accepts');

  let total = requestCount(planned, s);
  let done = 0;
  let barren = 0;
  let stop = null;

  /** Send every page once. Returns the pages that still have unanswered segments. */
  async function pass(pages, firstTime) {
    const queue = [...pages];
    const missing = new Map();

    const worker = async () => {
      // One page at a time per worker: the API creates a page row on first contact.
      for (let next = queue.shift(); next && !stop; next = queue.shift()) {
        const [referrer, segments] = next;
        for (const batch of chunk(segments, s.batchSegments, s.batchChars)) {
          if (stop) return;
          const body = {
            referrer,
            source_language: sourceLocale,
            target_language: row.apiCode ?? row.pathCode,
            segments: batch,
            segment_types: batch.flatMap((text) => {
              const set = planned.types.get(text);
              return set && !(set.size === 1 && set.has('text')) ? [{ text, types: [...set].sort() }] : [];
            }),
          };
          let answered;
          try {
            stats.requests++;
            for (const segment of batch) {
              (triedUnder.get(segment) ?? triedUnder.set(segment, new Set()).get(segment)).add(pathOf(referrer));
            }
            answered = await callApi(body, { url, key, settings: s, log, fetchImpl });
          } catch (err) {
            if (err.fatal) {
              stop = err;
              return;
            }
            log?.(`  ${referrer}: ${err.message}`);
            for (const segment of batch) problems.set(segment, err.message);
            if (err.page) break; // the rest of this page would be refused too
            answered = new Map();
          }

          let usable = 0;
          for (const segment of batch) {
            const translated = answered.get(segment);
            const problem = translated === undefined ? 'not returned by the API' : problemWith(segment, translated);
            if (!problem) {
              usable++;
              accept(segment, translated);
              continue;
            }
            if (!problems.has(segment)) problems.set(segment, problem);
            (missing.get(referrer) ?? missing.set(referrer, []).get(referrer)).push(segment);
          }
          // Retry passes hold only what was not answered, so silence there is expected.
          barren = usable ? 0 : barren + (firstTime ? 1 : 0);
          if (barren >= s.maxEmptyInARow) {
            stop = new ConveyThisError(
              `ConveyThis API returned nothing usable for ${barren} requests in a row. Likely causes: the ` +
                'word limit is reached, translation is stopped for this domain, the providers are failing, or ' +
                'what is left are strings the API never translates.',
              { fatal: true }
            );
          }
          onBatch?.(++done, total);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(s.concurrency, queue.length) }, worker));
    return missing;
  }

  const count = (pages) => [...pages.values()].reduce((n, l) => n + l.length, 0);
  const again = async (pages) => {
    total += [...pages.values()].reduce((n, l) => n + chunk(l, s.batchSegments, s.batchChars).length, 0);
    return pass(pages, false);
  };

  let missing = await pass(planned.pages, true);
  for (let retry = 1; retry <= s.missingRetries && missing.size && !stop; retry++) {
    log?.(`  ${count(missing)} segment(s) not answered, asking again (${retry}/${s.missingRetries})`);
    await sleep(s.missingDelayMs);
    missing = await again(missing);
  }

  // `missing` stays keyed by the real page; only the address sent with the request moves.
  for (const file of s.overflowPages || []) {
    if (!missing.size || stop) break;
    const before = count(missing);
    const origin = new Map([...missing.keys()].map((referrer) => [overflowUrl(referrer, file), referrer]));
    log?.(`  ${before} segment(s) not answered by their page, asking under ${file}`);
    const left = await again(new Map([...origin].map(([moved, referrer]) => [moved, missing.get(referrer)])));
    missing = new Map([...left].map(([moved, segments]) => [origin.get(moved), segments]));
    stats.overflow += before - count(missing);
  }

  if (stop) throw stop;

  for (const [hash, { unit }] of open) {
    const node = textNodes(unit.text).find((n) => resolve(n) === undefined);
    onFail?.({
      hash,
      problem: problems.get(node) ?? 'not returned by the API',
      source: unit.text.slice(0, 120),
      pages: [...(triedUnder.get(node) ?? [])],
    });
  }
  return stats;
}
