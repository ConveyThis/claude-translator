/**
 * The ConveyThis provider against a local stand-in server. No network, no real key.
 *
 *   node --test scripts/providers/conveythis.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { plan, translateUnits, endpoint, countWords, requestCount } from './conveythis.mjs';

/** `answer(body, n)` returns { status?, headers?, body? } for the n-th request. */
async function mockApi(answer) {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const reply = answer(body, requests.length);
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers });
      res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {}));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    requests,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

const ok = (pairs) => ({
  body: { status: 'success', message: 'OK', data: pairs.map(([s, t]) => ({ source_text: s, translate_text: t })) },
});
const echo = (body) => ok(body.segments.map((s) => [s, `fr:${s}`]));

const unit = (text, sample = 'pricing', extra = {}) => ({ text, sample, kind: 'block', ...extra });

async function run(units, answer, settings = {}, extra = {}) {
  const api = await mockApi(answer);
  const results = {};
  const failures = [];
  let error;
  let stats;
  try {
    stats = await translateUnits({
      units,
      row: { pathCode: 'fr', hreflang: 'fr' },
      key: 'test-key-value',
      baseUrl: api.url,
      siteUrl: 'https://example.com',
      settings: { retryBaseMs: 1, missingDelayMs: 1, ...settings },
      onResult: (hash, out) => (results[hash] = out),
      onFail: (f) => failures.push(f),
      ...extra,
    });
  } catch (err) {
    error = err;
  } finally {
    await api.close();
  }
  return { requests: api.requests, results, failures, error, stats };
}

test('a block is sent as its text nodes and put back together around the placeholders', async () => {
  const { requests, results } = await run([['a', unit('With <0>Acme Cloud</0>, you get <1/> more.')]], echo);
  assert.deepEqual(requests[0].body.segments, ['With', 'Acme Cloud', ', you get', 'more.']);
  assert.equal(results.a, 'fr:With <0>fr:Acme Cloud</0>fr:, you get <1/> fr:more.');
});

test('the request is the one the edge Worker makes', async () => {
  const { requests } = await run([['a', unit('Hello')], ['b', unit('Home', 'index')]], echo);
  const home = requests.find((r) => r.body.referrer === 'https://example.com/');
  const pricing = requests.find((r) => r.body.referrer === 'https://example.com/pricing');
  assert.ok(home && pricing, 'each string is sent under the page it was first seen on');
  assert.equal(pricing.method, 'POST');
  assert.equal(pricing.url, '/website/translate/');
  assert.equal(pricing.headers['content-type'], 'application/json');
  assert.equal(pricing.headers['x-api-key'], 'test-key-value');
  assert.equal(pricing.headers['x-ct-edge'], '1');
  assert.deepEqual(pricing.body, {
    referrer: 'https://example.com/pricing',
    source_language: 'en',
    target_language: 'fr',
    segments: ['Hello'],
    segment_types: [],
  });
});

test('a string shared by several blocks is sent once and fills them all', async () => {
  const { requests, results } = await run(
    [['a', unit('Read <0>more</0>')], ['b', unit('more', 'about')], ['c', unit('<0>Read</0> 24/7')]],
    echo
  );
  assert.deepEqual(requests.flatMap((r) => r.body.segments).sort(), ['Read', 'more']);
  assert.equal(results.a, 'fr:Read <0>fr:more</0>');
  assert.equal(results.b, 'fr:more');
  assert.equal(results.c, '<0>fr:Read</0> 24/7', 'text without letters is kept, not sent');
});

test('kept names are not sent, and a unit made only of them is returned unchanged', async () => {
  const { requests, results } = await run([['a', unit('<0>Acme</0> <1/>')]], echo, {}, { keep: (s) => s === 'Acme' });
  assert.equal(requests.length, 0);
  assert.equal(results.a, '<0>Acme</0> <1/>');
});

