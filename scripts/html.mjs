/**
 * Small HTML helpers shared by the extractor, the builder and the gates.
 *
 * Nothing here re-serialises a document. Tags are found with a scanner and rewritten one
 * at a time, so everything that is not touched stays byte for byte. Minified builds
 * (Hugo's `--minify` among them) drop attribute quotes, so every reader here accepts
 * double-quoted, single-quoted and unquoted attributes.
 *
 * No config import: these are pure functions and are tested as such.
 */

// Comments first, then elements whose content is not markup, then ordinary tags.
const SCAN =
  /<!--[\s\S]*?-->|<(script|style|textarea)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>|<([a-zA-Z][^\s/>]*)(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

// An unquoted value may contain "=" (a query string): the spec frowns, browsers accept it.
const ATTR = /([^\s"'<>\/=]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', mdash: '\u2014',
  ndash: '\u2013', hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201a',
  ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e', laquo: '\u00ab', raquo: '\u00bb',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', euro: '\u20ac', pound: '\u00a3',
  yen: '\u00a5', cent: '\u00a2', middot: '\u00b7', bull: '\u2022', times: '\u00d7',
  rarr: '\u2192', larr: '\u2190', deg: '\u00b0', sect: '\u00a7', para: '\u00b6',
};

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return Object.hasOwn(NAMED, body) ? NAMED[body] : m;
  });
}

/** Attributes of one start tag, names lowercased, values entity-decoded. */
export function parseAttrs(tag) {
  const inner = tag.replace(/^<[^\s/>]+/, '').replace(/\/?>$/, '');
  const out = {};
  for (const m of inner.matchAll(ATTR)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return out;
}

export const escapeAttr = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Where one attribute sits inside a start tag, or null. */
function findAttr(tag, name) {
  const head = /^<[^\s/>]+/.exec(tag)[0].length;
  const re = new RegExp(ATTR.source, 'g');
  re.lastIndex = head;
  let m;
  while ((m = re.exec(tag))) {
    if (m[1].toLowerCase() === name) return { start: m.index, end: m.index + m[0].length, name: m[1], match: m };
  }
  return null;
}

/** The attribute's value exactly as written (still entity-encoded), or undefined. */
export function rawAttr(tag, name) {
  const hit = findAttr(tag, name);
  if (!hit) return undefined;
  return hit.match[3] ?? hit.match[4] ?? hit.match[5] ?? '';
}

/**
 * Write an attribute whose value is ALREADY safe to place between double quotes.
 * Replaces in place, or appends before the closing bracket when the tag has none.
 */
export function setRawAttr(tag, name, raw) {
  const hit = findAttr(tag, name);
  const written = `${hit ? hit.name : name}="${raw.replace(/"/g, '&quot;')}"`;
  if (hit) return tag.slice(0, hit.start) + written + tag.slice(hit.end);
  return tag.replace(/\s*(\/?)>$/, (_m, slash) => ` ${written}${slash ? ' /' : ''}>`);
}

export const setAttr = (tag, name, value) => setRawAttr(tag, name, escapeAttr(value));

export function removeAttr(tag, name) {
  const hit = findAttr(tag, name);
  if (!hit) return tag;
  return tag.slice(0, hit.start).replace(/\s+$/, '') + tag.slice(hit.end);
}

/**
 * Walk every start tag outside comments and raw-text content.
 *
 *   onTag(name, tag)            return the replacement start tag
 *   onScript(openTag, body)     return the replacement body of a <script>
 */
export function rewriteTags(html, { onTag, onScript } = {}) {
  return html.replace(SCAN, (full, rawName, rawAttrs, body, name) => {
    if (rawName) {
      const openEnd = rawName.length + 1 + rawAttrs.length + 1;
      let open = full.slice(0, openEnd);
      const rest = full.slice(openEnd + body.length);
      let inner = body;
      if (onScript && rawName.toLowerCase() === 'script') inner = onScript(open, body);
      if (onTag) open = onTag(rawName.toLowerCase(), open);
      return open + inner + rest;
    }
    if (name && onTag) return onTag(name.toLowerCase(), full);
    return full;
  });
}

/** Attribute objects of every `<name>` start tag. */
export function tagsNamed(html, wanted) {
  const found = [];
  rewriteTags(html, {
    onTag: (name, tag) => {
      if (name === wanted) found.push(parseAttrs(tag));
      return tag;
    },
  });
  return found;
}

/** Bodies of every JSON-LD block. */
export function jsonLdBlocks(html) {
  const found = [];
  rewriteTags(html, {
    onScript: (open, body) => {
      if (isJsonLd(open)) found.push(body);
      return body;
    },
  });
  return found;
}

export const isJsonLd = (openTag) => (parseAttrs(openTag).type ?? '').toLowerCase() === 'application/ld+json';

/** JSON that is safe inside <script>: a "</script>" in a string must not end the block. */
export const scriptSafeJson = (s) => s.replace(/<\//g, '<\\/');

/**
 * `translate="no"` (the HTML standard) or one of the configured classes. Takes a parse5
 * element. Applies to the whole subtree and to the element's own attributes.
 */
export function isNoTranslate(node, classes) {
  if (!node?.attrs) return false;
  for (const a of node.attrs) {
    if (a.name === 'translate' && a.value.trim().toLowerCase() === 'no') return true;
    if (a.name === 'class' && classes?.size && a.value.split(/\s+/).some((c) => classes.has(c))) return true;
  }
  return false;
}

/**
 * A link or option that names a language: `<a hreflang="fr">Français</a>`. A language is
 * always written in its own language, so the element is left as written. Decided by this
 * context, never by the word: "English" in a table of languages is ordinary text.
 */
export function isLanguageLink(node) {
  if (!node?.attrs) return false;
  const has = (name) => node.attrs.some((a) => a.name === name);
  if (has('data-i18n-lang') || has('data-i18n-current-lang')) return true;
  return ['a', 'area', 'option', 'button'].includes(node.tagName) && (has('hreflang') || has('lang'));
}

/** Everything the extractor leaves alone, and gate 6 must therefore not expect. */
export const isLeftAsWritten = (node, classes) => isNoTranslate(node, classes) || isLanguageLink(node);

/**
 * og:locale for a locale row. `ogLocale` on the row wins. Otherwise, when the source page
 * writes the Open Graph form (en_US), answer in the same form (fr_FR); when it writes a
 * bare code, keep the bare hreflang, which is what earlier releases did.
 */
export function ogLocaleFor(row, sourceValue) {
  if (row.ogLocale) return row.ogLocale;
  if (!/^[a-z]{2,3}_[A-Z]{2}$/.test(sourceValue ?? '')) return row.hreflang;
  try {
    const full = new Intl.Locale(row.hreflang).maximize();
    return full.region ? `${full.language}_${full.region}` : row.hreflang;
  } catch {
    return row.hreflang;
  }
}
