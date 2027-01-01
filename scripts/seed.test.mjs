/**
 * Splitting units, reusing stored translations, and the numeric gate's comparison.
 *
 *   node --test scripts/seed.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { splitUnit, joinUnit, numeralDrift, flatSegments } from './units.mjs';
import { makeLookup, seedUnit, checkMap } from './tm-lookup.mjs';

test('splitting a unit and joining it again gives it back', () => {
  const source = 'With <0>Acme</0>, you get <1/> more.';
  const parts = splitUnit(source);
  assert.equal(joinUnit(parts, (s) => s).text, source);
  assert.equal(joinUnit(parts, (s) => s.toUpperCase()).text, 'WITH <0>ACME</0>, YOU GET <1/> MORE.');
});

const find = makeLookup({
  'Read more': 'Lire la suite',
  'Terms of\n use': 'Conditions',
  'Free\u00a0plan': 'Offre gratuite',
  'Fish &amp; chips': 'Poisson-frites',
  "What's new": 'Nouveautés',
  With: 'Avec',
  ', you get more.': ', vous avez plus.',
  Acme: 'Acmé',
});

test('the strictest rule that matches is the one recorded', () => {
  for (const [text, rule] of [
    ['Read more', 'exact'],
    ['Terms of use', 'whitespace'],
    ['Free plan', 'nbsp'],
    ['Fish & chips', 'entities'],
    ['What\u2019s new', 'quotes'],
  ]) {
    assert.equal(find(text)?.rule, rule, text);
  }
  assert.equal(find('read more'), null, 'case is meaningful and is not normalised');
});

test('a block with one text node is a direct match', () => {
  assert.deepEqual(seedUnit('<0>Read more</0> <1/>', find), {
    text: '<0>Lire la suite</0> <1/>',
    rule: 'exact',
    joined: false,
  });
});

test('a block with inline tags is joined from its pieces and marked', () => {
  assert.deepEqual(seedUnit('With <0>Acme</0>, you get more.', find), {
    text: 'Avec <0>Acmé</0>, vous avez plus.',
    rule: 'exact',
    joined: true,
  });
});

test('one missing piece leaves the whole block for the translator', () => {
  assert.deepEqual(seedUnit('With <0>Globex</0>, you get more.', find), { missing: ['Globex'] });
  assert.equal(seedUnit('With <0>Globex</0>', find, (s) => s === 'Globex').text, 'Avec <0>Globex</0>');
});

test('a saved API error is not mistaken for a dictionary', () => {
  assert.throws(() => checkMap({ result: null, errors: [], success: false }, 'x.json'), /does not hold a string/);
  assert.throws(() => checkMap(['a'], 'x.json'), /not a/);
});

test('dates in another order are the same numbers; a changed price is not', () => {
  assert.equal(numeralDrift('Reviewed September 27, 2026', 'Revu le 27 septembre 2026'), null);
  assert.equal(numeralDrift('Published Nov 9, 2024', '2024\u5e7411\u67089\u65e5'), null);
  assert.equal(numeralDrift('10,000 words', '10 000 mots'), null);
  assert.equal(numeralDrift('from 1,234.50 a month', 'ab 1.234,50 im Monat'), null);
  assert.ok(numeralDrift('$49 a month', '39 $ par mois'));
  assert.ok(numeralDrift('3 steps', 'Trois étapes'));
});

test('attributes nested in a block count as segments', () => {
  assert.equal(flatSegments([{ hash: 'a', inner: [{ hash: 'b' }] }, { hash: 'c' }]).length, 3);
});
