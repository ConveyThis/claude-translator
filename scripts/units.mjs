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

/**
 * A comma or dot joins digits ("1,234.5"). A space joins them only as a thousands
 * separator, before exactly three digits: "27, 2026" and "27 2026" are two numbers.
 */
const NUM = String.raw`\d+(?:(?:[.,]|[\u00a0\u202f ](?=\d{3}(?!\d)))\d+)*`;

/**
 * Ways of writing a multiplier, longest first: "10K", "1万", "2 миллиарда", "3 millones".
 * German "Billionen" and Spanish "billones" are a million millions, not a thousand.
 */
const SCALES = [
  [String.raw`mil millones|milliards?|Milliarden?|Mrd|млрд|миллиард\p{L}{0,3}|billions?|Billion|B|(?:مليار|مليارا|مليارات)(?!\p{L})`, 1e9],
  [String.raw`Billionen|billones|billón|[Tt]rillions?|трлн|триллион\p{L}{0,3}|兆`, 1e12],
  [String.raw`Millionen|Million|millions?|millones|millón|Mio|млн|миллион\p{L}{0,3}|M|(?:مليون|مليونا|ملايين)(?!\p{L})`, 1e6],
  [String.raw`Tausend|thousand|тысяч\p{L}{0,2}|тыс|[Tt]sd|mil|千|K|k|К|к|(?:ألف|ألفا|الف|آلاف)(?!\p{L})`, 1e3],
  [String.raw`万`, 1e4],
  [String.raw`億`, 1e8],
].map(([pattern, factor]) => ({ pattern, factor, exact: new RegExp(`^(?:${pattern})$`, 'u') }));
const NUMBER_RE = new RegExp(
  `(${NUM})(?:[\\u00a0\\u202f ]?(${SCALES.map((s) => s.pattern).join('|')})(?![\\p{Script=Latin}\\p{Script=Cyrillic}]))?`,
  'gu'
);

const MONTHS = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?\b/g;
const MONTH_ORDER = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** English number words a translator may write as digits: "one dashboard" → "1 つ". */
const ENGLISH_WORDS = {
  one: 1, once: 1, single: 1, first: 1, another: 1, each: 1, two: 2, second: 2, twice: 2, double: 2, doubled: 2,
  both: 2, dual: 2, three: 3, third: 3, triple: 3, four: 4, fourth: 4, five: 5, fifth: 5,
  six: 6, sixth: 6, seven: 7, seventh: 7, eight: 8, eighth: 8, nine: 9, ninth: 9, ten: 10,
  tenth: 10, eleven: 11, twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  hundreds: 100, thousand: 1000, thousands: 1000, million: 1e6, millions: 1e6,
  billion: 1e9, billions: 1e9,
};

/** Number words a translation may use for a digit of the source: "4 tips" → "vier Tipps". */
const TRANSLATED_WORDS = [
  [1, /(?<!\p{L})(un|une|una|uno|ein\p{L}{0,2}|од(ин|на|но|ной|ном|ного|ну))(?!\p{L})|一/iu],
  [2, /(?<!\p{L})(deux|dos|zwei\p{L}*|дв[ауе]\p{L}*)(?!\p{L})|二|両/iu],
  [3, /(?<!\p{L})(trois|tres|drei\p{L}*|dritt\p{L}*|тр(и|ех|ёх|ем|ём|еть)\p{L}*|сторонн\p{L}*|tiers|terceros)(?!\p{L})|三/iu],
  [4, /(?<!\p{L})(quatre|cuatro|vier\p{L}*|четыр\p{L}*)(?!\p{L})|四/iu],
  [5, /(?<!\p{L})(cinq|cinco|fünf\p{L}*|пят\p{L}*)(?!\p{L})|五/iu],
  [6, /(?<!\p{L})(six|seis|sechs\p{L}*|шест\p{L}*)(?!\p{L})|六/iu],
  [7, /(?<!\p{L})(sept|siete|sieben\p{L}*|сем[иь]\p{L}*)(?!\p{L})|七/iu],
  [8, /(?<!\p{L})(huit|ocho|acht\p{L}*|восем\p{L}*|восьм\p{L}*)(?!\p{L})|八/iu],
  [9, /(?<!\p{L})(neuf|nueve|neun\p{L}*|девят\p{L}*)(?!\p{L})|九/iu],
  [10, /(?<!\p{L})(dix|diez|zehn\p{L}*|десят\p{L}*)(?!\p{L})|十/iu],
  [11, /(?<!\p{L})(onze|once|elf|одиннадцат\p{L}*)(?!\p{L})|十一/iu],
  [12, /(?<!\p{L})(douze|doce|zwölf|двенадцат\p{L}*)(?!\p{L})|十二/iu],
];

