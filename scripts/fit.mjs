/**
 * Fit translated titles and descriptions into search-snippet widths. Pure.
 *
 * Translations run longer than the source, so a title kept under 60 characters in English
 * can come back at 80 and be cut mid-word by the search engine. Width is display width:
 * a full-width CJK character counts as two. This is the same algorithm the ConveyThis edge
 * proxy applies when it serves translated pages.
 */

export const TITLE_MAX_WIDTH = 60;
export const DESCRIPTION_MAX_WIDTH = 155;

const WIDE_CHAR =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;

const charWidth = (ch) => (WIDE_CHAR.test(ch) ? 2 : 1);

export function displayWidth(text) {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return w;
}

/** Longest prefix (whole code points) whose width fits `max`. */
function prefixWithin(text, max) {
  let w = 0;
  let out = '';
  for (const ch of text) {
    w += charWidth(ch);
    if (w > max) break;
    out += ch;
  }
  return out;
}

const TITLE_SEPARATORS = [' | ', ' \u2013 ', ' \u2014 ', ' - ', ' \u00b7 '];

/**
 * Titles: first drop a trailing " | Brand" style segment, then cut at the last word
 * boundary and mark the cut with an ellipsis. Titles that fit are returned unchanged.
 */
export function fitTitle(text, max = TITLE_MAX_WIDTH) {
  if (displayWidth(text) <= max) return text;
  for (const sep of TITLE_SEPARATORS) {
    const at = text.lastIndexOf(sep);
    if (at <= 0) continue;
    const head = text.slice(0, at).trimEnd();
    if (displayWidth(head) <= max && displayWidth(head) >= max / 3) return head;
  }
  return cutAtWord(text, max);
}

/**
 * Descriptions: keep whole sentences when at least half the budget survives, otherwise
 * cut at the last word boundary.
 */
export function fitDescription(text, max = DESCRIPTION_MAX_WIDTH) {
  if (displayWidth(text) <= max) return text;
  const head = prefixWithin(text, max);
  const sentenceEnd = Math.max(
    head.lastIndexOf('. '),
    head.lastIndexOf('! '),
    head.lastIndexOf('? '),
    head.lastIndexOf('\u3002'),
    head.lastIndexOf('\uff01'),
    head.lastIndexOf('\uff1f')
  );
  if (sentenceEnd > 0) {
    const kept = head.slice(0, sentenceEnd + 1).trimEnd();
    if (displayWidth(kept) >= max / 2) return kept;
  }
  return cutAtWord(text, max);
}

function cutAtWord(text, max) {
  const head = prefixWithin(text, max - 1);
  const space = head.lastIndexOf(' ');
  // Scripts without spaces (Japanese, Chinese, Thai) cut at the budget.
  const kept = space > 0 && displayWidth(head.slice(0, space)) >= max / 2 ? head.slice(0, space) : head;
  // Never leave a bracket open: "Guide (HTML, headers..." reads worse than "Guide".
  const open = kept.lastIndexOf('(');
  if (open > 0 && kept.indexOf(')', open) === -1 && displayWidth(kept.slice(0, open)) >= max / 3) {
    return kept.slice(0, open).replace(/[\s,;:|\u2013\u2014\-\u00b7]+$/u, '');
  }
  return `${kept.replace(/[\s,;:|\u2013\u2014\-\u00b7(]+$/u, '')}\u2026`;
}

/** Apply the limit a segment asks for: "title" or "description". */
export function fitSnippet(text, kind, limits) {
  if (kind === 'title') return fitTitle(text, limits.title);
  if (kind === 'description') return fitDescription(text, limits.description);
  return text;
}
