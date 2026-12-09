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

/**
 * POST /api/links — commit ONE proposed link (what the Copy click does).
 * `payload` is sent verbatim, so malformed-save tests can omit fields.
 */
async function saveLink(base, payload) {
  const res = await fetch(`${base}/api/links`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

// ---------------------------------------------------------------------------
// I/O matrix row 1: shorten a valid URL — 3 PROPOSALS, nothing stored
// (user decision 2026-12-07: links are created on commitment, not here)
// ---------------------------------------------------------------------------

test('POST a valid URL returns 200 with exactly 3 unique options and stores nothing', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/a/very/long/path';
  const { status, body } = await shorten(base, longUrl);

  assert.equal(status, 200);
  assert.equal(body.longUrl, longUrl);
  assert.ok(Array.isArray(body.options));
  assert.equal(body.options.length, 3);
  assert.equal(new Set(body.options.map((o) => o.short)).size, 3);
  for (const option of body.options) {
    assert.ok(['code', 'slug'].includes(option.kind), `${option.short} has an odd kind`);
  }

  // the options are only PROPOSALS: store and disk stay completely untouched
  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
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
// I/O matrix row 4: redirect a SAVED short (proposals redirect only once a
// Copy click has committed them — see POST /api/links below)
// ---------------------------------------------------------------------------

test('GET an existing short returns 302 with Location exactly the original URL', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/a/b?keep=me#frag';
  const { status, body } = await shorten(base, longUrl);
  assert.equal(status, 200);

  // commit ONE option (the Copy click); only saved links redirect
  const savedOption = body.options[0];
  const save = await saveLink(base, {
    short: savedOption.short,
    longUrl,
    kind: savedOption.kind,
  });
  assert.equal(save.status, 200);

  const res = await fetch(`${base}/${encodeURIComponent(savedOption.short)}`, { redirect: 'manual' });
  assert.equal(res.status, 302, `expected 302 for ${savedOption.short}`);
  assert.equal(res.headers.get('location'), longUrl);
  await res.body.cancel();

  // the two UNPICKED proposals were never stored: their anchors honestly 404
  for (const option of body.options.slice(1)) {
    const unpicked = await fetch(`${base}/${encodeURIComponent(option.short)}`, { redirect: 'manual' });
    assert.equal(unpicked.status, 404, `${option.short} was never committed`);
    assert.match(await unpicked.text(), /no such link/);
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
// I/O matrix row 6: duplicate long URL — every call answers fresh PROPOSALS,
// nothing is ever stored
// ---------------------------------------------------------------------------

test('shortening the same long URL again answers a fresh batch of 3 options and still stores nothing', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://docs.example.com/guides/getting-started';
  const first = await shorten(base, longUrl);
  const second = await shorten(base, longUrl);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.options.length, 3);
  assert.equal(new Set(second.body.options.map((o) => o.short)).size, 3);

  // batches are proposals only: even of the SAME url twice, nothing is stored
  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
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
  const batch = await shorten(base, 'https://example.com/batch'); // 3 proposals
  assert.equal(batch.status, 200);
  // commit all 3 options the way the Copy click does — nothing is listed
  // before this, and the sleeps keep the saved timestamps strictly apart
  for (const option of batch.body.options) {
    const save = await saveLink(base, {
      short: option.short,
      longUrl: 'https://example.com/batch',
      kind: option.kind,
    });
    assert.equal(save.status, 200);
    await sleep(5);
  }

  const { status, body } = await listLinks(base);
  assert.equal(status, 200);
  assert.equal(body.links.length, 5);

  // newest first: the three saved batch links lead, in REVERSE commit order
  // (they now have distinct timestamps — strict order, no tie to allow for),
  // then second-link, then first-link.
  const batchShorts = batch.body.options.map((o) => o.short);
  assert.deepEqual(
    body.links.slice(0, 3).map((l) => l.short),
    batchShorts.slice().reverse(),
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

// ---------------------------------------------------------------------------
// Save-on-copy (plan save-on-copy): POST /api/links commits ONE proposal —
// the Copy click is where a link is created. One test per I/O matrix row.
// ---------------------------------------------------------------------------

test('a plain shorten leaves an existing store and disk byte-identical', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  // seed one committed link so there IS a disk file to compare against
  await shorten(base, 'https://example.com/seed', 'seed');
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  const { status, body } = await shorten(base, 'https://example.com/proposal');
  assert.equal(status, 200);
  assert.equal(body.options.length, 3);

  assert.deepEqual(store, storeSnapshot, 'the store must be untouched');
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');
});

test('POST /api/links saves one proposed option: 200, persisted, listed, 302', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/to-save';
  const { body } = await shorten(base, longUrl);
  const option = body.options[0];

  const { status, body: saved } = await saveLink(base, {
    short: option.short,
    longUrl,
    kind: option.kind,
  });
  assert.equal(status, 200);
  assert.deepEqual(saved, { saved: { short: option.short, kind: option.kind } });

  // the documented store shape, in memory AND on disk before the 200 went out
  const entry = store[option.short];
  assert.ok(entry, `${option.short} missing from the store`);
  assert.equal(entry.longUrl, longUrl);
  assert.equal(entry.kind, option.kind);
  assert.ok(!Number.isNaN(Date.parse(entry.created)), 'created is ISO-8601');
  const onDisk = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  assert.deepEqual(onDisk[option.short], entry);

  // listed in "Your links"…
  const list = await listLinks(base);
  assert.deepEqual(list.body.links.map((l) => l.short), [option.short]);

  // …and redirecting with the exact Location
  const res = await fetch(`${base}/${encodeURIComponent(option.short)}`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), longUrl);
  await res.body.cancel();
});

test('saving the same name + same URL again answers 200 and leaves disk byte-identical', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  // a custom request already committed the link; re-saving the SAME
  // name + URL (like Copy on a custom option does) must not write again
  const longUrl = 'https://example.com/committed';
  await shorten(base, longUrl, 'alpha');
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  const { status, body } = await saveLink(base, { short: 'alpha', longUrl, kind: 'custom' });
  assert.equal(status, 200);
  assert.deepEqual(body, { saved: { short: 'alpha', kind: 'custom' } });

  assert.deepEqual(store, storeSnapshot, 'idempotent save must not touch the store');
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');

  // once more, for good measure: Copy clicked twice in a row
  const again = await saveLink(base, { short: 'alpha', longUrl, kind: 'custom' });
  assert.equal(again.status, 200);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'still byte-identical');
});

test('POST /api/links for a taken name with a DIFFERENT url 409s — store and disk byte-identical', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const firstUrl = 'https://example.com/first';
  const { body } = await shorten(base, firstUrl);
  const option = body.options[0];
  const first = await saveLink(base, { short: option.short, longUrl: firstUrl, kind: option.kind });
  assert.equal(first.status, 200);
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  // name went live meanwhile (another window?) with ANOTHER url: refuse, never overwrite
  const { status, body: denied } = await saveLink(base, {
    short: option.short,
    longUrl: 'https://example.com/second',
    kind: option.kind,
  });
  assert.equal(status, 409);
  assert.equal(denied.error, TAKEN_MESSAGE);
  assert.deepEqual(store, storeSnapshot);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');

  // the live link still redirects to ITS own original
  const res = await fetch(`${base}/${encodeURIComponent(option.short)}`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), firstUrl);
  await res.body.cancel();
});