test('pieces with a stored translation are used and not sent', async () => {
  const known = new Map([['With', 'Avec'], ['more.', 'plus.']]);
  let info;
  const { requests, results } = await run([['a', unit('With <0>Acme</0> more.')]], echo, {}, {
    known,
    onResult: (hash, out, meta) => {
      info = { out, ...meta };
    },
  });
  assert.deepEqual(requests[0].body.segments, ['Acme']);
  assert.deepEqual(info, { out: 'Avec <0>fr:Acme</0> plus.', stored: 2 });
  assert.deepEqual(results, {});
});

test('segment types tell the project what kind of string it got', async () => {
  const { requests } = await run(
    [
      ['a', unit('A photo', 'pricing', { kind: 'attr:alt' })],
      ['b', unit('Plans and prices', 'pricing', { kind: 'attr:content', el: 'meta:description' })],
      ['c', unit('A photo', 'pricing')],
    ],
    echo
  );
  assert.deepEqual(requests[0].body.segment_types, [
    { text: 'A photo', types: ['attr_alt', 'text'] },
    { text: 'Plans and prices', types: ['meta'] },
  ]);
});

test('large pages are split into batches', async () => {
  const units = Array.from({ length: 7 }, (_, i) => [`h${i}`, unit(`Sentence number ${'x'.repeat(i + 1)}`)]);
  const { requests, results } = await run(units, echo, { batchSegments: 3 });
  assert.deepEqual(requests.map((r) => r.body.segments.length), [3, 3, 1]);
  assert.equal(Object.keys(results).length, 7);
});

test('429 and 5xx are retried with the same payload', async () => {
  const { requests, results, error } = await run([['a', unit('Hello')]], (body, n) => {
    if (n === 1) return { status: 429, headers: { 'retry-after': '0' } };
    if (n === 2) return { status: 503 };
    if (n === 3) return { body: '<b>Fatal error</b>' };
    return echo(body);
  });
  assert.equal(error, undefined);
  assert.equal(requests.length, 4);
  assert.equal(results.a, 'fr:Hello');
});

test('a request that never succeeds leaves the unit untranslated and says why', async () => {
  const { failures, results, error } = await run([['a', unit('Hello')]], () => ({ status: 500 }), {
    maxRetries: 1,
    missingRetries: 0,
  });
  assert.equal(error, undefined);
  assert.deepEqual(results, {});
  assert.match(failures[0].problem, /after 1 retries \(HTTP 500\)/);
});

test('an account-level refusal stops the run at once, without showing the key', async () => {
  const { requests, error } = await run([['a', unit('Hello')], ['b', unit('Bye', 'about')]], () => ({
    body: { status: 'error', message: 'Target language is not allowed. test-key-value', data: [] },
  }), { concurrency: 1 });
  assert.equal(requests.length, 1);
  assert.equal(error.fatal, true);
  assert.match(error.message, /Target language is not allowed/);
  assert.ok(!error.message.includes('test-key-value'));
});

test('a refusal about one page skips that page and carries on', async () => {
  const { results, failures, error } = await run(
    [['a', unit('Secret', 'private')], ['b', unit('Hello', 'pricing')]],
    (body) =>
      body.referrer.endsWith('/private')
        ? { body: { status: 'error', message: 'ConveyThis error: Page is not whitelisted.', data: [] } }
        : echo(body),
    { missingRetries: 0 }
  );
  assert.equal(error, undefined);
  assert.equal(results.b, 'fr:Hello');
  assert.match(failures[0].problem, /not whitelisted/);
});

test('a page at its word limit is answered through its own file address', async () => {
  // The real behaviour: stored strings are served, new ones are dropped, the answer says success.
  const full = (body) =>
    body.referrer === 'https://example.com/'
      ? ok(body.segments.filter((s) => s === 'Stored already').map((s) => [s, 'Déjà']))
      : echo(body);
  const { requests, results, failures, stats } = await run(
    [['a', unit('Stored already', 'index')], ['b', unit('Brand new', 'index')]],
    full
  );
  assert.deepEqual(
    requests.map((r) => [new URL(r.body.referrer).pathname, r.body.segments]),
    [['/', ['Stored already', 'Brand new']], ['/', ['Brand new']], ['/index.html', ['Brand new']]]
  );
  assert.equal(results.b, 'fr:Brand new');
  assert.equal(stats.overflow, 1);
  assert.deepEqual(failures, []);
});

