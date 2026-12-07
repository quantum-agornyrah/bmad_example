'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer } = require('../server.js');

const INVALID_MESSAGE = "that doesn't look like a valid URL";
const TAKEN_MESSAGE = 'that short name is already taken — please try another';
const CUSTOM_NAME_MESSAGE = 'use 2-30 lowercase letters, numbers, or dashes for that name';
const NO_SUCH_LINK_MESSAGE = 'no such link'; // ticket 3: list/delete errors
// Test-only temp file; the real store at link-shortener/data/ is never touched.
const TEMP_FILE = path.join(os.tmpdir(), `link-shortener-route-test-${process.pid}.json`);

/** Boot the server against a fresh in-memory store on an ephemeral 127.0.0.1 port. */
async function startApp(store) {
  const server = createServer({ store, file: TEMP_FILE });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

function stopApp(server) {
  return new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections(); // don't wait out keep-alive sockets from fetch
  });
}

/** Register the shared teardown: close the server, remove the temp file. */
function teardown(t, server) {
  t.after(async () => {
    await stopApp(server);
    fs.rmSync(TEMP_FILE, { force: true });
  });
}

/** POST /api/shorten; pass `custom` to ask for one exact short name (ticket 2). */
async function shorten(base, url, custom) {
  const payload = { url };
  if (custom !== undefined) payload.custom = custom;
  const res = await fetch(`${base}/api/shorten`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, body };
}

// ---------------------------------------------------------------------------
// I/O matrix row 1: shorten a valid URL
// ---------------------------------------------------------------------------

test('POST a valid URL returns 200 with exactly 3 options, all 3 persisted', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/a/very/long/path';
  const { status, body } = await shorten(base, longUrl);

  assert.equal(status, 200);
  assert.ok(Array.isArray(body.options));
  assert.equal(body.options.length, 3);
  assert.equal(new Set(body.options.map((o) => o.short)).size, 3);

  // every option is a real persisted link with the documented store shape
  assert.equal(Object.keys(store).length, 3);
  for (const option of body.options) {
    const entry = store[option.short];
    assert.ok(entry, `${option.short} missing from the store`);
    assert.equal(entry.longUrl, longUrl);
    assert.ok(!Number.isNaN(Date.parse(entry.created)), 'created is ISO-8601');
    assert.ok(['code', 'slug'].includes(entry.kind));
  }
});

// ---------------------------------------------------------------------------
// I/O matrix row 2: invalid URL
// ---------------------------------------------------------------------------

test('POST "not a link" returns 400 with the exact message and leaves the store unchanged', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const { status, body } = await shorten(base, 'not a link');

  assert.equal(status, 400);
  assert.equal(body.error, INVALID_MESSAGE);
  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
});

// ---------------------------------------------------------------------------
// I/O matrix row 3: empty input
// ---------------------------------------------------------------------------

test('POST empty input returns 400 with the same message and leaves the store unchanged', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const { status, body } = await shorten(base, '');

  assert.equal(status, 400);
  assert.equal(body.error, INVALID_MESSAGE);
  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
});

// ---------------------------------------------------------------------------
// I/O matrix row 4: redirect an existing short
// ---------------------------------------------------------------------------

test('GET an existing short returns 302 with Location exactly the original URL', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/a/b?keep=me#frag';
  const { status, body } = await shorten(base, longUrl);
  assert.equal(status, 200);

  for (const option of body.options) {
    const res = await fetch(`${base}/${encodeURIComponent(option.short)}`, { redirect: 'manual' });
    assert.equal(res.status, 302, `expected 302 for ${option.short}`);
    assert.equal(res.headers.get('location'), longUrl);
    await res.body.cancel();
  }
});

// ---------------------------------------------------------------------------
// I/O matrix row 5: unknown short
// ---------------------------------------------------------------------------

test('GET an unknown short returns 404 with a "no such link" page', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const res = await fetch(`${base}/zzzzz`, { redirect: 'manual' });

  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /no such link/);
});

// ---------------------------------------------------------------------------
// I/O matrix row 6: duplicate long URL
// ---------------------------------------------------------------------------

test('shortening the same long URL again creates a fresh batch of 3 new options', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://docs.example.com/guides/getting-started';
  const first = await shorten(base, longUrl);
  const second = await shorten(base, longUrl);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.options.length, 3);

  const firstShorts = new Set(first.body.options.map((o) => o.short));
  for (const option of second.body.options) {
    assert.ok(!firstShorts.has(option.short), `${option.short} reuses a short from the first batch`);
  }
  // both batches persisted: 6 distinct links total
  assert.equal(Object.keys(store).length, 6);
});

// ---------------------------------------------------------------------------
// Ticket 2 ("make it yours"): the optional `custom` field — I/O matrix rows
// ---------------------------------------------------------------------------