test('POST /api/links on a tombstoned name replaces the stub with a fresh link', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/old', 're-copied');
  assert.equal((await deleteLink(base, 're-copied')).status, 200);

  // a deleted name is FREE again — same rules as any free name: 200, not 409
  const newUrl = 'https://example.com/new';
  const { status, body } = await saveLink(base, { short: 're-copied', longUrl: newUrl, kind: 'custom' });
  assert.equal(status, 200);
  assert.deepEqual(body, { saved: { short: 're-copied', kind: 'custom' } });
  assert.equal(store['re-copied'].deleted, undefined, 'tombstone must be gone');
  assert.equal(store['re-copied'].longUrl, newUrl);

  // redirects to the NEW original again and is listed again
  const res = await fetch(`${base}/re-copied`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), newUrl);
  await res.body.cancel();
  const list = await listLinks(base);
  assert.deepEqual(list.body.links.map((l) => l.short), ['re-copied']);
});

test('POST /api/links rejects malformed proposals with the exact 400 — nothing stored', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const valid = 'https://example.com/x';
  const cases = [
    // malformed or reserved short → the name message
    [{ short: 'my project!', longUrl: valid, kind: 'code' }, CUSTOM_NAME_MESSAGE],
    [{ short: 'api', longUrl: valid, kind: 'code' }, CUSTOM_NAME_MESSAGE],
    [{ short: 'a', longUrl: valid, kind: 'code' }, CUSTOM_NAME_MESSAGE],
    [{ short: '-lead', longUrl: valid, kind: 'code' }, CUSTOM_NAME_MESSAGE],
    // missing short → also the name message
    [{ longUrl: valid, kind: 'code' }, CUSTOM_NAME_MESSAGE],
    // invalid longUrl → the URL message
    [{ short: 'good-name', longUrl: 'not a link', kind: 'code' }, INVALID_MESSAGE],
    [{ short: 'good-name', kind: 'code' }, INVALID_MESSAGE], // missing longUrl
    // unknown or missing kind → the name message
    [{ short: 'good-name', longUrl: valid, kind: 'magic' }, CUSTOM_NAME_MESSAGE],
    [{ short: 'good-name', longUrl: valid }, CUSTOM_NAME_MESSAGE],
  ];
  for (const [payload, message] of cases) {
    const { status, body } = await saveLink(base, payload);
    assert.equal(status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    assert.equal(body.error, message);
  }

  // malformed JSON counts as empty input — the shorten handler's rule, kept
  // identical here: the missing longUrl answers with the URL message
  const res = await fetch(`${base}/api/links`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'not json at all',
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, INVALID_MESSAGE);

  assert.deepEqual(store, {});
  assert.ok(!fs.existsSync(TEMP_FILE), 'nothing must be written to disk');
});

