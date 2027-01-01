/**
 * What a translation unit is made of. Pure helpers, no config.
 *
 * A unit is a block of text with its inline markup reduced to numbered placeholders:
 *   With <0>Acme</0>, you get <1/> more.
 */

export const PLACEHOLDER_RE = /<\/?\d+\/?>/g;

/** Sorted multiset of placeholders, so order changes are allowed but content is not. */
export function placeholderSet(s) {
  return (String(s).match(PLACEHOLDER_RE) ?? []).slice().sort().join('');
}

/** Why a translation cannot stand in for its source, or null when it can. */
export function validate(source, translated) {
  if (typeof translated !== 'string' || translated.trim().length === 0) return 'empty';
  if (placeholderSet(source) !== placeholderSet(translated)) return 'placeholder-mismatch';
  return null;
}

/**
 * The text nodes of a unit, with the placeholders between them:
 *   [{ text: "With " }, { mark: "<0>" }, { text: "Acme" }, { mark: "</0>" }, ...]
 * Joining every `text` and `mark` gives the unit back exactly.
 */
export function splitUnit(source) {
  const parts = [];
  let last = 0;
  for (const m of String(source).matchAll(PLACEHOLDER_RE)) {
    if (m.index > last) parts.push({ text: source.slice(last, m.index) });
    parts.push({ mark: m[0] });
    last = m.index + m[0].length;
  }
  if (last < source.length) parts.push({ text: source.slice(last) });
  return parts;
}

/**
 * Rebuild a unit from its parts. `translate(core)` gets each text node trimmed and returns
 * its translation, or undefined. The node's own leading and trailing space is kept.
 * Returns { text, missing }: `text` is undefined when any node has no translation.
 */
export function joinUnit(parts, translate) {
  let out = '';
  const missing = [];
  for (const part of parts) {
    if (part.mark !== undefined) {
      out += part.mark;
      continue;
    }
    const core = part.text.trim();
    if (!core) {
      out += part.text;
      continue;
    }
    const translated = translate(core);
    if (translated === undefined) {
      missing.push(core);
      continue;
    }
    const lead = part.text.slice(0, part.text.length - part.text.trimStart().length);
    const trail = part.text.slice(part.text.trimEnd().length);
    out += lead + translated.trim() + trail;
  }
  return { text: missing.length ? undefined : out, missing };
}

/** The trimmed, non-empty text nodes of a unit. */
export const textNodes = (source) =>
  splitUnit(source).flatMap((p) => (p.text?.trim() ? [p.text.trim()] : []));

/** Text that is the same in every language: no letters, a URL or an e-mail address. */
export const isUntranslatable = (s) =>
  !/\p{L}/u.test(s) || /^(https?:\/\/|\/\/|mailto:|tel:)\S*$/i.test(s) || /^\S+@\S+\.\S+$/.test(s);

/** Segment records of a page, including attributes nested inside a block. */
export const flatSegments = (segments) => segments.flatMap((s) => [s, ...(s.inner ?? [])]);

// ── Numbers ──────────────────────────────────────────────────────────────────

/**
 * A comma or dot joins digits ("1,234.5"). A space joins them only as a thousands
 * separator, before exactly three digits: "27, 2026" and "27 2026" are two numbers.
 */
const NUM_RE = /\d+(?:(?:[.,]|[\u00a0\u202f ](?=\d{3}(?!\d)))\d+)*/g;

const MONTHS = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\b/g;
const MONTH_ORDER = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Numbers reduced to a comparable form: separators stripped, leading zeros dropped. */
export function numeralMultiset(text) {
  return (String(text).replace(/<\/?\d+\/?>/g, ' ').match(NUM_RE) ?? [])
    .map((n) => n.replace(/[.,\u00a0\u202f ]/g, '').replace(/^0+(?=\d)/, ''))
    .sort();
}

/**
 * null when the translation carries the same numbers, otherwise [source, translation].
 * A month written as a word may become a number ("Nov 27" → "11月27日").
 */
export function numeralDrift(source, translated) {
  const a = numeralMultiset(source);
  const b = numeralMultiset(translated);
  const spare = [...b];
  for (const n of a) {
    const i = spare.indexOf(n);
    if (i !== -1) spare.splice(i, 1);
  }
  const months = [...String(source).matchAll(MONTHS)].map((m) => String(MONTH_ORDER.indexOf(m[1]) + 1));
  const unexplained = spare.filter((n) => {
    const i = months.indexOf(n);
    if (i === -1) return true;
    months.splice(i, 1);
    return false;
  });
  const lost = b.length - spare.length < a.length;
  return lost || unexplained.length ? [a, b] : null;
}
