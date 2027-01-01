/**
 * Locale identity rules, and one end-to-end run of the real commands over a small
 * minified site: extract, seed, translate (against a local stand-in), build, verify.
 *
 *   node --test scripts/site.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { identityFor } from './locale-identity.mjs';
import { parseAttrs, setAttr, rewriteTags, ogLocaleFor } from './html.mjs';

const SCRIPTS = dirname(fileURLToPath(import.meta.url));

const site = {
  base: 'https://example.com',
  locales: [
    { hreflang: 'fr', pathCode: 'fr', nativeLabel: 'Français' },
    { hreflang: 'ar', pathCode: 'ar', nativeLabel: 'العربية' },
  ],
  rtl: new Set(['ar']),
  trailingSlash: 'never',
  linkParams: [{ host: 'app.example.com', param: 'locale' }],
  jsonldUrls: 'all',
  excluded: new Set(['404']),
  pages: new Set(['', 'pricing', 'blog/post']),
};
const apply = (html, lang = 'fr', slug = 'pricing', options = {}) => {
  const report = { misses: new Set() };
  return { html: identityFor({ ...site, ...options })(html, lang, slug, report), misses: report.misses };
};
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

test('tags are read and written with or without quotes', () => {
  assert.deepEqual(parseAttrs('<link rel=canonical href=https://e.com/a data-x=\'1 2\' hidden>'), {
    rel: 'canonical', href: 'https://e.com/a', 'data-x': '1 2', hidden: '',
  });
  assert.equal(setAttr('<html lang=en>', 'lang', 'fr'), '<html lang="fr">');
  assert.equal(setAttr('<a>', 'aria-current', 'true'), '<a aria-current="true">');
  const untouched = '<!-- <a href=x> --><script>if (a<b) "<a href=y>"</script>';
  const out = rewriteTags(untouched, { onTag: (name, tag) => (name === 'a' ? 'CHANGED' : tag) });
  assert.equal(out, untouched, 'markup inside comments and scripts is not a tag');
});

test('internal links get the language, files and media do not', () => {
  const links = [
    '/', '/pricing/', '/pricing?x=1&amp;y=2', 'https://example.com/pricing#a', '/sitemap',
    '/logo.png', '/notes.md', '/blog/index.xml', '/feed/', '/images/a', '/404',
    '/fr/pricing/', '//cdn.example.net/x', 'https://other.com/pricing', '#top', 'mailto:a@example.com', 'page',
  ];
  const { html } = apply(links.map((h) => `<a href="${h}">x</a>`).join(''));
  assert.deepEqual(hrefs(html), [
    '/fr', '/fr/pricing', '/fr/pricing?x=1&amp;y=2', 'https://example.com/fr/pricing#a', '/fr/sitemap',
    '/logo.png', '/notes.md', '/blog/index.xml', '/feed/', '/images/a', '/404',
    '/fr/pricing', '//cdn.example.net/x', 'https://other.com/pricing', '#top', 'mailto:a@example.com', 'page',
  ]);
  assert.equal(apply('<a href=/pricing/>x</a>', 'fr', 'pricing', { trailingSlash: 'keep' }).html, '<a href="/fr/pricing/">x</a>');
});

test('?locale=en on a listed host becomes the page language', () => {
  const { html } = apply(
    '<a href="https://app.example.com/register?a=1&amp;locale=en&amp;b=2">x</a>' +
      '<a href=https://app.example.com/login?locale=en>y</a>' +
      '<a href="https://app.example.com/?locale=de">z</a><a href="https://other.com/?locale=en">w</a>'
  );
  assert.deepEqual(hrefs(html), [
    'https://app.example.com/register?a=1&amp;locale=fr&amp;b=2',
    'https://app.example.com/login?locale=fr',
    'https://app.example.com/?locale=de',
    'https://other.com/?locale=en',
  ]);
});

test('a language switcher keeps its targets and marks the current language', () => {
  const switcher =
    '<a href="/pricing/" hreflang="en" aria-current="page">English</a>' +
    '<a href="/fr/pricing/" hreflang="fr">Français</a><a href=/ar/pricing hreflang=ar>العربية</a>';
  const { html, misses } = apply(switcher);
  assert.equal(
    html,
    '<a href="/pricing" hreflang="en">English</a>' +
      '<a href="/fr/pricing" hreflang="fr" aria-current="true">Français</a><a href=/ar/pricing hreflang=ar>العربية</a>'
  );
  assert.ok(!misses.has('switcher-has-no-link-for-this-language'));
  const without = apply('<a href="/" hreflang="en">English</a><a href="/ar/" hreflang="ar">x</a>');
  assert.ok(without.misses.has('switcher-has-no-link-for-this-language'));
});

test('head identity on a minified page', () => {
  const head =
    '<html lang=en><head><link rel=canonical href=https://example.com/pricing/>' +
    '<link rel=alternate hreflang=en href=https://example.com/pricing/>' +
    '<link rel=alternate hreflang=fr href=https://example.com/fr/pricing/>' +
    '<link rel=alternate hreflang=x-default href=https://example.com/pricing/>' +
    '<meta property=og:url content=https://example.com/pricing/><meta property=og:locale content=en_US>';
  const { html, misses } = apply(head, 'ar');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /rel=canonical href="https:\/\/example.com\/ar\/pricing"/);
  assert.match(html, /hreflang=en href="https:\/\/example.com\/pricing"/);
  assert.match(html, /hreflang=fr href="https:\/\/example.com\/fr\/pricing"/);
  assert.match(html, /hreflang=x-default href="https:\/\/example.com\/pricing"/);
  assert.match(html, /property=og:url content="https:\/\/example.com\/ar\/pricing"/);
  assert.match(html, /property=og:locale content="ar_EG"/);
  assert.equal(misses.size, 0);
  assert.equal(apply('<html lang=en>').html, '<html lang="fr">', 'no dir is added for left-to-right');
  assert.ok(!apply('<html lang=en>').misses.has('hreflang-en'), 'a page with no alternates is not missing one');
  assert.equal(ogLocaleFor({ hreflang: 'fr' }, 'en'), 'fr');
  assert.equal(ogLocaleFor({ hreflang: 'fr', ogLocale: 'fr_CA' }, 'en_US'), 'fr_CA');
});

test('JSON-LD: page URLs move, the organisation and files stay', () => {
  const graph = {
    '@graph': [
      { '@type': 'Organization', '@id': 'https://example.com/#organization', url: 'https://example.com' },
      { '@type': 'BlogPosting', '@id': 'https://example.com/blog/post#article', url: 'https://example.com/blog/post',
        inLanguage: 'en-US', publisher: { '@id': 'https://example.com/#organization' },
        image: { url: 'https://example.com/a.png' }, headline: '</script>' },
      { '@type': 'BreadcrumbList', itemListElement: [{ item: 'https://example.com/pricing/' }] },
    ],
  };
  const body = JSON.stringify(graph).replace(/</g, '\\u003c');
  const { html } = apply(`<script type=application/ld+json>${body}</script>`, 'fr', 'blog/post');
  assert.equal(html.split('</script>').length, 2, 'a translated "</script>" cannot end the block');
  const [org, post, crumbs] = JSON.parse(/>([\s\S]*)<\/script>/.exec(html)[1])['@graph'];
  assert.equal(org.url, 'https://example.com');
  assert.equal(post['@id'], 'https://example.com/fr/blog/post#article');
  assert.equal(post.url, 'https://example.com/fr/blog/post');
  assert.equal(post.inLanguage, 'fr');
  assert.equal(post.publisher['@id'], 'https://example.com/#organization');
  assert.equal(post.image.url, 'https://example.com/a.png');
  assert.equal(crumbs.itemListElement[0].item, 'https://example.com/fr/pricing');
});

// ── End to end ───────────────────────────────────────────────────────────────

const PAGE = `<!doctype html><html lang=en><head><title>Pricing</title>
<meta property=og:title content="A very long page title">
<link rel=canonical href=https://example.com/pricing>
<link rel=alternate hreflang=en href=https://example.com/pricing>
<link rel=alternate hreflang=fr href=https://example.com/fr/pricing>
<link rel=alternate hreflang=x-default href=https://example.com/pricing>
<meta name=description content="Acme&#39;s plans and prices">
<meta property=og:url content=https://example.com/pricing><meta property=og:locale content=en_US>
<script type=application/ld+json>{"@type":"WebPage","@id":"https://example.com/pricing#webpage","name":"Plans \\u0026 prices"}</script>
</head><body>
<h1>Choose a plan</h1>
<p>Read <a href=/pricing title="All the details">the details</a> today.</p>
<p translate=no>Keep this sentence exactly</p>
<h2>FAQ</h2><table><tr><td>English</td><td>GDPR</td><td>$1,250</td></tr></table>
<ul><li><a href=/pricing hreflang=en>English</a></li><li><a href=/fr/pricing hreflang=fr>Français</a></li></ul>
<div><h3id="thanks">Thank you!</h3>
<p>Soon.</p></div>
<p>Total: <strong>$1,000</strong> a year.</p>
<p>Press <span class=notranslate>Save Now</span> to finish.</p>
<input placeholder=Search>
</body></html>`;

test('extract, seed, translate, build and verify a minified site', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ct-site-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sent = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      sent.push(...body.segments);
      res.end(JSON.stringify({
        status: 'success',
        data: body.segments.map((s) => ({ source_text: s, translate_text: `FR ${s}` })),
      }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());

  mkdirSync(join(root, 'dist/pricing'), { recursive: true });
  writeFileSync(join(root, 'dist/pricing/index.html'), PAGE);
  // Not a localised page: its text must not be extracted, let alone billed.
  writeFileSync(join(root, 'dist/404.html'), '<p>Nothing here at all</p>');
  writeFileSync(join(root, 'stored.json'), JSON.stringify({
    'Choose a plan': 'Choisissez une offre',
    FAQ: 'Questions fréquentes',
    English: 'Anglais',
    'a year.': 'par an, soit $2,000.',
    'A very long page title': 'Un titre de page vraiment beaucoup trop long pour un résultat de recherche | Acme',
  }));
  writeFileSync(join(root, 'i18n.config.json'), JSON.stringify({
    baseUrl: 'https://example.com',
    locales: [{ hreflang: 'fr', pathCode: 'fr', nativeLabel: 'Français' }],
    provider: 'conveythis',
    fitSnippets: true,
    apiBaseUrl: `http://127.0.0.1:${server.address().port}`,
    credit: { console: false, upsellHints: false },
  }));

  const run = async (script, ...args) => {
    const env = { ...process.env, I18N_ROOT: root, CONVEYTHIS_API_KEY: 'test-key-value' };
    delete env.I18N_CONFIG;
    const out = await promisify(execFile)(process.execPath, [join(SCRIPTS, script), ...args], { cwd: root, env });
    assert.ok(!(out.stdout + out.stderr).includes('test-key-value'), `${script} printed the key`);
    return out.stdout;
  };

  await run('extract.mjs');
  assert.match(await run('seed-tm.mjs', '--lang', 'fr', '--from', 'stored.json'), /matched by: exact \d/);

  assert.match(await run('translate.mjs', '--lang', 'fr', '--dry'), /would send \d+ segments/);
  assert.equal(sent.length, 0, 'a dry run sends nothing');

  await run('translate.mjs', '--lang', 'fr');
  assert.ok(!sent.includes('Choose a plan'), 'seeded strings are not sent again');
  assert.ok(!sent.some((s) => /Keep this|Save Now|Nothing here/.test(s)), 'protected and excluded text stays home');
  assert.ok(sent.includes("Acme's plans and prices"), 'an attribute with an entity is extracted');

  assert.ok(!sent.includes('GDPR'), 'an acronym nobody translated is not sent');
  assert.ok(!sent.includes('a year.'), 'a stored piece of a block is not sent');

  await run('build-locales.mjs', '--lang', 'fr');
  const page = readFileSync(join(root, 'dist/fr/pricing/index.html'), 'utf8');
  assert.match(page, /<h1>Choisissez une offre<\/h1>/);
  assert.match(page, /<p>FR Read <a href="\/fr\/pricing" title="FR All the details">FR the details<\/a> FR today\.<\/p>/);
  assert.match(page, /content="FR Acme's plans and prices"/);
  assert.match(page, /placeholder="FR Search"/);
  assert.match(page, /"name":"FR Plans & prices"/);
  assert.match(page, /<p translate=no>Keep this sentence exactly<\/p>/);
  assert.match(page, /FR Press <span class=notranslate>Save Now<\/span> FR to finish\./);
  assert.ok(!existsSync(join(root, 'dist/fr/404')));

  // A stored translation beats the built-in rules; a language link is decided by context.
  assert.match(page, /<h2>Questions fréquentes<\/h2>/);
  assert.match(page, /<td>Anglais<\/td><td>GDPR<\/td>/);
  assert.match(page, /hreflang=en>English<\/a>/);
  assert.match(page, /hreflang="?fr"?[^>]*>Français<\/a>/);
  // A broken tag in the source is not swallowed into the text.
  assert.match(page, /<h3id="thanks">FR Thank you!<\/h3>/);
  // Stored numbers stay as stored, new ones follow the locale.
  assert.match(page, /par an, soit \$2,000\./);
  assert.match(page, /content="Un titre de page vraiment beaucoup trop long pour un…"|content="Un titre de page vraiment beaucoup trop long pour/);

  assert.match(await run('verify.mjs', '--lang', 'fr'), /ALL GATES PASSED/);

  // A number that differs: a warning in stored text, a failure in new text.
  const tmFile = join(root, 'i18n/tm/fr.json');
  const source = JSON.parse(readFileSync(join(root, 'i18n/source.json'), 'utf8'));
  const tm = JSON.parse(readFileSync(tmFile, 'utf8'));
  const hashOf = (text) => Object.keys(source).find((h) => source[h].text === text);
  tm[hashOf('Choose a plan')] = 'Choisissez parmi 7 offres';
  writeFileSync(tmFile, JSON.stringify(tm));
  assert.match(await run('verify.mjs', '--lang', 'fr'), /2 stored unit\(s\) with different numbers \(not failing\)/);
  const review = () => JSON.parse(readFileSync(join(root, 'i18n/number-review.json'), 'utf8')).fr;
  // The second entry is a block whose stored piece already carried the extra amount.
  assert.deepEqual(
    review().map((d) => [d.page, d.source, d.stored]),
    [['pricing', 'Choose a plan', true], ['pricing', 'Total: <0>$1,000</0> a year.', true]]
  );

  // A page may name only itself in hreflang (no language cluster); naming others and not
  // the page's own language is still a defect.
  const english = join(root, 'dist/pricing/index.html');
  const localized = join(root, 'dist/fr/pricing/index.html');
  const self = /<link rel=alternate hreflang=fr [^>]*>/;
  const [englishBefore, localizedBefore] = [readFileSync(english, 'utf8'), readFileSync(localized, 'utf8')];
  writeFileSync(english, englishBefore.replace(self, ''));
  writeFileSync(localized, localizedBefore.replace(self, ''));
  assert.match(await run('verify.mjs', '--lang', 'fr'), /ALL GATES PASSED/);
  const third = '<link rel=alternate hreflang=de href=https://example.com/de/pricing>';
  writeFileSync(english, englishBefore.replace(self, third));
  writeFileSync(localized, localizedBefore.replace(self, third));
  await assert.rejects(run('verify.mjs', '--lang', 'fr'), (err) => /hreflang-self/.test(err.stdout));
  writeFileSync(english, englishBefore);
  writeFileSync(localized, localizedBefore);

  tm[hashOf('Soon.')] = 'Dans 3 jours.';
  writeFileSync(tmFile, JSON.stringify(tm));
  await assert.rejects(run('verify.mjs', '--lang', 'fr'), (err) => /numeric-drift/.test(err.stdout));
  assert.equal(review().filter((d) => !d.stored).length, 1);

  // With localeFormat off, new text is not rewritten either.
  tm[hashOf('Soon.')] = 'Bientôt : $1,000 et 2,500 %.';
  writeFileSync(tmFile, JSON.stringify(tm));
  const configFile = join(root, 'i18n.config.json');
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  writeFileSync(configFile, JSON.stringify({ ...config, localeFormat: false }));
  await run('build-locales.mjs', '--lang', 'fr');
  assert.match(readFileSync(join(root, 'dist/fr/pricing/index.html'), 'utf8'), /Bientôt : \$1,000 et 2,500 %\./);
});
