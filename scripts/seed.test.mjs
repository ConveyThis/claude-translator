/**
 * Splitting units, reusing stored translations, and the numeric gate's comparison.
 *
 *   node --test scripts/seed.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { splitUnit, joinUnit, numeralDrift, numeralMultiset, flatSegments } from './units.mjs';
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
  assert.ok(numeralDrift('3 steps', '5 étapes'));
  assert.ok(numeralDrift('12 plans', 'Des forfaits'));
});

test('ordinary translation style is not a changed number', () => {
  for (const [source, translated] of [
    ['10,000 words', '1万語'],
    ['600,000 words', '60万語'],
    ['2 million words', '200万語'],
    ['Top-ups of 10K words', 'Пакеты по 10 000 слов'],
    ['5,000 words', '5 тыс. слов'],
    ['One dashboard', '1 つのダッシュボード'],
    ['a workspace', '1 つのワークスペース'],
    ['3 steps', 'Trois étapes'],
    ['4 tips', 'vier Tipps'],
    ['24/7 support', '24時間365日サポート'],
    ['24/7 support', 'Поддержка 24 часа в сутки, 7 дней в неделю'],
    ['Effective 2026-07-29', 'Gültig ab 29.07.2026'],
    ['９ plans', '9 つのプラン'],
    ['$2.94 billion', '2,94 Milliarden Dollar'],
    ['over 1 billion users', 'более 1 миллиарда пользователей'],
    ['20 million words', '20 миллионов слов'],
    ['10k+', '10к+'],
    ['1 language', 'eine Sprache'],
    ['3rd party plugins', 'Plugins von Drittanbietern'],
    ['retrieved 2026-10-14', 'получено 14 октября 2026 г.'],
    ['Updated November 30', 'Aktualisiert am 30.11.'],
    ['a dashboard and a team', '1 つのダッシュボードと 1 つのチーム'],
    ['a loss of $105 million', '1億500万ドルの損失'],
    ['128,400 of 200,000 words', '20万語中12万8400語'],
    ['The $1.21 Trillion market', '1兆2100億ドル規模の市場'],
    ['1 million orders', 'un million de commandes'],
    ['from 10am to 6pm', 'с 10:00 до 18:00'],
    ['10:00–18:00 New York time', '10h00–18h00, heure de New York'],
    ['since the 1800s', 'seit dem 19. Jahrhundert'],
    ['a 24-hour fix', 'un correctif 24 heures sur 24'],
  ]) {
    assert.equal(numeralDrift(source, translated), null, `${source} / ${translated}`);
  }
  assert.ok(numeralDrift('10,000 words', '1,000 mots'));
  assert.ok(numeralDrift('2 billion', '2 Billionen'), 'German Billion is a thousand times more');
  assert.ok(numeralDrift('growth of 8.2%', '8。2% の成長'), 'a broken decimal point is a defect');
  assert.ok(numeralDrift('$2.94 billion', '2,94 Billionen Dollar'));
  assert.ok(numeralDrift('$49 a month, $10 to start', '$49 par mois, $49 pour commencer'));
});

test('a version at the end of a sentence is not a date, and "B2B" is not two billion', () => {
  const source = 'WordPress 7.2 is planned for December 2026. Multilingual arrives in 7.2.';
  assert.equal(numeralDrift(source, 'WordPress 7.2 is planned for December 2026. Multilingual arrives in 7.2.'), null);
  assert.equal(numeralDrift(source, 'WordPress 7.2 запланирован на декабрь 2026 года. Он выйдет в 7.2.'), null);
  assert.equal(numeralDrift('Updated November 30', 'Aktualisiert am 30.11.'), null);
  assert.equal(numeralDrift('B2B', 'Б2Б'), null);
  assert.equal(numeralDrift('B2B and B2C sales', 'Ventas B2B y B2C'), null);
  assert.deepEqual(numeralMultiset('B2B, H2O, 2B users'), ['2', '2', '2000000000']);
  assert.ok(numeralDrift('2B users', '2 utilisateurs'));
});

test('a stored translation may be nothing but a non-breaking space', () => {
  const lookup = makeLookup({ The: '\u00a0', panel: 'Панель' });
  assert.equal(seedUnit('The <0>panel</0>', lookup).text, '\u00a0 <0>Панель</0>');
  assert.equal(makeLookup({ The: '' })('The'), null);
});

test('attributes nested in a block count as segments', () => {
  assert.equal(flatSegments([{ hash: 'a', inner: [{ hash: 'b' }] }, { hash: 'c' }]).length, 3);
});

test('numbers on two sides of a line break are two numbers', () => {
  assert.equal(numeralDrift('a month<0/>$1,100 once a year<1/>You save $220', '\u6708\u306b<0/>\u5e74\u306b\u4e00\u5ea6$1,100<1/>220\u30c9\u30eb\u7bc0\u7d04'), null);
  assert.deepEqual(numeralMultiset('$1,100<1/>220'), ['1100', '220']);
  assert.notEqual(numeralDrift('$1,100<1/>You save $220', '$1,100<1/>200'), null);
});

test('Arabic number words and multipliers are read; a changed figure is still found', () => {
  assert.equal(numeralDrift('Yearly, 2 months free', 'سنويا، شهرين مجانا'), null);
  assert.equal(numeralDrift('Step 2: choose', 'الخطوة الثانية: اختر'), null);
  assert.equal(numeralDrift('10,000 words, 1 language', '10000 كلمة، لغة واحدة'), null);
  assert.equal(numeralDrift('20,000 a month', '20 ألفًا شهريًا'), null);
  assert.equal(numeralDrift('up to 20 million words', 'حتى 20 مليون كلمة'), null);
  assert.equal(numeralDrift('10 languages and 15,000 views', '10 لغات و15 ألف مشاهدة'), null);
  assert.notEqual(numeralDrift('20,000,000 words', '200000 كلمة'), null);
  assert.deepEqual(numeralMultiset('3 الفرنسية'), ['3'], 'a word that merely starts like "thousand"');
  assert.notEqual(numeralDrift('20,000 a month', '20 شهريًا'), null);
  assert.notEqual(numeralDrift('4,500+ customers', '4،500+ عميلًا'), null, 'the Arabic comma is not a thousands separator');
  assert.notEqual(numeralDrift('5 websites', 'موقعان'), null);
});
