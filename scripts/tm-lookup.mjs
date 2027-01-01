/**
 * Find stored { source: translation } pairs for the units extracted from a site. Pure.
 *
 * Text is normalised for the LOOKUP only: the translation is used exactly as stored. The
 * rules are cumulative and tried strictest first, and the one that matched is recorded,
 * so a reuse figure can always be broken down into "identical" and "near enough".
 */

import { decodeEntities } from './html.mjs';
import { splitUnit, joinUnit, validate, isUntranslatable } from './units.mjs';

const space = (s) => s.replace(/[ \t\r\n\f\v]+/g, ' ').trim();
const nbsp = (s) => space(s.replace(/[\u00a0\u2007\u202f]/g, ' '));
const entities = (s) => nbsp(decodeEntities(s));
const quotes = (s) => entities(s).replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"');

export const RULES = [
  ['exact', (s) => s.trim()],
  ['whitespace', space],
  ['nbsp', nbsp],
  ['entities', entities],
  ['quotes', quotes],
];

/** A flat { string: string } object, or an error that says what is wrong with the file. */
export function checkMap(data, name) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${name} is not a {"source text": "translation"} object`);
  }
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'string') {
      throw new Error(
        `${name} is not a {"source text": "translation"} map: "${key.slice(0, 40)}" does not hold a string. ` +
          '(An API error saved to disk looks like this.)'
      );
    }
  }
  return data;
}

/** Index a map under every rule. Returns find(text) -> { translation, rule } | null. */
export function makeLookup(map) {
  const indexes = RULES.map(() => new Map());
  for (const [source, translation] of Object.entries(map)) {
    // An empty string is "no translation". A lone non-breaking space is a translation:
    // it is how an article that has no equivalent gets removed.
    if (translation === '') continue;
    let i = 0;
    for (const [, normalise] of RULES) {
      const key = normalise(source);
      // First entry wins, so the result does not depend on anything but the file.
      if (!indexes[i].has(key)) indexes[i].set(key, translation);
      i++;
    }
  }
  return (text) => {
    for (let i = 0; i < RULES.length; i++) {
      const translation = indexes[i].get(RULES[i][1](text));
      if (translation !== undefined) return { translation, rule: RULES[i][0] };
    }
    return null;
  };
}

/**
 * Fill one unit from the map. A block with inline tags is put together from the stored
 * translations of its pieces, and only when every piece has one.
 *
 * Returns { text, rule, joined } on success, or { missing: [pieces] }.
 * `rule` is the loosest rule any piece needed. `joined` marks a unit assembled from more
 * than one stored translation: word order across the pieces was never seen by a
 * translator, so these are the ones worth reading first.
 */
export function seedUnit(source, find, keep = isUntranslatable) {
  let loosest = -1;
  let pieces = 0;
  const joined = joinUnit(splitUnit(source), (core) => {
    pieces++;
    // Text with no letters is never stored; anything else may be, even a brand name.
    if (!/\p{L}/u.test(core)) return core;
    const hit = find(core);
    if (hit) {
      loosest = Math.max(loosest, RULES.findIndex(([name]) => name === hit.rule));
      return hit.translation;
    }
    return keep(core) ? core : undefined;
  });

  if (joined.text === undefined) return { missing: joined.missing };
  if (validate(source, joined.text)) return { missing: [source] };
  return { text: joined.text, rule: loosest === -1 ? 'kept' : RULES[loosest][0], joined: pieces > 1 };
}