test('POST with a free custom name creates exactly that link, persisted', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/some/path';
  const { status, body } = await shorten(base, longUrl, 'myproject');

  assert.equal(status, 200);
  assert.equal(body.longUrl, longUrl);
  assert.deepEqual(body.custom, { short: 'myproject', kind: 'custom' });

  // persisted in the store with the documented shape (kind gains 'custom')…
  assert.equal(Object.keys(store).length, 1);
  const entry = store.myproject;
  assert.ok(entry, 'myproject missing from the store');
  assert.equal(entry.longUrl, longUrl);
  assert.equal(entry.kind, 'custom');
  assert.ok(!Number.isNaN(Date.parse(entry.created)), 'created is ISO-8601');
  // …and on disk before the 200 went out
  const onDisk = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  assert.deepEqual(onDisk.myproject.longUrl, longUrl);
  assert.equal(onDisk.myproject.kind, 'custom');
});

test('GET a custom short returns 302 with Location exactly the original URL', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/some/path?keep=me#frag';
  const { status } = await shorten(base, longUrl, 'myproject');
  assert.equal(status, 200);

  const res = await fetch(`${base}/myproject`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), longUrl);
  await res.body.cancel();
});

test('a taken custom name is rejected 409 — store and disk byte-identical', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const firstUrl = 'https://example.com/first';
  const { status } = await shorten(base, firstUrl, 'myproject');
  assert.equal(status, 200);
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  // same name, different URL: must be refused, never overwrite
  const { status: retryStatus, body: retryBody } =
    await shorten(base, 'https://example.com/second', 'myproject');
  assert.equal(retryStatus, 409);
  assert.equal(retryBody.error, TAKEN_MESSAGE);

  // nothing touched: the in-memory store AND the disk file are unchanged
  assert.deepEqual(store, storeSnapshot);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');

  // the existing /myproject still redirects to ITS own original
  const res = await fetch(`${base}/myproject`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), firstUrl);
  await res.body.cancel();
});

test('a malformed custom name is rejected 400 and nothing is created', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  // '' and '   ' must enter custom mode and fail too — never fall through
  // to the 3-option path and silently create links nobody asked for
  for (const bad of ['my project!', 'a', '-lead', 'a-', 'api', '', '   ']) {
    const { status, body } = await shorten(base, 'https://example.com/x', bad);
    assert.equal(status, 400, `expected 400 for ${JSON.stringify(bad)}`);
    assert.equal(body.error, CUSTOM_NAME_MESSAGE);
  }
  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
});

test('custom names are case-folded: "MyProject" on a taken name gets 409', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const { status } = await shorten(base, 'https://example.com/first', 'myproject');
  assert.equal(status, 200);
  const storeSnapshot = JSON.parse(JSON.stringify(store));

  const { status: retryStatus, body: retryBody } =
    await shorten(base, 'https://example.com/second', 'MyProject');
  assert.equal(retryStatus, 409);
  assert.equal(retryBody.error, TAKEN_MESSAGE);
  assert.deepEqual(store, storeSnapshot, 'case-folded clash must not touch the store');
});

test('Object.prototype names are not "taken": /constructor links, /toString 404s', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  // 'constructor' is free — the taken check must use Object.hasOwn, not a
  // plain store[name] lookup that also sees inherited properties
  const longUrl = 'https://example.com/own-name';
  const { status, body } = await shorten(base, longUrl, 'constructor');
  assert.equal(status, 200);
  assert.deepEqual(body.custom, { short: 'constructor', kind: 'custom' });

  // and a redirect lookup on a name we never saved must answer with the
  // 404 page — not "find" Object.prototype.toString and crash into a 500
  const res = await fetch(`${base}/toString`, { redirect: 'manual' });
  assert.equal(res.status, 404);
  assert.match(await res.text(), /no such link/);
});

// ---------------------------------------------------------------------------
// Ticket 3 ("manage your links"): GET /api/links + DELETE /api/links/<short>
// ---------------------------------------------------------------------------

/** GET /api/links — the "Your links" list. */
async function listLinks(base) {
  const res = await fetch(`${base}/api/links`);
  return { status: res.status, body: await res.json() };
}

/** DELETE /api/links/<short> — retire one link (tombstone stub). */
async function deleteLink(base, short) {
  const res = await fetch(
    `${base}/api/links/${encodeURIComponent(short)}`,
    { method: 'DELETE' },
  );
  return { status: res.status, body: await res.json() };
}

/** real pause so `created` timestamps differ — they only carry ms precision */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('GET /api/links on an empty store answers 200 with an empty list', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const { status, body } = await listLinks(base);

  assert.equal(status, 200);
  assert.deepEqual(body, { links: [] });
});

