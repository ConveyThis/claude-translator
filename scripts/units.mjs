/**
 * What a translation unit is made of. Pure helpers, no config.
 *
 * A unit is a block of text with its inline markup reduced to numbered placeholders:
 *   With <0>Acme</0>, you get <1/> more.
 */

import {
  CARDINALS,
  ORDINALS,
  SCALE_LETTERS,
  SCALE_WORDS,
  arabicTens,
  englishWords,
  isLabel,
  oncePerNumber,
} from './number-words.mjs';

export const PLACEHOLDER_RE = /<\/?\d+\/?>/g;

/** Sorted multiset of placeholders, so order changes are allowed but content is not. */
export function placeholderSet(s) {
  return (String(s).match(PLACEHOLDER_RE) ?? []).slice().sort().join('');
}

/** Why a translation cannot stand in for its source, or null when it can. */
export function validate(source, translated) {
  // Ordinary white space is a failed answer. A non-breaking space is deliberate.
  if (typeof translated !== 'string' || !/[^ \t\r\n]/.test(translated)) return 'empty';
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
    // The translation goes in exactly as it was given; only the source's spacing is added.
    out += lead + translated + trail;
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

const SPACE = String.raw`[\u00a0\u202f ]`;
/**
 * A comma or dot joins digits ("1,234.5"). A space joins them only as a thousands
 * separator: groups of exactly three digits after at most three ("im Jahr 2025 635,7
 * Millionen" and "27, 2026" are two numbers each).
 */
const NUM = String.raw`(?:(?<!\d)\d{1,3}(?:${SPACE}\d{3})+(?!\d)|\d+)(?:[.,]\d+)*`;

const WORD_SCALES = SCALE_WORDS.map(([factor, pattern]) => ({ factor, pattern, exact: new RegExp(`^(?:${pattern})$`, 'u') }));
/**
 * "billion" is a thousand millions in English only. Every other language that writes the
 * word this way (French, German, Danish, Norwegian, Swedish) means a million millions, and
 * "trillion" moves with it.
 */
const SCALE_BY_LANGUAGE = /^(?:([Bb]illions?)|[Tt]rillions?)$/;
const NUMBER_RE = new RegExp(
  `(${NUM})(?:` +
    `(?:${SPACE}?[$€£¥])?[\\u00a0\\u202f \\u2010\\u2011-]?(${WORD_SCALES.map((s) => s.pattern).join('|')}|[Bb]illions?|[Tt]rillions?)` +
    // A lone letter: "10K", "5 M", but not "10 T-shirts" or "5 B2B shops".
    `|(${SPACE}?[KkКкMB]|T)(?![-\\d])|([KMB])(?=-\\d)` +
    `)?(?![\\p{Script=Latin}\\p{Script=Cyrillic}])`,
  'gu'
);
/** The same number when what follows is no multiplier at all ("12px", "3rd"). */
const DIGITS_RE = new RegExp(NUM, 'gu');

const MONTHS =
  /\b(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?|(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:UARY|RUARY|CH|IL|E|Y|UST|T|TEMBER|OBER|EMBER)?)\b/g;
const MONTH_ORDER = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A month written as a word in a translation. */
const MONTH_WORD =
  /(?<!\p{L})(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?!\p{L})/iu;

function amount(digits, factor) {
  const grouped = /^\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+$/;
  const groupedDecimal = /^(\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+)[.,](\d{1,2})$/;
  const indian = /^(\d{1,2}(?:,\d{2})+,\d{3})(\.\d+)?$/;
  let plain;
  if (grouped.test(digits)) plain = digits.replace(/[.,\u00a0\u202f ]/g, '');
  else if (groupedDecimal.test(digits)) {
    const [, whole, decimals] = groupedDecimal.exec(digits);
    plain = `${whole.replace(/[.,\u00a0\u202f ]/g, '')}.${decimals}`;
  } else if (indian.test(digits)) plain = digits.replace(/,/g, '');
  else if (/^\d+(?:[.,]\d+)?$/.test(digits)) plain = digits.replace(',', '.');
  // A version or an address ("1.2.3"): compare the digits as they are.
  else return digits.replace(/[.,\u00a0\u202f ]/g, '');
  return String(Math.round(Number(plain) * factor * 1000) / 1000);
}

/**
 * Japanese and Chinese add the parts of one number, with or without spaces:
 * "1億500万" and "1 億 500 万" are 105,000,000, "11万2千" is 112,000.
 */
const CJK_PART = String.raw`\d+(?:[.,]\d+)*[\u00a0 ]?(?:千[万億兆]?|[万億兆])`;
const CJK_NUMBER = new RegExp(String.raw`${CJK_PART}(?:[\u00a0 ]?${CJK_PART})*(?:\d+(?:,\d{3})*)?`, 'g');
const CJK_FACTOR = { 兆: 1e12, 億: 1e8, 万: 1e4, 千: 1e3 };
function cjkValue(written) {
  const out = [];
  let total = 0;
  let previous = Infinity;
  for (const [, digits, units] of written.matchAll(/(\d[\d.,]*)[\u00a0 ]?([千万億兆]*)/g)) {
    const factor = [...units].reduce((f, u) => f * CJK_FACTOR[u], 1);
    // Parts get smaller; one that does not starts another number.
    if (factor >= previous) {
      out.push(total);
      total = 0;
    }
    previous = factor;
    total += Number(digits.replace(/,/g, '')) * factor;
  }
  out.push(total);
  return out.every(Number.isFinite) ? out.map((n) => String(Math.round(n * 1000) / 1000)).join(' | ') : written;
}

/** "un million", "eine Milliarde": the article is the digit 1. */
const ONE_OF =
  /(?<!\p{L})(un|une|uno|una|ein|eine|einem|einen|einer|один|одного|одном)\s+(?=(million|millón|milliard|billion|billón|trillion|trillón|миллион|миллиард|триллион))/giu;

/** One spelling for what means the same, before numbers are read. */
function normalized(text) {
  return String(text)
    // A line break or picture ends a number: "$1,100<1/>220" is not 1,100,220.
    .replace(/<\d+\/>/g, ' | ')
    .replace(/<\/?\d+>/g, ' ')
    .normalize('NFKC') // full-width digits
    .replace(/[\u200e\u200f\u061c]/g, '') // direction marks inside Arabic numbers
    .replace(/[\u0660-\u0669]/g, (d) => d.codePointAt(0) - 0x660) // ٠ to ٩
    .replace(/(?<=\d)\u066b(?=\d)/g, '.')
    .replace(/(?<=\d)\u066c(?=\d)/g, ',')
    .replace(/[\u064b-\u0652]/g, '')
    .replace(/亿/g, '億')
    .replace(/萬/g, '万');
}

/** Names that hold a digit. A translation may write one out or leave it out ("i18n" → "التدويل"). */
const NAMES = /\b(?:i18n|l10n|g11n|t9n|a11y|W3C|W3Techs|B2B|B2C|B2G|C2C|D2C|covid[- ]?19|7[- ]?Eleven)\b/gi;
/**
 * The digits that differ because `text` has names `other` has not. A name that lost only
 * its digits ("W3C" → "WC") is a mistake, not a name left out.
 */
function namesOnlyIn(text, other) {
  const names = text.match(NAMES);
  if (!names) return [];
  const rest = (other.match(NAMES) ?? []).map((n) => n.toLowerCase());
  return names
    .filter((n) => !removeOne(rest, n.toLowerCase()))
    .filter((n) => !new RegExp(`\\b${n.replace(/[- ]?\d+[- ]?/, '-? ?')}\\b`, 'i').test(other))
    .map((n) => n.match(/\d+/)[0]);
}

/**
 * The numbers of a normalized text: [{ value, digits, factor, letter }].
 * `long`: "billion" is 10^12 here.
 */
function readNumbers(text, long) {
  const clean = text
    .replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g, '$1 $2 $3') // 29.07.2026 is a date
    // So are 31/3/26 and 31.03.26.
    .replace(/(?<![\d.,/])(\d{1,2})(?:\/(\d{1,2})\/|\.(\d\d)\.)(\d\d)(?![\d/]|[.,]\d)/g, (m, a, b, c, year) => {
      const [x, y] = [Number(a), Number(b ?? c)].sort((p, q) => p - q);
      return x >= 1 && x <= 12 && y <= 31 ? `${a} ${b ?? c} 20${year}` : m;
    })
    .replace(/(\d)\s?[:h]00(?!\d)/g, '$1') // "9:00" and "9h00" are "9"
    .replace(ONE_OF, '1 ')
    .replace(CJK_NUMBER, cjkValue);
  const out = [];
  const at = new Map();
  for (const m of clean.matchAll(NUMBER_RE)) at.set(m.index, m);
  for (const plain of clean.matchAll(DIGITS_RE)) {
    const m = at.get(plain.index);
    // Digits glued to a letter are part of a name ("B2B", "H2O"): what follows them is not a
    // multiplier, so "2B" there is not two billion.
    // Latin and Cyrillic only: Arabic writes "and" onto the number ("و20 مليون").
    const named = /[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(clean[plain.index - 1] ?? '');
    const scale = named || !m ? undefined : m[2];
    const letter = named || !m ? undefined : (m[3] ?? m[4])?.trim();
    const byLanguage = SCALE_BY_LANGUAGE.exec(scale ?? '');
    let factor = 1;
    if (byLanguage) factor = byLanguage[1] ? (long ? 1e12 : 1e9) : long ? 1e18 : 1e12;
    else if (scale) factor = WORD_SCALES.find((s) => s.exact.test(scale)).factor;
    else if (letter) factor = SCALE_LETTERS[letter];
    out.push({ value: amount(plain[0], factor), digits: plain[0], factor, letter });
  }
  return out;
}

/**
 * The numbers of a text as comparable values, however each language writes them.
 * `long`: the text is in a language where "billion" is 10^12.
 */
export const numeralMultiset = (text, { long = false } = {}) =>
  readNumbers(normalized(text), long)
    .map((n) => n.value)
    .sort();

const removeOne = (list, value) => {
  const i = list.indexOf(value);
  if (i === -1) return false;
  list.splice(i, 1);
  return true;
};

const ENGLISH_BILLION = /\d\s?([Bb]illion|[Tt]rillion)(s?\s+[A-Za-z]+)/g;
const ROUND_THE_CLOCK = /\b24\s?\/\s?7\b|\b(?:a?round|all around)[- ]the[- ]clock\b/i;
/** A 1 before a counter or the thing counted: "1つ", "1 か月", "1ページ". */
const ONE_COUNTED = /(?<![\d.,])1[\u00a0 ]?(?!月(?!間))[つか\p{Script=Han}\p{Script=Katakana}]/u;
const CJK = /[\u3040-\u30ff\u4e00-\u9fff]/;
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Does the English use `n` to count something? Only then can a word stand for it: not in a
 * name ("B2B"), a list marker ("2) Reach more people"), a time or a version.
 */
const counts = (english, n) =>
  new RegExp(`(?<!^\\s*)(?<!(?!x)\\p{L}|\\d[.,:/]?)${escaped(n)}(?![.,:/]?\\d|(?!x)\\p{L})|^\\s*${escaped(n)}(?![.,:/]?\\d|\\p{L}|[.)])`, 'iu').test(english);

const PM = /\b(\d{1,2})(?::\d\d)?\s?(?:p\.?m\b|م(?!\p{L}))/giu;

/** Centuries and decades are renamed freely ("the 1800s", "20th century"). */
const erasOf = (english) => [
  ...[...english.matchAll(/\b(\d\d)00s\b/g)].flatMap((m) => [`${m[1]}00`, String(Number(m[1]) + 1)]),
  ...[...english.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)[- ]century\b/gi)].map((m) => m[1]),
];