/**
 * The same for Arabic, which also has ordinals ("Step 2" → "the second step") and a dual
 * form ("2 months" is one word). Only the duals listed here are read. Vowel marks are
 * removed before matching.
 */
const ARABIC_WORDS = [
  [1, 'واحد|واحدة'],
  [2, 'اثنان|اثنين|اثنتان|اثنتين|ثاني|ثانية|شهران|شهرين|عامان|عامين|عاملان|عاملين|مرتان|مرتين|خطوتان|خطوتين|نقطتان|نقطتين'],
  [3, 'ثلاث|ثلاثة|ثالث|ثالثة'],
  [4, 'أربع|أربعة|رابع|رابعة'],
  [5, 'خمس|خمسة|خامس|خامسة'],
  [6, 'ست|ستة|سادس|سادسة'],
  [7, 'سبع|سبعة|سابع|سابعة'],
  [8, 'ثمان|ثماني|ثمانية|ثامن|ثامنة'],
  [9, 'تسع|تسعة|تاسع|تاسعة'],
  [10, 'عشر|عشرة|عاشر|عاشرة'],
  [1980, 'ثمانينيات|ثمانينات'],
  [1990, 'تسعينيات|تسعينات'],
].map(([value, words]) => [value, new RegExp(`(?<!\\p{L})[وبلف]?(ال)?(${words})(?!\\p{L})`, 'u')]);
const withoutVowelMarks = (text) => text.replace(/[\u064b-\u0652]/g, '');

/** A month written as a word, in the languages above. */
const MONTH_WORD =
  /(?<!\p{L})(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?!\p{L})/iu;

function amount(digits, scale) {
  const grouped = /^\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+$/;
  const groupedDecimal = /^(\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+)[.,](\d{1,2})$/;
  const factor = SCALES.find((s) => s.exact.test(scale ?? ''))?.factor ?? 1;
  let plain;
  if (grouped.test(digits)) plain = digits.replace(/[.,\u00a0\u202f ]/g, '');
  else if (groupedDecimal.test(digits)) {
    const [, whole, decimals] = groupedDecimal.exec(digits);
    plain = `${whole.replace(/[.,\u00a0\u202f ]/g, '')}.${decimals}`;
  } else if (/^\d+(?:[.,]\d+)?$/.test(digits)) plain = digits.replace(',', '.');
  // A version or an address ("1.2.3"): compare the digits as they are.
  else return digits.replace(/[.,\u00a0\u202f ]/g, '');
  return String(Math.round(Number(plain) * factor * 1000) / 1000);
}

/** Japanese and Chinese add the parts of one number: 1億500万 is 105,000,000. */
const CJK_NUMBER = /(?:\d+(?:[.,]\d+)*[兆億万])+(?:\d+(?:,\d{3})*)?/g;
const CJK_FACTOR = { 兆: 1e12, 億: 1e8, 万: 1e4 };
function cjkValue(written) {
  let total = 0;
  for (const [, digits, unit] of written.matchAll(/([\d.,]+)([兆億万]?)/g)) {
    total += Number(digits.replace(/,/g, '')) * (CJK_FACTOR[unit] ?? 1);
  }
  return Number.isFinite(total) ? String(Math.round(total)) : written;
}

/** "un million", "eine Milliarde": the article is the digit 1. */
const ONE_OF = /(?<!\p{L})(un|une|uno|una|ein|eine|einem|einen|einer|один|одного|одном)\s+(?=(million|millón|milliard|Million|Milliarde|billón|миллион|миллиард))/giu;

/** The numbers of a text as comparable values, however each language writes them. */
export function numeralMultiset(text) {
  const clean = String(text)
    // A line break or picture ends a number: "$1,100<1/>220" is not 1,100,220.
    .replace(/<\d+\/>/g, ' | ')
    .replace(/<\/?\d+>/g, ' ')
    .normalize('NFKC') // full-width digits
    .replace(/[\u064b-\u0652]/g, '')
    .replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g, '$1 $2 $3') // 29.07.2026 is a date
    .replace(/(\d)\s?[:h]00(?!\d)/g, '$1') // "9:00" and "9h00" are "9"
    .replace(ONE_OF, '1 ')
    .replace(CJK_NUMBER, cjkValue);
  // Digits glued to a letter are part of a name ("B2B", "H2O"): what follows them is not a
  // multiplier, so "2B" there is not two billion.
  // Latin and Cyrillic only: Arabic writes "and" onto the number ("و20 مليون").
  const named = (m) => /[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(clean[m.index - 1] ?? '');
  return [...clean.matchAll(NUMBER_RE)].map((m) => amount(m[1], named(m) ? undefined : m[2])).sort();
}

