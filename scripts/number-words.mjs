/**
 * How languages write numbers in words. Data for the number check in units.mjs.
 *
 * Two rules keep these tables from hiding a real difference:
 *   - a word only answers for a number of the English that is missing, never for a wrong one;
 *   - words the English itself accounts for ("both", "two") are used up first.
 */

/**
 * Multipliers written after a number, by factor. "billion" and "trillion" are not here:
 * their value depends on the language (see LONG_SCALE in units.mjs).
 * WORDS may follow a hyphen or a space ("2-Milliarden-Dollar"); LETTERS stand for a word.
 */
export const SCALE_WORDS = [
  [1e9, String.raw`mil millones|milliards?|Milliarden?|millardos?|Mrd|Mds?|млрд|миллиард\p{L}{0,3}|(?:ال)?(?:مليارات|مليارا?)(?!\p{L})`],
  [1e18, String.raw`Trillionen|trillones|trillón`],
  [1e12, String.raw`Billionen|billones|billón|трлн|триллион\p{L}{0,3}|兆|(?:ال)?(?:تريليونات|تريليونا?|ترليون)(?!\p{L})`],
  [1e6, String.raw`Millionen|Million|millions?|millones|millón|Mio|млн|миллион\p{L}{0,3}|(?:ال)?(?:ملايين|مليونا?)(?!\p{L})`],
  // "ألفا-2" is "alpha-2", a name.
  [1e3, String.raw`Tausend|thousand|тысяч\p{L}{0,2}|тыс|[Tt]sd|mil|千|(?:ألف|ألفا|الف|الفا|آلاف)(?!\p{L}|[-\u2010\u2011]\d)`],
  [1e4, '万'],
  [1e8, '億'],
];
export const SCALE_LETTERS = { K: 1e3, k: 1e3, К: 1e3, к: 1e3, M: 1e6, B: 1e9, T: 1e12 };

const word = (pattern, flags = 'giu') => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, flags);
const arabic = (pattern) => `[وفبلك]?(?:ال|لل)?(?:${pattern})ا?`;
/** A Japanese numeral counts only before a counter: 一つ is "one", 一般 is "general". */
const kanji = (numeral, counters = 'つ人名回度個か箇ヶ件語日年月週番種段位倍社歩者枚項桁重要次') =>
  new RegExp(`(?<![一二三四五六七八九十百千])${numeral}(?=[${counters}])`, 'gu');

/**
 * Number words that may stand for a digit of the English: "4 tips" → "vier Tipps".
 * Arabic has a dual ("2 languages" is one word): any feminine dual is read, masculine ones
 * only from a list, because they look like ordinary plurals ("مستخدمين", users).
 */
const ARABIC_DUAL =
  String.raw`(?!روتين|بروتين|أرجنتين|لاتين|فالنتين|مارتين|نيكوتين|بستان|ثابتين|مؤقتين)\p{L}{2,}ت(?:ان|ين)|` +
  '(?:شهر|عام|يوم|أسبوع|موقع|نطاق|مشروع|قسم|نوع|طرف|حرف|رقم|ضعف|متر|مستوي|خيار|شخص|بلد|سوق|ملف|سؤال|جزأ|سطر|شكل|سبب|حساب|متجر|عامل|عنصر|مثال|اثن)(?:ان|ين)';