/** Values the English suggests without writing them as a number. */
function suggested(from) {
  const out = new Set([...from.matchAll(PM)].map((m) => String(Number(m[1]) + 12)));
  if (ROUND_THE_CLOCK.test(from)) ['24', '7', '365'].forEach((n) => out.add(n));
  // "4-6" may be listed as "4, 5 and 6".
  for (const [, first, last] of from.matchAll(/(?<![\d.,-])(\d{1,2})\s?[-\u2010-\u2013]\s?(\d{1,2})(?![\d.,-])/g)) {
    if (last - first <= 5) for (let n = Number(first) + 1; n < last; n++) out.add(String(n));
  }
  return out;
}

/** Is a word for `n` in the text, or the number itself? */
const expresses = (to, numbers, n) => numbers.includes(n) || (CARDINALS.get(n) ?? []).some((re) => to.match(re));

/**
 * Numbers only the translation has, without the ones that are translation style. Takes
 * from `lost` what such a number stands for, and lists in `spelled` the English number
 * words it was written for.
 */
function unexplainedExtra({ from, to, a, b, lost, extra, words, months, long }, spelled) {
  const allowed = new Set([...a, ...erasOf(from), ...suggested(from), ...words.loose]);
  const added = namesOnlyIn(to, from);
  const cjk = CJK.test(to);
  return extra.filter((n) => {
    // A number the source has, said again ("24 heures sur 24"), changes nothing.
    if (allowed.has(n.value)) return false;
    if (words.counted.has(n.value)) {
      spelled.push(n.value);
      return false;
    }
    if (removeOne(months, n.value) || removeOne(added, n.value)) return false;
    if (cjk) {
      // Counting a thing takes a 1 that English leaves to an article: "per word" → "1語あたり".
      // Not where an English number has gone missing: "three ways" → "1つの方法".
      if (n.value === '1' && (ONE_COUNTED.test(to) || /\b(a|an)\b/i.test(from))) return [...words.plain].some((w) => !expresses(to, b, w));
      // "more than two" → "3つ以上".
      const below = String(n.value - 1);
      if (/\bmore than /i.test(from) && words.counted.has(below) && new RegExp(`${escaped(n.value)} ?\\p{L}{0,3}以上`, 'u').test(to)) return false;
    }
    // "The 2026 World Cup brings millions" can end up as "2026 ملايين" with nothing between.
    if (n.factor > 1 && !n.letter && words.loose.has(String(n.factor)) && removeOne(lost, amount(n.digits, 1))) return false;
    // French "B$" is read both ways.
    if (long && n.letter === 'B' && removeOne(lost, amount(n.digits, 1e12))) return false;
    // "the 1960s and 70s" → "1960 et 1970".
    const decade = /^19(\d0)$/.exec(n.value)?.[1];
    return !(decade && new RegExp(`\\b${decade}s\\b`).test(from) && removeOne(lost, decade));
  });
}