test('GET /api/links lists every live link with the documented shape, newest first', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const firstUrl = 'https://example.com/first';
  await shorten(base, firstUrl, 'first-link');
  await sleep(5); // keep the created timestamps strictly apart
  await shorten(base, 'https://example.com/second', 'second-link');
  await sleep(5);
  const batch = await shorten(base, 'https://example.com/batch'); // 3 newer links

  const { status, body } = await listLinks(base);
  assert.equal(status, 200);
  assert.equal(body.links.length, 5);

  // newest first: the fresh 3-option batch leads, then second, then first.
  // (The three batch links share one timestamp — their tie order is not part
  // of the spec, so only their SET is pinned here.)
  assert.deepEqual(
    body.links.slice(0, 3).map((l) => l.short).sort(),
    batch.body.options.map((o) => o.short).sort(),
  );
  assert.equal(body.links[3].short, 'second-link');
  assert.equal(body.links[4].short, 'first-link');
  for (let i = 1; i < body.links.length; i++) {
    assert.ok(
      body.links[i - 1].created >= body.links[i].created,
      'created must be non-increasing (newest first)',
    );
  }

  // every row carries exactly the documented fields…
  for (const link of body.links) {
    assert.deepEqual(Object.keys(link).sort(), ['created', 'kind', 'longUrl', 'short']);
    assert.ok(!Number.isNaN(Date.parse(link.created)), 'created is ISO-8601');
  }
  // …with the values the store holds
  assert.deepEqual(body.links[4], {
    short: 'first-link',
    longUrl: firstUrl,
    created: store['first-link'].created,
    kind: 'custom',
  });
});

test('DELETE a live link answers 200, writes a tombstone stub, and drops it from the list', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/keeper', 'keeper');
  const doomedUrl = 'https://example.com/doomed';
  await shorten(base, doomedUrl, 'doomed');

  const { status, body } = await deleteLink(base, 'doomed');
  assert.equal(status, 200);
  assert.deepEqual(body, { deleted: 'doomed' });

  // tombstone stub in the store AND on disk: the entry is kept in place,
  // marked deleted (longUrl etc. still there — it is a stub, not an erasure)
  assert.equal(store.doomed.deleted, true);
  const onDisk = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  assert.equal(onDisk.doomed.deleted, true);
  assert.equal(onDisk.doomed.longUrl, doomedUrl);

  // gone from the list; every OTHER link stays listed untouched
  const list = await listLinks(base);
  assert.deepEqual(list.body.links.map((l) => l.short), ['keeper']);
});

test('DELETE an unknown or inherited name 404s with "no such link" and changes nothing', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  // 'constructor' is an INHERITED property — the story 2 lesson again: the
  // hasOwn guard must read it as unknown, not as a deletable link
  for (const name of ['never-existed', 'constructor']) {
    const { status, body } = await deleteLink(base, name);
    assert.equal(status, 404, `expected 404 for ${name}`);
    assert.deepEqual(body, { error: NO_SUCH_LINK_MESSAGE });
  }
  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
});

test('deleting the same short twice 404s the second time — store and disk byte-identical', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/x', 'once');
  assert.equal((await deleteLink(base, 'once')).status, 200);
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  // already-deleted answers exactly like unknown — and touches NOTHING
  const { status, body } = await deleteLink(base, 'once');
  assert.equal(status, 404);
  assert.deepEqual(body, { error: NO_SUCH_LINK_MESSAGE });
  assert.deepEqual(store, storeSnapshot);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');
});

test('GET a deleted short answers 410 "this link is no longer active", never the original', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const keepUrl = 'https://example.com/keep-me';
  await shorten(base, keepUrl, 'keeper');
  const goneUrl = 'https://example.com/must-stay-hidden';
  await shorten(base, goneUrl, 'retired');
  assert.equal((await deleteLink(base, 'retired')).status, 200);

  const res = await fetch(`${base}/retired`, { redirect: 'manual' });
  assert.equal(res.status, 410);
  assert.equal(res.headers.get('location'), null, 'a deleted link must never redirect');
  const html = await res.text();
  assert.match(html, /this link is no longer active/); // exact PRD wording
  assert.ok(!html.includes(goneUrl), 'the original URL must never appear');

  // other links survive untouched: same 302 with the exact Location
  const other = await fetch(`${base}/keeper`, { redirect: 'manual' });
  assert.equal(other.status, 302);
  assert.equal(other.headers.get('location'), keepUrl);
  await other.body.cancel();

  // a never-existed name keeps the unchanged story 1 answer: 404 "no such link"
  const missing = await fetch(`${base}/never-existed`, { redirect: 'manual' });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /no such link/);
});

test('a deleted name is free again: a custom request replaces the tombstone with a fresh link', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/old', 're-used');
  assert.equal((await deleteLink(base, 're-used')).status, 200);

  // same rules as any free name: 200, not 409 — and the stub is replaced
  const newUrl = 'https://example.com/new';
  const { status, body } = await shorten(base, newUrl, 're-used');
  assert.equal(status, 200);
  assert.equal(body.longUrl, newUrl);
  assert.deepEqual(body.custom, { short: 're-used', kind: 'custom' });
  assert.equal(store['re-used'].deleted, undefined, 'tombstone must be gone');

  // the fresh link redirects to its NEW original and is listed again
  const res = await fetch(`${base}/re-used`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), newUrl);
  await res.body.cancel();
  const list = await listLinks(base);
  assert.deepEqual(list.body.links.map((l) => l.short), ['re-used']);
  assert.equal(list.body.links[0].longUrl, newUrl);
});