test('custom shorten still saves immediately, and Copy on it answers idempotent 200', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  // typing a name is already a commitment — story 2 behavior, unchanged
  const longUrl = 'https://example.com/custom-flow';
  const { status, body } = await shorten(base, longUrl, 'myproject');
  assert.equal(status, 200);
  assert.deepEqual(body.custom, { short: 'myproject', kind: 'custom' });

  // persisted immediately (store + disk), listed, and redirecting
  assert.equal(store.myproject.kind, 'custom');
  assert.equal(store.myproject.longUrl, longUrl);
  const onDisk = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  assert.equal(onDisk.myproject.longUrl, longUrl);
  const list = await listLinks(base);
  assert.deepEqual(list.body.links.map((l) => l.short), ['myproject']);
  const res = await fetch(`${base}/myproject`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), longUrl);
  await res.body.cancel();

  // Copy on the custom option posts the SAME name + URL: 200, no rewrite
  const diskBefore = fs.readFileSync(TEMP_FILE);
  const copy = await saveLink(base, { short: 'myproject', longUrl, kind: 'custom' });
  assert.equal(copy.status, 200);
  assert.deepEqual(copy.body, { saved: { short: 'myproject', kind: 'custom' } });
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');
});

// ---------------------------------------------------------------------------
// Ticket 4 ("timebox & go paper"): POST /api/links/<short>/expiry + GET
// /api/info. One test per I/O matrix row.
// ---------------------------------------------------------------------------

const EXPIRY_MESSAGE = 'that does not look like a date — use YYYY-MM-DD, e.g. 2030-01-15';