/** Numbers only the English has, without the ones the translation says in words. */
function unexplainedLost({ from, to, lost, words }, spelled) {
  const eras = erasOf(from);
  const clock = [...from.matchAll(PM)].map((m) => m[1]);
  // An ISO date's month may be written as a word in the translation.
  const isoMonths = MONTH_WORD.test(to) ? [...from.matchAll(/\b\d{4}-(\d{2})-\d{2}\b/g)].map((m) => String(Number(m[1]))) : [];
  const dropped = namesOnlyIn(from, to);
  const tens = arabicTens(to);
  const used = new Map();
  /** Is there a word for `n` that neither the English words nor another lost number needs? */
  const said = (n) => {
    if (removeOne(tens, n) || (new RegExp(`\\b${escaped(n)}s\\b`).test(from) && removeOne(tens, `19${n}`))) return true;
    const patterns = CARDINALS.get(n);
    if (!patterns || !(Number(n) >= 1000 || counts(from, n) || isLabel(from, n))) return false;
    const spoken = patterns.reduce((sum, re) => sum + (to.match(re)?.length ?? 0), 0);
    // Articles are everywhere, so "1" cannot be counted out.
    if (n === '1') return spoken > 0;
    const before = used.get(n) ?? Math.max(0, (words.counted.get(n) ?? 0) - spelled.filter((v) => v === n).length);
    used.set(n, before + 1);
    return spoken > before;
  };
  return lost.filter(
    (n) =>
      !eras.includes(n) &&
      !removeOne(clock, n) &&
      !removeOne(dropped, n) &&
      !removeOne(isoMonths, n) &&
      !said(n) &&
      !(ORDINALS.has(n) && isLabel(from, n) && ORDINALS.get(n).test(to)) &&
      // "every $1" → "every dollar", "1 in 5" → "every fifth".
      !(n === '1' && /\b(?:every|each|per) [$€£]?1\b(?![.,]?\d)|\b1 in \d/i.test(from)) &&
      !(n === '12' && /\bK-12\b/.test(from)) &&
      !(n === '100' && /\b100\s?% of the time\b/i.test(from))
  );
}