const removeOne = (list, value) => {
  const i = list.indexOf(value);
  if (i === -1) return false;
  list.splice(i, 1);
  return true;
};

/**
 * null when the translation carries the same numbers, otherwise [source, translation].
 *
 * Not counted as a difference, because it is ordinary translation style: other separators,
 * "10,000" as "1万" or "10K", "2 billion" as "2 Milliarden", a number word written as
 * digits or the reverse, a month written as a number or a word, "6pm" as 18:00, "the
 * 1800s" as the 19th century, "24/7" said in words, and a number said twice.
 */
export function numeralDrift(source, translated) {
  let from = String(source).replace(/\b3(rd)?[- ]party\b/gi, 'third party');
  let to = String(translated);
  if (/\b24\s?\/\s?7\b/.test(from)) {
    from = from.replace(/\b24\s?\/\s?7\b/g, ' ');
    to = to.replace(/\b(24|7)\s?\/\s?(24|7|365)\b/g, ' ').replace(/(?<!\d)(24|365|7)(?!\d)/g, ' ');
  }
  const months = [...from.matchAll(MONTHS)].map((m) => String(MONTH_ORDER.indexOf(m[1]) + 1));
  // "November 30" may come back as "30.11.", which is two numbers and not a decimal. Only
  // when the second one is a month the source names: "arrives in 7.2." is a version.
  to = to.replace(/(?<![\d.,])(\d{1,2})\.(\d{1,2})\.(?!\d)/g, (m, day, month) =>
    months.includes(String(Number(month))) ? `${day} ${month} ` : m
  );

  const a = numeralMultiset(from);
  const b = numeralMultiset(to);
  const lost = [];
  const extra = [...b];
  for (const n of a) if (!removeOne(extra, n)) lost.push(n);

  const spoken = (from.toLowerCase().match(/[a-z]+/g) ?? [])
    .filter((w) => Object.hasOwn(ENGLISH_WORDS, w))
    .map((w) => String(ENGLISH_WORDS[w]));
  // Japanese and Chinese count things English leaves to an article: "a workspace" → "1 つ".
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(to)) {
    for (const _ of from.matchAll(/\b(a|an)\b/gi)) spoken.push('1');
  }

  for (const m of from.matchAll(/\b(\d{1,2})(?::\d\d)?\s?p\.?m\b/gi)) spoken.push(String(Number(m[1]) + 12));
  // Centuries and decades are renamed freely ("the 1800s", "20th century").
  const eras = [...from.matchAll(/\b(\d\d)00s\b/g)].flatMap((m) => [`${m[1]}00`, String(Number(m[1]) + 1)]);
  for (const m of from.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)[- ]century\b/gi)) eras.push(m[1]);
  const clock = [...from.matchAll(/\b(\d{1,2})\s?p\.?m\b/gi)].map((m) => m[1]);

  // A number the source has, said again ("24 heures sur 24"), changes nothing; a number
  // that went missing or a new one does.
  const unexplained = extra.filter(
    (n) => !a.includes(n) && !removeOne(months, n) && !removeOne(spoken, n) && !eras.includes(n)
  );
  // An ISO date's month may be written as a word in the translation.
  const isoMonths = [...from.matchAll(/\b\d{4}-(\d{2})-\d{2}\b/g)].map((m) => String(Number(m[1])));
  const worded = MONTH_WORD.test(to);
  const missing = lost.filter(
    (n) =>
      !eras.includes(n) &&
      !removeOne(clock, n) &&
      !(worded && removeOne(isoMonths, n)) &&
      !TRANSLATED_WORDS.some(([value, re]) => String(value) === n && re.test(to)) &&
      !ARABIC_WORDS.some(([value, re]) => String(value) === n && re.test(withoutVowelMarks(to)))
  );

  return unexplained.length || missing.length ? [numeralMultiset(source), numeralMultiset(translated)] : null;
}

/** A recognisable cause worth fixing in bulk, or undefined. */
export const numberProblem = (translated) =>
  /\d\u3002\d/.test(translated) ? 'decimal point written as an ideographic full stop' : undefined;