/** POST /api/links/<short>/expiry — set ('YYYY-MM-DD') or clear ('') expiry. */
async function setExpiry(base, short, expires) {
  const res = await fetch(`${base}/api/links/${encodeURIComponent(short)}/expiry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expires }),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

/** POST to a RAW path (not name-encoded) — for the expiry path guards. */
async function postRaw(base, pathname) {
  const res = await fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expires: '2030-01-15' }),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

test('POST expiry with a future date answers end-of-day ISO, persists, is listed, link still 302s', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/timed';
  await shorten(base, longUrl, 'timed');

  const { status, body } = await setExpiry(base, 'timed', '2030-01-15');
  assert.equal(status, 200);
  // THE CONTRACT: the chosen day works ALL THROUGH — stored instant is that
  // day's 23:59:59.999 in the machine's LOCAL time, in ISO form. Same TZ on
  // both sides of this assert, so the expected value is computed the same way.
  const endOfDay = new Date(2030, 0, 15, 23, 59, 59, 999).toISOString();
  assert.deepEqual(body, { expiry: 'timed', expires: endOfDay });

  // entry AND disk updated before the answer
  assert.equal(store.timed.expires, endOfDay);
  const onDisk = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  assert.equal(onDisk.timed.expires, endOfDay);

  // the list carries expires…
  const list = await listLinks(base);
  assert.equal(list.body.links[0].short, 'timed');
  assert.equal(list.body.links[0].expires, endOfDay);

  // …and a FUTURE-expiry link still redirects exactly like before
  const res = await fetch(`${base}/timed`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), longUrl);
  await res.body.cancel();
});

test('POST expiry "" clears the date: 200 null, field gone from entry and list, link lives again', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const longUrl = 'https://example.com/cyclical';
  await shorten(base, longUrl, 'cyclical');
  // expire it (past date = expired right away), then bring it back
  assert.equal((await setExpiry(base, 'cyclical', '2000-01-01')).status, 200);
  const expired = await fetch(`${base}/cyclical`, { redirect: 'manual' });
  assert.equal(expired.status, 410);
  await expired.body.cancel();

  const { status, body } = await setExpiry(base, 'cyclical', '');
  assert.equal(status, 200);
  assert.deepEqual(body, { expires: null });

  // the field is GONE — not 'expires: null' left behind — in store AND on
  // disk, and the list row is back to its exact story-3 shape
  assert.ok(!('expires' in store.cyclical), 'expires must be deleted from the entry');
  const onDisk = JSON.parse(fs.readFileSync(TEMP_FILE, 'utf8'));
  assert.ok(!('expires' in onDisk.cyclical), 'expires must be gone from disk');
  const list = await listLinks(base);
  assert.deepEqual(Object.keys(list.body.links[0]).sort(), ['created', 'kind', 'longUrl', 'short']);

  // the link redirects again — set/clear is fully reversible, and setting
  // a NEW date afterwards works too (round trip)
  const res = await fetch(`${base}/cyclical`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), longUrl);
  await res.body.cancel();
  const again = await setExpiry(base, 'cyclical', '2031-06-01');
  assert.equal(again.status, 200);
  assert.equal(store.cyclical.expires, new Date(2031, 5, 1, 23, 59, 59, 999).toISOString());
});

test('GET a short whose expiry has passed answers 410 "this link has expired", never the original', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const keepUrl = 'https://example.com/keep-me';
  await shorten(base, keepUrl, 'keeper');
  const hiddenUrl = 'https://example.com/must-stay-hidden';
  await shorten(base, hiddenUrl, 'past');
  // setting a PAST date is accepted (200 — "expires it immediately")…
  assert.equal((await setExpiry(base, 'past', '2000-01-01')).status, 200);

  const res = await fetch(`${base}/past`, { redirect: 'manual' });
  assert.equal(res.status, 410);
  assert.equal(res.headers.get('location'), null, 'an expired link must never redirect');
  const html = await res.text();
  assert.match(html, /this link has expired/); // exact epic C2 wording
  assert.ok(!html.includes(hiddenUrl), 'the original URL must never appear');

  // other links survive untouched: same 302 with the exact Location
  const other = await fetch(`${base}/keeper`, { redirect: 'manual' });
  assert.equal(other.status, 302);
  assert.equal(other.headers.get('location'), keepUrl);
  await other.body.cancel();

  // a never-existed name keeps its unchanged 404 answer
  const missing = await fetch(`${base}/never-existed`, { redirect: 'manual' });
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /no such link/);
});

test('POST expiry on a never-existed name 404s with "no such link" and changes nothing', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/seed', 'seed');
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  const { status, body } = await setExpiry(base, 'nope', '2030-01-15');
  assert.equal(status, 404);
  assert.deepEqual(body, { error: NO_SUCH_LINK_MESSAGE });
  assert.deepEqual(store, storeSnapshot);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');
});

test('POST expiry on a deleted link 404s — the tombstone stub is not a live link', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/x', 'retired');
  assert.equal((await deleteLink(base, 'retired')).status, 200);
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  const { status, body } = await setExpiry(base, 'retired', '2030-01-15');
  assert.equal(status, 404);
  assert.deepEqual(body, { error: NO_SUCH_LINK_MESSAGE });
  assert.deepEqual(store, storeSnapshot);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');
});

test('POST expiry with a malformed date 400s with the exact message — entry and disk byte-identical', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/dated', 'dated');
  // an existing expiry to protect: a refused set must not even overwrite it
  assert.equal((await setExpiry(base, 'dated', '2030-01-15')).status, 200);
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  for (const bad of ['tomorrow', '2030-1-5', '2030-02-30', '0000-00-00', 20300115, true, ['2030-01-15']]) {
    const { status, body } = await setExpiry(base, 'dated', bad);
    assert.equal(status, 400, `expected 400 for ${JSON.stringify(bad)}`);
    assert.equal(body.error, EXPIRY_MESSAGE);
  }

  // missing field, empty object, and malformed JSON all count as "no usable
  // date" — the same rule the other POST handlers follow
  for (const raw of ['{}', 'not json at all', '']) {
    const res = await fetch(`${base}/api/links/dated/expiry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw,
    });
    assert.equal(res.status, 400, `expected 400 for body ${JSON.stringify(raw)}`);
    assert.equal((await res.json()).error, EXPIRY_MESSAGE);
  }

  assert.deepEqual(store, storeSnapshot, 'the store must be untouched');
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');

  // and the link is unchanged: still redirects with its earlier expiry intact
  const res = await fetch(`${base}/dated`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  await res.body.cancel();
});