/**
 * null when the translation carries the same numbers, otherwise [source, translation].
 *
 * Not counted as a difference, because it is ordinary translation style: other separators
 * and digits, "10,000" as "1万" or "10K", "2 billion" as "2 Milliarden", a number word
 * written as digits or the reverse, a month written as a number or a word, "6pm" as 18:00,
 * "the 1800s" as the 19th century, "24/7" said in words, a number said twice, and the "1"
 * a Japanese or Chinese counter needs.
 */
export function numeralDrift(source, translated) {
  if (source === translated) return null;
  const english = normalized(source);
  let to = normalized(translated);
  // In a language with another script the word "billion" can only be English. In a Latin one
  // it is English where the phrase was left as it is in the source.
  const long = !/(?!\p{Script=Latin})\p{L}/u.test(to);
  if (long) {
    to = to.replace(ENGLISH_BILLION, (m, word, rest) =>
      english.includes(m) ? m.replace(word + rest, `${/^b/i.test(word) ? 'Mrd' : 'трлн'} ${rest}`) : m
    );
  }
  const from = oncePerNumber(english.replace(/\b3(rd)?[- ]party\b/gi, 'third party'));

  const months = [...from.matchAll(MONTHS)].map((m) => String(MONTH_ORDER.indexOf((m[1] ?? m[2]).toLowerCase()) + 1));
  // "November 30" may come back as "30.11.", which is two numbers and not a decimal. Only
  // when the second one is a month the source names: "arrives in 7.2." is a version.
  to = to.replace(/(?<![\d.,])(\d{1,2})\.(\d{1,2})\.(?!\d)/g, (m, day, month) =>
    months.includes(String(Number(month))) ? `${day} ${month} ` : m
  );

  const a = readNumbers(from.replace(/\b24\s?\/\s?7\b/g, ' '), false).map((n) => n.value);
  const read = readNumbers(to, long);
  const lost = [...a];
  const extra = read.filter((n) => !removeOne(lost, n.value));
  if (!lost.length && !extra.length) return null;

  const pair = { from, to, a, b: read.map((n) => n.value), lost, extra, words: englishWords(from), months, long };
  const spelled = [];
  return unexplainedExtra(pair, spelled).length || unexplainedLost(pair, spelled).length
    ? [numeralMultiset(source), numeralMultiset(translated, { long })]
    : null;
}

/** A recognisable cause worth fixing in bulk, or undefined. */
export const numberProblem = (translated) =>
  /\d\u3002\d/.test(translated) ? 'decimal point written as an ideographic full stop' : undefined;