export const CARDINALS = new Map(
  [
    [0, [word(String.raw`zéros?|ceros?|null(?:en)?|н[уо]л\p{L}{1,3}|${arabic('صفر|أصفار')}`), /ゼロ/gu]],
    [1, [word(String.raw`une?|un[ao]|ein\p{L}{0,2}|од(?:ин|на|но|ной|ном|ного|ну)|единиц\p{L}*|${arabic('واحد|واحدة')}|(\p{L}{2,})ة أو \1تين|(\p{L}{2,}) أو \2ين`), kanji('一', 'つ度回個件語社箇かヶ種枚年人日行目'), /(?<![ァ-ヶー])ワン(?=クリック|タッチ|ストップ|ステップ|[^ァ-ヶー]|$)/gu]],
    [2, [word(String.raw`deux|dos|zwei(?!und|hundert)\p{L}*|дв(?!адц|енадц|ест|ер|иг|ор)[ауео]\p{L}*|вдвое|удво\p{L}*|doubl(?!ag|eur)\p{L}*|dobl(?!aj)\p{L}*|\p{L}*doppel\p{L}*|amb[oa]s|beid\p{L}*|об[ае]|обоих|обеих|${arabic(`اثنتان|اثنتين|ثاني|ثانية|كلا|كلتا|ثلثي|ثلثا|(?<!\\d ?)ضعف|${ARABIC_DUAL}`)}`), kanji('二'), /両/gu]],
    [3, [word(String.raw`trois|tres|drei(?!ßig|zehn|und|hundert)\p{L}*|dritt\p{L}*|тр(?:и|ех|ёх|ем|ём|еть)(?!дц|ст)\p{L}*|тро(?:е|их|йк\p{L}*)|сторонн\p{L}*|tiers|terceros|${arabic(String.raw`ثلاث|ثلاثة|ثالث|ثالثة|ثلث\p{L}*`)}`), kanji('三')]],
    [4, [word(String.raw`quatre|cuatro|vier(?!zig|zehn|und|hundert)\p{L}*|четыр(?!надц)\p{L}*|${arabic('أربع|أربعة|رابع|رابعة')}`), kanji('四')]],
    [5, [word(String.raw`cinq|cinco|fünf(?!zig|zehn|und|hundert)\p{L}*|пят(?!ьдес|идес|надц|ьсот)\p{L}*|${arabic('خمس|خمسة|خامس|خامسة')}`), kanji('五')]],
    [6, [word(String.raw`six|seis|sechs(?!und|hundert)\p{L}*|шест(?!ьдес|идес|надц|ьсот)\p{L}*|${arabic('ست|ستة|سادس|سادسة')}`), kanji('六')]],
    [7, [word(String.raw`sept|siete|sieb(?:en|t)(?!und|hundert)\p{L}*|сем[иь](?!дес|надц|сот)\p{L}*|${arabic('سبع|سبعة|سابع|سابعة')}`), kanji('七')]],
    [8, [word(String.raw`huit|ocho|acht(?!zig|zehn|und|hundert)\p{L}*|вос(?:ем|ьм)(?!ьдес|идес|надц|ьсот)\p{L}*|${arabic('ثمان|ثماني|ثمانية|ثامن|ثامنة')}`), kanji('八')]],
    [9, [word(String.raw`neuf|nueve|neun(?!zig|zehn|und|hundert)\p{L}*|девят(?!надц|ьсот)\p{L}*|${arabic('تسع|تسعة|تاسع|تاسعة')}`), kanji('九')]],
    [10, [word(String.raw`dix|dizaines?|diez|decenas?|zehn\p{L}*|десят\p{L}*|${arabic('عشر|عشرة|عاشر|عاشرة')}`), kanji('十')]],
    [11, [word(String.raw`onze|once|elf|одиннадцат\p{L}*`), kanji('十一')]],
    [12, [word(String.raw`douze|douzaines?|doce|docenas?|zwölf|Dutzend|двенадцат\p{L}*|дюжин\p{L}*`), kanji('十二')]],
    [15, [word(String.raw`quinze|quinzaines?|quince|quincena|fünfzehn|пятнадцат\p{L}*`)]],
    [20, [word(String.raw`vingt|vingtaines?|veinte|veintena|zwanzig|двадцат\p{L}*`)]],
    [30, [word(String.raw`trente|trentaines?|treinta|treintena|dreißig|тридцат\p{L}*`)]],
    [40, [word(String.raw`quarante|quarantaines?|cuarenta|cuarentena|vierzig|сорока?`)]],
    [50, [word(String.raw`cinquante|cinquantaines?|cincuenta|cincuentena|fünfzig|пятьдесят|пятидесят\p{L}*`)]],
    [60, [word(String.raw`soixante|soixantaines?|sesenta|sechzig|шестьдесят|шестидесят\p{L}*`)]],
    [70, [word(String.raw`soixante-dix|setenta|siebzig|семьдесят|семидесят\p{L}*`)]],
    [80, [word(String.raw`quatre-vingts?|ochenta|achtzig|восемьдесят|восьмидесят\p{L}*`)]],
    [90, [word(String.raw`quatre-vingt-dix|noventa|neunzig|девяносто`)]],
    [100, [word(String.raw`cent|centaines?|cien|centenar|hundert|сто|сотн\p{L}*|${arabic('مائة|مئة')}`)]],
    // One million needs no digit in many languages: "du million de sites", "مليون كلمة".
    // Only the singular: "des millions" is not one million.
    [1e3, [word(String.raw`(?<!\d[\u00a0\u202f ]?)(?:mille|mil(?! millones)|tausend|тысяч(?:а|у|ей|е)|${arabic('ألف')})`), /(?<![\d一二三四五六七八九十百]\s?)千(?=[語人件回円社])/gu]],
    [1e5, [/十万/gu]],
    [1e6, [word(String.raw`(?<!\d[\u00a0\u202f ]?)(?:million|millón|миллион(?:а|е|у|ом)?|${arabic('مليون')})`), /百万/gu]],
    [1e8, [/一億/gu]],
    [1e9, [word(String.raw`(?<!\d[\u00a0\u202f ]?)(?:milliard|mil millones|millardo|Milliarde|миллиард(?:а|е|у|ом)?|${arabic('مليار')})`), /十億/gu]],
    [1e12, [word(String.raw`(?<!\d[\u00a0\u202f ]?)(?:billion|billón|триллион(?:а|е|у|ом)?|${arabic('تريليون')})`), /一兆/gu]],
    [2e3, [word(arabic('ألفان|ألفين'))]],
    [2e6, [word(arabic('مليونان|مليونين'))]],
    [2e9, [word(arabic('ملياران|مليارين'))]],
    [2e12, [word(arabic('تريليونان|تريليونين'))]],
  ].map(([value, patterns]) => [String(value), patterns])
);