test('expiry path guards: nested paths, empty and inherited names 404 and touch nothing', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  await shorten(base, 'https://example.com/seed', 'seed');
  const storeSnapshot = JSON.parse(JSON.stringify(store));
  const diskBefore = fs.readFileSync(TEMP_FILE);

  // '/a/b/expiry' → name 'a/b' is not a single segment; '/constructor/expiry'
  // must not "find" the INHERITED property (story 2 lesson, hasOwn guard);
  // '//expiry' → empty name. All answer like unknown.
  for (const pathname of ['/api/links/a/b/expiry', '/api/links/constructor/expiry', '/api/links//expiry']) {
    const { status, body } = await postRaw(base, pathname);
    assert.equal(status, 404, `expected 404 for ${pathname}`);
    assert.deepEqual(body, { error: NO_SUCH_LINK_MESSAGE });
  }
  assert.deepEqual(store, storeSnapshot);
  assert.deepEqual(fs.readFileSync(TEMP_FILE), diskBefore, 'disk file must be byte-identical');
});

test('GET /api/info answers 200 with the LAN base URL on the live port, or null base', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const res = await fetch(`${base}/api/info`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body), ['base']);
  if (body.base === null) {
    // machine without a non-internal IPv4 (offline/odd VM) — the honest
    // null; the UI then falls back to location.origin
  } else {
    // shape: http://<dotted IPv4>:<port> — and NOT localhost: the whole
    // point is an address a phone on the same Wi-Fi can reach
    assert.match(body.base, /^http:\/\/\d{1,3}(\.\d{1,3}){3}:\d+$/);
    assert.notEqual(new URL(body.base).hostname, '127.0.0.1');
    // the REAL live port — this server listens on an ephemeral one, proving
    // the value tracks any PORT rather than a hardcoded 3000
    assert.equal(Number(new URL(body.base).port), server.address().port);
  }
});

// ---------------------------------------------------------------------------
// Retrospective remediation 2026-12-08: a URL with characters wider than
// latin-1 (a Japanese path, an emoji…) used to make the 302's location
// HEADER throw — every visit to such a link answered 500 forever.
// locationHeader now percent-encodes only when it must.
// ---------------------------------------------------------------------------

test('GET a link whose URL has non-latin1 characters redirects safely (was: 500 forever)', async (t) => {
  const store = {};
  const { server, base } = await startApp(store);
  teardown(t, server);

  const saved = await shorten(base, 'https://example.com/日本語', 'jp');
  assert.equal(saved.status, 200); // the URL itself is valid — saving works
  assert.equal(store.jp.longUrl, 'https://example.com/日本語'); // stored as pasted

  const redirect = await fetch(`${base}/jp`, { redirect: 'manual' });
  assert.equal(redirect.status, 302); // used to be 500 — the header threw
  assert.equal(redirect.headers.get('location'), 'https://example.com/%E6%97%A5%E6%9C%AC%E8%AA%9E');
  // only the HEADER is encoded; the store keeps the URL byte-for-byte as pasted
  const again = await fetch(`${base}/jp`, { redirect: 'manual' });
  assert.equal(again.status, 302); // every later visit answers too
});
