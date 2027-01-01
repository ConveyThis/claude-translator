/**
 * Search-snippet widths. The cases are the ConveyThis edge proxy's own, so a page built
 * here and a page it serves are shortened the same way.
 *
 *   node --test scripts/fit.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { displayWidth, fitTitle, fitDescription, fitSnippet } from './fit.mjs';

test('a title that fits is left alone', () => {
  assert.equal(fitTitle('Tarifs | Acme'), 'Tarifs | Acme');
});

test('the trailing brand segment is dropped first', () => {
  const t = "Traduction de sites d'hôtels dans plus de 200 langues | Acme Cloud";
  assert.equal(fitTitle(t), "Traduction de sites d'hôtels dans plus de 200 langues");
});

test('otherwise the cut is at a word boundary, marked with an ellipsis', () => {
  const t = 'Перевод и локализация корпоративных веб-сайтов для больших команд и агентств';
  const out = fitTitle(t);
  assert.ok(displayWidth(out) <= 60);
  assert.ok(out.endsWith('…'));
  assert.ok(t.startsWith(out.slice(0, -1)));
  assert.doesNotMatch(out.slice(0, -1), /\s$/);
});

test('an unfinished bracket is dropped, not left open', () => {
  assert.equal(
    fitTitle("Comment ajouter des balises Hreflang (exemples HTML, d'en-tête et de plan de site)"),
    'Comment ajouter des balises Hreflang'
  );
});

test('full-width characters count double and scripts without spaces are cut', () => {
  const out = fitTitle('ウェブサイト翻訳プラットフォームで多言語サイトを簡単に作成して世界中の顧客に届けましょう');
  assert.ok(displayWidth(out) <= 60);
  assert.ok(out.endsWith('…'));
});

test('a description keeps whole sentences when enough survives', () => {
  const d =
    "Traduisez votre site web gratuitement jusqu'à 10 000 mots, sans carte bancaire ni engagement. " +
    'Les forfaits payants commencent à 10 $ par mois facturés annuellement, avec deux mois offerts.';
  assert.equal(
    fitDescription(d),
    "Traduisez votre site web gratuitement jusqu'à 10 000 mots, sans carte bancaire ni engagement."
  );
});

test('otherwise a description is cut at a word', () => {
  const out = fitDescription('word '.repeat(60).trim());
  assert.ok(displayWidth(out) <= 155);
  assert.ok(out.endsWith('word…'));
});

test('the limits are configurable', () => {
  const limits = { title: 10, description: 20 };
  assert.ok(displayWidth(fitSnippet('A rather long title here', 'title', limits)) <= 10);
  assert.equal(fitSnippet('A rather long title here', undefined, limits), 'A rather long title here');
});