/** Arabic tens, alone ("the fifty") or after a unit ("the third and forty" is 43rd). */
const ARABIC_TENS = ['عشر', 'ثلاث', 'أربع', 'خمس', 'ست', 'سبع', 'ثمان', 'تسع'];
const ARABIC_UNITS = [
  'واحدة?|حادية?', 'اثنان|اثنين|اثنتان|اثنتين|ثانية?', 'ثلاثة?|ثالثة?', 'أربعة?|رابعة?', 'خمسة?|خامسة?',
  'ستة?|سادسة?', 'سبعة?|سابعة?', 'ثمانية?|ثمان|ثامنة?', 'تسعة?|تاسعة?',
];
const ARABIC_TENS_RE = new RegExp(
  `(?<!\\p{L})(?:(?:ال)?(?:${ARABIC_UNITS.map((u) => `(${u})`).join('|')}) و)?[وفبلك]?(?:ال|لل)?(?:${ARABIC_TENS.map((t) => `(${t})`).join('|')})(?:ون|ين|(يني?ات))(?!\\p{L})`,
  'gu'
);
/** The Arabic tens of a text: numbers, and decades as years ("الستينيات" → 1960). */
export function arabicTens(text) {
  const out = [];
  for (const m of text.matchAll(ARABIC_TENS_RE)) {
    const unit = m.slice(1, 10).findIndex(Boolean) + 1;
    const ten = (m.slice(10, 18).findIndex(Boolean) + 2) * 10;
    if (m[18]) out.push(String(1900 + ten));
    else out.push(String(ten + unit));
  }
  return out;
}

/** Ordinals, read only where the English number is a label: "Q1", "Step 2", "8th". */
export const ORDINALS = new Map(
  [
    [1, String.raw`premi(?:er|ère)|primer[oa]?|erste\p{L}?|перв\p{L}{2,3}|${arabic('أول|أولى')}`],
    [2, String.raw`deuxième|seconde?|segund[oa]|втор\p{L}{2,3}`],
    [3, String.raw`troisième|tercer[oa]?|трет\p{L}{2,4}`],
    [4, String.raw`quatrième|cuart[oa]|четв[её]рт\p{L}{2,3}`],
    [5, 'cinquième|quint[oa]'],
    [6, 'sixième|sext[oa]'],
    [7, 'septième|séptim[oa]'],
    [8, 'huitième|octav[oa]'],
    [9, 'neuvième|noven[oa]'],
    [10, 'dixième|décim[oa]'],
  ].map(([value, pattern]) => [String(value), word(pattern, 'iu')])
);
export const isLabel = (english, n) =>
  new RegExp(
    String.raw`\bQ${n}\b|\b${n}(?:st|nd|rd|th)\b|\b(?:step|phase|stage|method|week|day|month|year|part|chapter|scenario|tip|option|level|tier|rule|example|case|section|reason|round|quarter|grade|class|category|type|number|no\.)\s#?${n}\b(?![.,]?\d)`,
    'i'
  ).test(english);

// ── English ──────────────────────────────────────────────────────────────────

const UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const POWERS = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const NUMBER_WORD = `(?:${[...Object.keys(UNITS), 'hundred', ...Object.keys(POWERS)].join('|')})`;
const RUN = new RegExp(
  `\\b(?:(half) an? )?(${NUMBER_WORD}(?:[\\s-]+(?:(?<=(?:hundred|thousand|million)\\s+)and\\s+)?${NUMBER_WORD})*)( and a half)?(?:\\s+(decades?|${Object.keys(POWERS).join('|')}))?\\b`,
  'g'
);