test('a second overflow address is tried, and a string nobody answers names them all', async () => {
  const { requests, failures } = await run([['a', unit('Never', 'pricing')]], () => ok([]), { maxEmptyInARow: 99 });
  assert.deepEqual(
    requests.map((r) => new URL(r.body.referrer).pathname),
    ['/pricing', '/pricing', '/pricing/index.html', '/pricing/index-2.html']
  );
  assert.deepEqual(failures[0].pages, ['/pricing', '/pricing/index.html', '/pricing/index-2.html']);
  assert.equal(failures[0].problem, 'not returned by the API');
});

test('overflow addresses can be switched off', async () => {
  const { requests } = await run([['a', unit('Never')]], () => ok([]), { overflowPages: false, missingRetries: 0 });
  assert.equal(requests.length, 1);
});

test('a partial answer is asked again, and a block is never shipped half translated', async () => {
  const { requests, results, failures } = await run(
    [['a', unit('One <0>two</0>')], ['b', unit('Three')]],
    (body) => ok(body.segments.filter((s) => s !== 'two').map((s) => [s, `fr:${s}`])),
    { missingRetries: 2, overflowPages: [] }
  );
  assert.equal(results.b, 'fr:Three');
  assert.equal(results.a, undefined);
  assert.deepEqual(requests.slice(1).map((r) => r.body.segments), [['two'], ['two']]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].problem, 'not returned by the API');
});

test('answers are matched even when the server changed spacing or entities', async () => {
  const { results } = await run([['a', unit('Fish &amp; chips\n  today')]], () => ok([['Fish & chips today', 'Poisson']]));
  assert.equal(results.a, 'Poisson');
});

test('a translation that invents a placeholder is rejected', async () => {
  const { results, failures } = await run([['a', unit('Hello')]], (body) => ok([[body.segments[0], '<0>Salut']]), {
    missingRetries: 0,
  });
  assert.deepEqual(results, {});
  assert.equal(failures[0].problem, 'invented a placeholder');
});

test('answers that keep coming back empty stop the run', async () => {
  const units = Array.from({ length: 5 }, (_, i) => [`h${i}`, unit('Word ' + 'a'.repeat(i + 1), `p${i}`)]);
  const { requests, error } = await run(units, () => ok([]), { maxEmptyInARow: 3, concurrency: 1 });
  assert.equal(requests.length, 3);
  assert.match(error.message, /word limit/);
});

test('asking again for unanswered strings does not count as the API going silent', async () => {
  const units = Array.from({ length: 5 }, (_, i) => [`h${i}`, unit('Word ' + 'a'.repeat(i + 1), `p${i}`)]);
  units.push(['ok', unit('Fine', 'q')]);
  const { results, failures, error } = await run(
    units,
    (body) => ok(body.segments.filter((s) => s === 'Fine').map((s) => [s, 'Bien'])),
    { maxEmptyInARow: 8, missingRetries: 2, concurrency: 1 }
  );
  assert.equal(error, undefined);
  assert.equal(results.ok, 'Bien');
  assert.equal(failures.length, 5);
});

test('the key never travels over plain http to another machine', () => {
  assert.equal(endpoint(null), 'https://api.conveythis.com/website/translate/');
  assert.equal(endpoint('http://127.0.0.1:9/'), 'http://127.0.0.1:9/website/translate/');
  assert.throws(() => endpoint('http://api.conveythis.com'), /Refusing/);
});

test('the dry-run plan counts each distinct string once', () => {
  const planned = plan([['a', unit('Hello big world')], ['b', unit('Hello big world', 'about')]], {
    siteUrl: 'https://example.com',
  });
  assert.equal(planned.segments, 1);
  assert.equal(planned.words, 3);
  assert.equal(planned.pages.size, 1);
  assert.equal(requestCount(planned), 1);
  assert.equal(countWords('  one,  two '), 2);
});
