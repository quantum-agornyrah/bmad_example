'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { validateUrl, validateCustomName, generateOptions, deriveWords } = require('../server.js');

const EXAMPLE = 'https://docs.example.com/guides/getting-started';

const kindsOf = (options) => {
  const counts = { slug: 0, code: 0 };
  for (const o of options) counts[o.kind]++;
  return counts;
};

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

test('validateUrl accepts http and https URLs', () => {
  assert.ok(validateUrl('https://example.com/a/very/long/path'));
  assert.ok(validateUrl('http://example.com'));
  // surrounding whitespace is tolerated
  assert.ok(validateUrl('  https://example.com/x  '));
});

test('validateUrl rejects invalid URLs', () => {
  for (const bad of [
    'not a link',
    '',
    '   ',
    'ftp://example.com/file',
    'javascript:alert(1)',
    'mailto:someone@example.com',
    'http://',
    'https://',
    'example.com', // no protocol
  ]) {
    assert.equal(validateUrl(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('validateUrl rejects non-string input', () => {
  assert.equal(validateUrl(null), null);
  assert.equal(validateUrl(42), null);
  assert.equal(validateUrl({ url: 'https://example.com' }), null);
});

// ---------------------------------------------------------------------------
// Custom name validation (ticket 2: "make it yours")
// ---------------------------------------------------------------------------

test('validateCustomName accepts and normalizes valid names', () => {
  assert.equal(validateCustomName('myproject'), 'myproject');
  assert.equal(validateCustomName('my-project-2'), 'my-project-2');
  // trimmed + lowercased up front, so 'MyProject' and 'myproject' are the same name
  assert.equal(validateCustomName('MyProject '), 'myproject');
});

test('validateCustomName rejects malformed and reserved names', () => {
  for (const bad of [
    '',
    'a', // too short (2-30 chars)
    'x'.repeat(31), // one past the 30-char maximum
    'my project', // spaces
    'my_project!', // underscore and bang are not allowed
    '   ', // whitespace only — trimming leaves nothing
    '-lead', // must START with a letter or digit
    'a-', // must also END with one — a dangling dash is not a name
    'my-project-', // …same rule at 12 characters
    'api', // reserved — /api/… belongs to the server
    null,
    42,
  ]) {
    assert.equal(validateCustomName(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('generateOptions returns null for invalid input', () => {
  assert.equal(generateOptions('not a link'), null);
  assert.equal(generateOptions(''), null);
});

// ---------------------------------------------------------------------------
// Option mix
// ---------------------------------------------------------------------------

test('generateOptions always returns exactly 3 unique options', () => {
  for (const rng of [() => 0, () => 0.1, () => 0.37, () => 0.5, () => 0.7, () => 0.99]) {
    const options = generateOptions('https://example.com/a/very/long/path', new Set(), rng);
    assert.equal(options.length, 3);
    const shorts = new Set(options.map((o) => o.short));
    assert.equal(shorts.size, 3, 'shorts must be unique');
  }
});

test('mix is 2 slugs + 1 code or 2 codes + 1 slug', () => {
  for (let p = 0; p <= 95; p += 5) {
    const rng = () => p / 100;
    const options = generateOptions('https://example.com/a/very/long/path', new Set(), rng);
    const kinds = kindsOf(options);
    const allowed =
      (kinds.slug === 2 && kinds.code === 1) ||
      (kinds.code === 2 && kinds.slug === 1);
    assert.ok(allowed, `mix at rng=${p / 100} was ${JSON.stringify(kinds)}`);
  }
});

test('which mix is picked depends on the coin flip', () => {
  const twoSlugs = kindsOf(generateOptions('https://example.com/a/very/long/path', new Set(), () => 0.1));
  const twoCodes = kindsOf(generateOptions('https://example.com/a/very/long/path', new Set(), () => 0.7));
  assert.deepEqual(twoSlugs, { slug: 2, code: 1 });
  assert.deepEqual(twoCodes, { slug: 1, code: 2 });
});

test('options never reuse a short name from the existing store', () => {
  const existing = new Set(['a-very-long', 'very-long-path', '22222', '32222']);
  const options = generateOptions('https://example.com/a/very/long/path', existing, () => 0);
  for (const o of options) {
    assert.ok(!existing.has(o.short), `${o.short} collides with the store`);
  }
});

// ---------------------------------------------------------------------------
// Slug derivation
// ---------------------------------------------------------------------------

test('slugs are derived from the long URL (plan example)', () => {
  const options = generateOptions(EXAMPLE, new Set(), () => 0);
  const byKind = Object.fromEntries(options.map((o) => [o.kind, o.short]));
  // rng () => 0 picks [slug, slug, code] with deterministic draws.
  const slugs = options.filter((o) => o.kind === 'slug').map((o) => o.short);
  assert.deepEqual(slugs.slice().sort(), ['getting-started', 'guides-getting-started']);
  assert.equal(byKind.code, '22222');
  for (const slug of slugs) {
    assert.match(slug, /getting|started|guides/, 'slug should contain words from the URL');
  }
});

test('deriveWords takes path segments first, hostname labels only to fill', () => {
  assert.deepEqual(
    deriveWords(new URL('https://docs.example.com/guides/getting-started')),
    ['guides', 'getting', 'started']
  );
  // 1 path word → hostname labels (minus TLD) fill up
  assert.deepEqual(
    deriveWords(new URL('https://docs.example.com/guides')),
    ['guides', 'docs', 'example']
  );
  // stoplist and TLD dropped from hostname
  assert.deepEqual(deriveWords(new URL('https://www.example.com/')), ['example']);
  // numeric labels dropped (IP hostname, no path)
  assert.deepEqual(deriveWords(new URL('http://192.168.1.1/')), []);
});

test('second slug is the next shifted window; falls back when empty', () => {
  // 1 usable word: B would be empty → B = A + '-' + 3 random chars
  const one = generateOptions('http://1.2.3.4/alpha', new Set(), () => 0.3);
  assert.deepEqual(
    one.map((o) => o.short).sort(),
    ['alpha', 'alpha-bbb', 'bbbbb']
  );
  assert.deepEqual(kindsOf(one), { slug: 2, code: 1 });
});

test('slugs are at most 30 chars', () => {
  const longPath = 'https://example.com/' + 'x'.repeat(40);
  const options = generateOptions(longPath, new Set(), () => 0);
  for (const o of options) {
    assert.ok(o.short.length <= 30, `${o.short} is longer than 30 chars`);
  }
});

test('no usable words: all 3 options degrade to codes and stay valid', () => {
  const options = generateOptions('http://192.168.1.1/', new Set(), () => 0);
  assert.deepEqual(kindsOf(options), { slug: 0, code: 3 });
  assert.equal(new Set(options.map((o) => o.short)).size, 3);
});

test('slug colliding with the store gets suffixed, never reused', () => {
  const existing = new Set(['getting-started']);
  const options = generateOptions(EXAMPLE, existing, () => 0);
  assert.ok(!options.some((o) => o.short === 'getting-started'));
  const shorts = new Set(options.map((o) => o.short));
  assert.equal(shorts.size, 3);
  assert.ok(![...shorts].some((s) => existing.has(s)));
});

// ---------------------------------------------------------------------------
// Uniqueness
// ---------------------------------------------------------------------------

test('repeated shortening never collides with previously persisted links', () => {
  const existing = new Set();
  const seen = new Set();
  for (let i = 0; i < 100; i++) {
    const options = generateOptions('https://example.com/a/very/long/path', existing, Math.random);
    for (const o of options) {
      assert.ok(!seen.has(o.short), `duplicate short name ${o.short}`);
      assert.ok(!existing.has(o.short));
      seen.add(o.short);
      existing.add(o.short);
    }
  }
  assert.equal(seen.size, 300);
});

test('duplicate long URLs are allowed: a fresh batch of 3 options', () => {
  const first = generateOptions(EXAMPLE, new Set(), () => 0);
  const second = generateOptions(EXAMPLE, new Set(first.map((o) => o.short)), () => 0.7);
  assert.equal(second.length, 3);
  const firstShorts = new Set(first.map((o) => o.short));
  for (const o of second) {
    assert.ok(!firstShorts.has(o.short), 'second batch must not reuse first batch names');
  }
});

test('every generated proposal is committable: the reserved "api" is never offered', () => {
  // The Copy click commits a proposal through POST /api/links, which runs
  // validateCustomName — a proposal it rejects (retro finding 2026-12-08:
  // https://api.com/ could yield the proposal "api") is an offer that can
  // NEVER be saved. So generation must dodge the reservation itself.
  const rngs = [() => 0, () => 0.1, () => 0.25, () => 0.49, () => 0.5, () => 0.7];
  for (const url of ['https://api.com/', 'https://api.com/v2/docs', 'https://example.com/a/very/long/path']) {
    for (const rng of rngs) {
      const options = generateOptions(url, new Set(), rng);
      assert.equal(options.length, 3);
      for (const o of options) {
        assert.notEqual(o.short, 'api');
        // stronger, general rule: every proposal survives the SAME validator
        // the Copy click will send it through
        assert.ok(validateCustomName(o.short), `proposal "${o.short}" must be savable`);
      }
    }
  }
  // and under real randomness the property must never break either
  for (let i = 0; i < 300; i++) {
    for (const o of generateOptions('https://api.com/', new Set())) {
      assert.ok(validateCustomName(o.short), `proposal "${o.short}" must be savable`);
    }
  }
});