/** Words with a fixed value: translations count them out ("twice" → "2 回"). */
const COUNTED = {
  once: [1], single: [1], first: [1], another: [1], each: [1], second: [2], twice: [2], double: [2], doubled: [2],
  doubles: [2], doubling: [2], twofold: [2], both: [2], dual: [2], third: [3], triple: [3], tripled: [3], threefold: [3],
  fourth: [4], quadruple: [4], fifth: [5], sixth: [6], seventh: [7], eighth: [8], ninth: [9], tenth: [10],
  tenfold: [10], dozen: [12],
};
/** Words a translation may turn into a number, but that answer for none themselves. */
const LOOSE = {
  half: [1, 2], quarter: [1, 4], quarters: [4], third: [1], thirds: [3], pair: [2], couple: [2], biannual: [2],
  biannually: [2], annually: [1], decade: [10], century: [100], teen: [10], teens: [10], teenager: [10],
  teenagers: [10], hundreds: [100], thousands: [1e3], millions: [1e6], billions: [1e9], trillions: [1e12],
  lakh: [1e5], crore: [1e7],
};

/** "two (2) kinds" and "Ten 10 Tips" say one number twice. */
export const oncePerNumber = (text) =>
  text.replace(/\b([a-z]+) (?:(\d{1,2})\b|\((\d{1,2})\))/gi, (m, w, plain, bracketed) =>
    UNITS[w.toLowerCase()] === Number(plain ?? bracketed) ? (plain ?? bracketed) : m
  );

/** The value of "two hundred and fifty", or several when the words are not one number. */
function readRun(run) {
  const out = [];
  let total = 0;
  let part = null;
  const close = () => {
    if (part !== null || total) out.push(total + (part ?? 0));
    total = 0;
    part = null;
  };
  for (const w of run.split(/[\s-]+/)) {
    if (w === 'and') continue;
    if (w in POWERS) {
      total += (part ?? 1) * POWERS[w];
      part = null;
    } else if (w === 'hundred') part = (part ?? 1) * 100;
    else {
      const n = UNITS[w];
      const fits = part === null || (part % 100 === 0 && part > 0) || (n > 0 && n < 10 && part >= 20 && part % 10 === 0);
      if (!fits) close();
      part = (part ?? 0) + n;
    }
  }
  close();
  return out;
}

/**
 * The numbers an English text says in words.
 *   counted  Map(value -> how often), words a translation repeats as a word or as a digit
 *   plain    Set of the values 2 to 12 among them that are written as number words
 *   loose    Set of values a translation may bring in on top of those
 */
export function englishWords(text) {
  const counted = new Map();
  const plain = new Set();
  const loose = new Set();
  const count = (n) => counted.set(String(n), (counted.get(String(n)) ?? 0) + 1);
  const clean = text
    .toLowerCase()
    // "1 billion" is digits; its word is no second number.
    .replace(new RegExp(`(\\d[$€£¥]?[\\s-]?)(?:${Object.keys(POWERS).join('|')})\\b`, 'g'), '$1')
    .replace(/second[- ]hand/g, ' ')
    .replace(/bi-annual/g, 'biannual')
    .replace(/\bhalf a decade\b/g, 'five');
  for (const [, half, run, andHalf, unit] of clean.matchAll(RUN)) {
    const values = readRun(run);
    const last = values.length - 1;
    if (half) values[last] /= 2;
    if (andHalf) values[last] += 0.5;
    if (unit?.startsWith('decade')) values[last] *= 10;
    else if (unit) values[last] *= POWERS[unit];
    values.forEach(count);
    values.filter((n) => n >= 2 && n <= 12).forEach((n) => plain.add(String(n)));
  }
  for (const [w] of clean.matchAll(/[a-z]+/g)) {
    if (Object.hasOwn(COUNTED, w)) COUNTED[w].forEach(count);
    if (Object.hasOwn(LOOSE, w)) LOOSE[w].forEach((n) => loose.add(String(n)));
  }
  // "Title VI" is the 6th title. Only numerals that cannot be an ordinary abbreviation or "I".
  for (const [, tens, units] of text.matchAll(/\b(X{0,2})(IX|IV|VI{0,3}|I{2,3})\b/g)) {
    const value = tens.length * 10 + { IX: 9, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, II: 2, III: 3 }[units];
    if (tens.length + units.length > 1) loose.add(String(value));
  }
  // A page about Chinese units names them without a number.
  if (/(?<!\d\s?)万/u.test(text)) loose.add('10000');
  if (/(?<!\d\s?)[亿億]/u.test(text)) loose.add('100000000');
  return { counted, plain, loose };
}
