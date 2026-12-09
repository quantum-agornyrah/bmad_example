'use strict';

// ===========================================================================
// link-shortener engine — the whole backend in ONE file, no framework.
//
// It has three parts, top to bottom:
//   1. PURE HELPERS  — the "link brain": validation, codes, slugs, the 3
//      options. Pure = only input in, value out. No files, no network.
//      That is exactly why they are easy to test (see test/shorten.test.js).
//   2. THE STORE     — reading and writing data/links.json, the little JSON
//      file that IS our database.
//   3. THE HTTP SERVER — the public face. A browser opens a connection on a
//      port and sends a request line like `GET /a-very-long HTTP/1.1`; we
//      answer with a status + headers + body. This server answers eight
//      kinds of requests:
//        POST   /api/shorten       → answer 3 short link PROPOSALS — or save 1
//                             under your own name, if you send a `custom`
//                             field (Vue form; only custom saves on the spot)
//        
//        POST   /api/links         → save the ONE link the client proposes —
//                             clicking "Copy" on a proposal is what commits it
//        
//        GET    /api/links         → list every live link (the "Your links"
//                             section of the Vue app reads this)
//        
//        DELETE /api/links/<short> → retire one link; its visitors then get
//                             a "this link is no longer active" page
//        
//        POST   /api/links/<short>/expiry
//                             → set or clear a link's expiry date (ticket 4:
//                             a link whose date has passed shows a "this link
//                             has expired" page instead of redirecting)
//        
//        GET    /api/info     → the LAN base URL the app turns into QR
//                             codes, so a phone on the same Wi-Fi knows what
//                             address to encode
//        
//        GET  /<short>      → 302 redirect to the long URL (the whole point)
//        
//        GET  / or /assets/… → hand out the built Vue app from dist/
//
// The four Node building blocks used here:
//   http — speaks the HTTP protocol (what browsers speak)
//   fs   — the file system (reading/writing plain files)
//   path — joins file paths correctly on every OS
//   os   — machine info; we only use it to look up the home-network IP
// ===========================================================================

const http = require('http');  // Node's built-in HTTP server/client
const fs = require('fs');      // file system access (read/write files)
const path = require('path');  // join/inspect file paths cross-platform
const os = require('os');      // network interfaces (for the LAN base URL)

// ---------------------------------------------------------------------------
// 1) PURE HELPERS (exported for tests)
// ---------------------------------------------------------------------------

// The alphabet short codes are drawn from. Deliberately unambiguous: no 0/O,
// no 1/l/I, no uppercase — so a code read aloud or copied by hand can't be
// misread. 31 chars, 5 positions ≈ 28 million possible codes.
const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyz';
const CODE_LENGTH = 5;
const SLUG_MAX = 30; // readable slugs are clamped to this many characters

// Hostname labels / path words we never want inside a slug — a slug like
// "www-com-example" or ending in "html" would be noise, not a hint.
const STOPLIST = new Set(['www', 'com', 'org', 'net', 'io', 'co', 'html', 'index']);
const RESERVED_NAME = 'api'; // /api/… is the server's own namespace — never a link name

/**
 * Validate user input as a shareable URL.
 * Returns the parsed URL object, or null when the input is not a valid
 * http(s) URL. "not a link", "", ftp://, javascript:, mailto: → all null.
 */
function validateUrl(input) {
  if (typeof input !== 'string') return null; // guards against null/42/objects
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url;
  try {
    // new URL() is Node's built-in URL parser. It THROWS (raises an error)
    // on garbage input, so we wrap it in try/catch and translate a throw
    // into a clean null return.
    url = new URL(trimmed);
  } catch {
    return null;
  }
  // Only web links. This is what stops a paste of javascript:alert(1) from
  // ever becoming a shareable link.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null; // "http://" alone has no host — reject
  return url;
}

/**
 * Validate a user-typed CUSTOM short name (ticket 2: "make it yours").
 * Returns the NORMALIZED name — trimmed and lowercased, so 'MyProject' and
 * 'myproject ' are the same name — or null when the name is not allowed.
 *
 * Rules: 2-30 characters of lowercase letters, digits, or dashes; the name
 * must START and END with a letter or digit ('-lead' looks like a command
 * flag, and 'my-project-' ends on a dangling dash — neither is a name); and
 * 'api' is reserved because /api/… is the server's own namespace.
 * Example: 'MyProject ' → 'myproject'; 'my project!' → null.
 */
function validateCustomName(input) {
  if (typeof input !== 'string') return null; // guards against null/42/objects
  const name = input.trim().toLowerCase();
  // ^[a-z0-9] start letter/digit; {0,28} allows dashes INSIDE only; the final
  // [a-z0-9] ends on a letter/digit → 2-30 total, no leading/trailing dash
  if (!/^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/.test(name)) return null;
  if (name === RESERVED_NAME) return null; // reserved — /api/… belongs to the server
  return name;
}

/**
 * Build a string of n random characters from ALPHABET.
 * `rng` is a function returning 0..1 — we pass it IN instead of calling
 * Math.random() directly so tests can hand in a FAKE rng (e.g. () => 0.5)
 * and get perfectly predictable "random" output.
 */
function randChars(rng, n = CODE_LENGTH) {
  let out = '';
  for (let i = 0; i < n; i++) {
    // rng() * 31 → float 0..30.99 → floor → index into ALPHABET
    out += ALPHABET[Math.floor(rng() * ALPHABET.length)];
  }
  return out;
}

/**
 * The words a readable slug can be built from, in priority order:
 * words from the URL PATH first (they describe the page), and hostname
 * labels only fill in when the path gave us fewer than 3 words.
 *
 * Example: https://docs.example.com/guides/getting-started
 *   path words:  ['guides', 'getting', 'started']  ← already 3, hostname unused
 * Example: https://docs.example.com/guides
 *   path words:  ['guides']  → hostname fills: ['guides', 'docs', 'example']
 *   (the TLD ".com" is dropped; stoplist words and pure numbers never qualify)
 */
function deriveWords(url) {
  const words = [];
  const take = (word) => {
    const w = word.toLowerCase();
    if (!w || STOPLIST.has(w) || /^\d+$/.test(w)) return; // skip junk/numbers
    words.push(w);
  };
  // Split the path on "/" and then any non-letter/digit (so "a-b_c" → a, b, c)
  for (const segment of url.pathname.split('/')) {
    for (const word of segment.split(/[^a-zA-Z0-9]+/)) take(word);
  }
  // Fill in hostname labels (dropping the last label, the TLD) only when the
  // path had < 3 words.
  if (words.length < 3) {
    for (const label of url.hostname.split('.').slice(0, -1)) take(label);
  }
  return words;
}

/**
 * Clamp a slug to SLUG_MAX chars without ending on a dangling "-".
 * Edge case: if the cut leaves nothing (a slug that STARTS with many
 * dashes), fall back to the slug's first word.
 */
function clampSlug(slug) {
  let out = slug.slice(0, SLUG_MAX).replace(/-+$/, ''); // cut, drop trailing dashes
  if (!out) out = slug.split('-')[0].slice(0, SLUG_MAX);
  return out;
}

/**
 * Build one readable slug from the word list. Two "windows" give the two
 * slug options a family resemblance without being identical:
 *   index 0 → window A: the first 3 words   → 'guides-getting-started'
 *   index 1 → window B: words shifted by 1  → 'getting-started'
 * When B would be empty or equal to A (too few words), B becomes A plus 3
 * random chars — e.g. 'alpha' → 'alpha-bbb' — so the two slugs stay distinct.
 */
function slugFor(words, index, rng) {
  const aWin = words.slice(0, 3);
  let base;
  if (index === 0) {
    base = aWin.join('-');
  } else {
    const bWin = words.slice(1, 4);
    const b = bWin.join('-');
    if (bWin.length === 0 || b === aWin.join('-')) {
      base = aWin.join('-') + '-' + randChars(rng, 3);
    } else {
      base = b;
    }
  }
  return clampSlug(base);
}

/**
 * Step a code to the NEXT one in alphabet order, like a car odometer:
 * '222zz' → '22322'... actually: last char moves up one; when it's already
 * the last alphabet char it wraps to the first and CARRIES to the left.
 * This gives a deterministic escape route when a random code collides with
 * one we already used — no need to re-roll blindly.
 */
function incrementCode(code) {
  const chars = code.split('');
  for (let i = chars.length - 1; i >= 0; i--) { // rightmost → leftmost
    const idx = ALPHABET.indexOf(chars[i]);
    if (idx === ALPHABET.length - 1) {
      chars[i] = ALPHABET[0]; // wrap this digit, carry continues left
    } else {
      chars[i] = ALPHABET[idx + 1]; // normal step, done
      return chars.join('');
    }
  }
  return chars.join(''); // wrapped all the way (99zzz → 22222): effectively fresh
}

/**
 * Produce a 5-char code guaranteed NOT to be in `used` (the set of short
 * names already taken). Roll randomly; on collision, walk forward with the
 * odometer. The `guard` counter is a belt-and-braces stop so a bug can
 * never become an infinite loop.
 */
function generateCode(used, rng) {
  let code = randChars(rng);
  let guard = 0;
  while (used.has(code)) {
    if (guard++ >= 10000) {
      throw new Error('short code space exhausted');
    }
    code = incrementCode(code);
  }
  return code;
}

/**
 * THE HEART OF THE APP — generate the 3 options for one long URL.
 *
 * @param {string} longUrl          the (valid) long URL
 * @param {Set<string>} existing    short names already in the store
 * @param {() => number} rng        random source, injectable for tests
 * @returns {{short: string, kind: 'code'|'slug'}[]} 3 options in display order
 *
 * Rules (fixed by the product spec, pinned by the 16 tests):
 *  - exactly 3 options, all unique, none clashing with the store
 *  - the mix is a coin flip: 2 slugs + 1 code, or 2 codes + 1 slug
 *  - a slug slot whose name is taken gets a random suffix; if even that keeps
 *    colliding the slot degrades to a code — all 3 always stay valid links
 *  - display order is shuffled so codes/slugs don't sit in fixed positions
 */
function generateOptions(longUrl, existing = new Set(), rng = Math.random) {
  const url = validateUrl(longUrl);
  if (!url) return null; // invalid input: no options at all

  const used = new Set(existing); // copy — we add each pick as we go
  // 'api' is the server's own namespace (see validateCustomName): since the
  // Copy click commits every proposal through that validator, offering it
  // here would hand out a proposal that can never be saved. Marking it used
  // makes the collision logic below dodge it — a URL like https://api.com/
  // gets a suffixed slug or a code instead.
  used.add(RESERVED_NAME);
  const words = deriveWords(url);
  // The 50/50 coin flip: first rng() decides the pattern.
  const pattern = rng() < 0.5 ? ['slug', 'slug', 'code'] : ['code', 'slug', 'code'];

  const options = [];
  for (let i = 0; i < pattern.length; i++) {
    const kind = pattern[i];
    if (kind === 'slug' && words.length > 0) {
      let slug = slugFor(words, i, rng);
      // Never reuse a name already taken — retry with a random suffix.
      let attempts = 0;
      while (used.has(slug) && attempts < 5) {
        slug = clampSlug(slug.slice(0, SLUG_MAX - 4) + '-' + randChars(rng, 3));
        attempts++;
      }
      if (!used.has(slug)) {
        used.add(slug);
        options.push({ short: slug, kind: 'slug' });
        continue; // this slot is done; next slot
      }
      // Suffixing kept colliding: fall through and let this slot degrade to a
      // code. All 3 options stay valid links either way.
    }
    const code = generateCode(used, rng);
    used.add(code);
    options.push({ short: code, kind: 'code' });
  }

  return shuffle(options, rng);
}

/**
 * Fisher–Yates shuffle — the standard unbiased way to shuffle: walk from the
 * end, swap each position with a random earlier one. `rng` injectable again
 * so tests stay deterministic. Returns a copy; input untouched.
 */
function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]; // JS swap in one line
  }
  return a;
}

// ---------------------------------------------------------------------------
// 2) JSON FILE STORE — data/links.json   (this file IS our database)
// Shape: { "<short>": { longUrl, created: ISO-8601,
//                       kind: 'code' | 'slug' | 'custom',
//                       expires?: ISO-8601 } }
// An entry only lands here once it has been COMMITTED: by a custom-name
// request (typing a name is a commitment) or by POST /api/links (clicking
// "Copy" on a generated proposal). The plain 3-option shorten never writes.
// The optional `expires` (ticket 4) is the END of the chosen day, stored as
// local end-of-day in ISO form — a link stops redirecting once the clock
// passes it. No field = the link lives forever; clearing the date simply
// deletes the field again.
// A DELETED link keeps a "tombstone" stub in place of its entry (ticket 3):
// the same object plus `deleted: true`. The stub never redirects and never
// appears in the list — it exists so visitors of the old short name get an
// honest "no longer active" page, and so the redirect logic can tell
// "deleted" apart from "never existed".
// ---------------------------------------------------------------------------

// __dirname = the folder this file lives in, so the data file always sits
// next to server.js no matter where the app was started from.
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'links.json');

/**
 * Read the whole store into a plain JS object at startup.
 * First run (file doesn't exist yet) or a corrupt file → an empty store.
 * An empty app is a fine first run; a crash is not.
 */
function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Write the whole store back to disk after every change.
 * The file is tiny (a personal link list), so rewriting it wholesale is
 * simpler and safer than surgically editing JSON — and the sync writes just
 * wait until the data is on disk, which is exactly what we want: when we
 * answer 200, the links are really saved.
 * The `file` parameter defaults to the real store; tests pass a temp file.
 */
function saveStore(store, file = DATA_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true }); // ensure data/ exists
  fs.writeFileSync(file, JSON.stringify(store, null, 2) + '\n'); // pretty-printed
}

// ---------------------------------------------------------------------------
// 3) THE HTTP SERVER — plain node:http, no framework
// ---------------------------------------------------------------------------
// One origin, two consumers: the SAME server on port 3000 both serves the
// built Vue app (dist/) and answers the link API. The Electron window loads
// http://localhost:3000, so what the window shows is exactly what a second
// browser — or a phone on the home Wi-Fi — sees. No CORS anywhere.

// Exact product wording. The Vue UI carries the same strings — all are part
// of the acceptance criteria, so change them together.
const INVALID_MESSAGE = "that doesn't look like a valid URL";
const TAKEN_MESSAGE = 'that short name is already taken — please try another';
const CUSTOM_NAME_MESSAGE = 'use 2-30 lowercase letters, numbers, or dashes for that name';
// Ticket 3 ("manage your links") wording: the JSON error when a name is not
// a live link (unknown OR already deleted), and the exact PRD sentence the
// visitor of a deleted link sees. Both are acceptance-criteria text.
const NO_SUCH_LINK_MESSAGE = 'no such link';
const GONE_MESSAGE = 'this link is no longer active';
// Ticket 4 ("timebox & go paper") wording: the exact PRD sentence the
// visitor of an EXPIRED link sees (like GONE_MESSAGE it is acceptance-
// criteria text and lives only in this page) and the JSON error answer for
// a date the server cannot use. The Vue UI mirrors EXPIRY_MESSAGE — change
// them together. (The QR base URL has no constant here: handleInfo computes
// it per request from lanIp() plus the live port.)
const EXPIRED_MESSAGE = 'this link has expired';
const EXPIRY_MESSAGE = 'that does not look like a date — use YYYY-MM-DD, e.g. 2030-01-15';

// Where `vite build` puts the compiled Vue app. Only exists after a build.
const DIST_DIR = path.join(__dirname, 'dist');

// Browsers only run/render files correctly when each one is labeled with the
// right Content-Type header. File extension → label.
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/**
 * The little HTML page shown for an unknown short link: "no such link".
 * The short name comes straight from the URL, so we HTML-escape it first
 * (the `safe` replace): a visitor hitting /<script>... must not be able to
 * inject live HTML into the page. This is the classic XSS defense.
 */
function notFoundPage(short) {
  const safe = String(short).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>no such link</title>
<style>
  body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #fafafa; color: #222; }
  main { text-align: center; }
  h1 { font-size: 1.4rem; }
  p { color: #666; }
  a { color: #2563eb; }
</style>
</head>
<body>
<main>
  <h1>no such link</h1>
  <p><code>/${safe}</code> doesn't exist.</p>
  <p><a href="/">Shorten a URL</a></p>
</main>
</body>
</html>`;
}

/**
 * The HTML page shown for a DELETED short link (ticket 3). Deliberately a
 * separate page from notFoundPage: "this link is no longer active" tells the
 * visitor the link really existed and was retired here, while "no such link"
 * means this app never had that name. The short name is HTML-escaped exactly
 * as above (same XSS defense).
 */
function gonePage(short) {
  const safe = String(short).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${GONE_MESSAGE}</title>
<style>
  body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #fafafa; color: #222; }
  main { text-align: center; }
  h1 { font-size: 1.4rem; }
  p { color: #666; }
  a { color: #2563eb; }
</style>
</head>
<body>
<main>
  <h1>${GONE_MESSAGE}</h1>
  <p><code>/${safe}</code> was deleted.</p>
  <p><a href="/">Shorten a URL</a></p>
</main>
</body>
</html>`;
}

/**
 * The HTML page shown for an EXPIRED short link (ticket 4). Built exactly
 * like gonePage — the short name is HTML-escaped the same way (same XSS
 * defense), same styles — but with its own wording, because the two answers
 * tell the visitor different stories: "no longer active" means the owner
 * deleted it, "this link has expired" means its chosen date passed. Both
 * are 410: the link existed here and is gone, and the visitor must NEVER
 * reach the original page (epic constraint C2).
 */
function expiredPage(short) {
  const safe = String(short).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${EXPIRED_MESSAGE}</title>
<style>
  body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #fafafa; color: #222; }
  main { text-align: center; }
  h1 { font-size: 1.4rem; }
  p { color: #666; }
  a { color: #2563eb; }
</style>
</head>
<body>
<main>
  <h1>${EXPIRED_MESSAGE}</h1>
  <p><code>/${safe}</code> is past its expiry date.</p>
  <p><a href="/">Shorten a URL</a></p>
</main>
</body>
</html>`;
}

/**
 * Send a complete response: status code + Content-Type header + body.
 * `res` is Node's response object — think of it as the reply being written
 * back down the socket to the browser. writeHead sets status+headers,
 * end() sends the body and closes the reply.
 */
function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

/** The same, but with a JSON object as the body. */
function sendJson(res, status, obj) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj));
}

/**
 * Last resort for unexpected errors while handling a request.
 * WHY this exists: with plain node:http, NOTHING catches an exception thrown
 * inside request handling — an uncaught throw kills the entire Node process
 * (and with it, in Electron, the whole app). Express used to do this
 * conversion for us; without it, e.g. a saved URL containing characters that
 * are illegal in HTTP headers would crash the app on its first click.
 * Instead: answer THIS request with a 500, keep the process alive.
 */
function fail500(res) {
  try {
    if (res.headersSent) {
      // We already began sending — can't change the status now, just cut it off.
      res.end();
    } else {
      send(res, 500, 'text/plain; charset=utf-8', 'internal server error');
    }
  } catch {
    // response already closed — nothing left to do
  }
}

/**
 * Read a POST request's body and parse it as JSON — shared by BOTH POST
 * handlers. Reading a body in raw Node is event-driven, because the body
 * arrives in PIECES over the network:
 *   'data' events → collect the pieces as they arrive
 *   'end'  event  → the whole body is here; now work with it
 * Resolves with the parsed JSON value, or null for an empty body, malformed
 * JSON, or a JSON value that isn't an object (note: an ARRAY IS an object
 * to typeof, so arrays pass through — each handler then reads its fields
 * from the array, gets undefined, and the body simply "counts as empty
 * input" — every broken body answers that handler's standard 400). If the
 * client runs away mid-request, 'end' never fires: the promise simply stays
 * pending and nothing is ever answered.
 */
function readJsonBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        // 1 MB cap: a junk/malicious client can't make us buffer forever.
        req.destroy(); // runaway body — drop the connection
      }
    });
    req.on('error', () => {
      // body read aborted (e.g. we destroyed it above): nothing to answer
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body || ''); // '' would throw → the null below
        resolve(parsed && typeof parsed === 'object' ? parsed : null);
      } catch {
        resolve(null); // malformed JSON → treated as empty input
      }
    });
  });
}

/**
 * Is this path a candidate short link? Short names are ONE segment:
 *   '/abcde' → 'abcde'
 *   '/' (app root) and '/assets/app.js' (multi-segment) → null
 * This is what keeps hashed build assets and short names on one server
 * without ever confusing the two.
 */
function shortNameFromPath(pathname) {
  if (pathname.length < 2 || pathname[0] !== '/') return null;
  const name = pathname.slice(1); // drop the leading '/'
  if (!name || name.includes('/')) return null;
  return name;
}

/**
 * Make a stored URL safe for the 'location' response header. HTTP header
 * values can only carry latin-1 bytes (code points up to 255): a URL with
 * wider characters — a Japanese path, an emoji, an accented filename —
 * makes res.writeHead THROW, which would turn the redirect into a 500 on
 * EVERY visit. So: names that already fit (every plain-ASCII URL — the
 * overwhelming everyday case) pass through byte-for-byte untouched; wider
 * ones get percent-encoded (https://example.com/日本語 →
 * https://example.com/%E6%97%A5%E6%9C%AC%E8%AA%9E), which browsers follow
 * to exactly the same page. encodeURI leaves an already-encoded % alone,
 * so double-encoding can never happen.
 */
function locationHeader(rawUrl) {
  // \xFF = 255, the last latin-1 byte. If any character sits above it…
  if (/^[\x00-\xFF]*$/.test(rawUrl)) return rawUrl; // fits — untouched
  return encodeURI(rawUrl); // too wide — percent-encode the wide characters
}

/**
 * The machine's home-network IPv4 address — the one a phone on the same
 * Wi-Fi can actually reach (localhost means "this phone itself" to a phone).
 * os.networkInterfaces() lists every network adapter by name — Wi-Fi, but
 * also VPN tunnels, Docker, etc., each with one or more addresses. We walk
 * them all and take the FIRST non-internal IPv4 we find ("internal" is
 * Node's word for the loopback 127.0.0.1 that only the machine itself sees;
 * IPv6 addresses are skipped because home Wi-Fi routing is IPv4 here).
 * On a laptop the first hit is almost always the Wi-Fi/Ethernet card, so
 * "first non-internal IPv4 wins" is the right, dead-simple answer for a
 * personal machine — documented, not an oversight. No LAN address at all
 * (offline desktop, odd VM) → null, and the caller says so honestly.
 */
function lanIp() {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const net of addresses || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

/** Does dist/ exist? (statSync throws when missing → translate to false.) */
function distDirExists() {
  try {
    return fs.statSync(DIST_DIR).isDirectory();
  } catch {
    return false; // not built yet — fine, other routes still work
  }
}

/**
 * Try to serve the request straight from the built UI in dist/.
 * Returns true if a file matched (response sent), false to fall through to
 * the link logic. Order matters: the real app's /assets/… files are checked
 * BEFORE the store lookup.
 */
function tryServeStatic(res, method, pathname) {
  if (!distDirExists()) return false;
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1); // '/' → the app
  const full = path.normalize(path.join(DIST_DIR, rel)); // collapse any '..'
  // Security guard: never serve anything OUTSIDE dist/, no matter what the
  // URL pretends ('/../server.js', encoded tricks). The + path.sep makes sure
  // 'dist' itself and lookalikes like 'dist-secret' can't slip through.
  if (full === DIST_DIR || !full.startsWith(DIST_DIR + path.sep)) return false;
  let stat;
  try {
    stat = fs.statSync(full); // does the file exist? how big is it?
  } catch {
    return false;
  }
  if (!stat.isFile()) return false; // directories fall through to the link logic
  const type = CONTENT_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size });
  if (method === 'HEAD') {
    // HEAD = "just the headers, no body" (some tools probe with it)
    res.end();
  } else {
    // Stream = pipe the file in chunks instead of loading all of it into
    // memory. An 'error' event with NO listener would crash Node, so we
    // attach one: a file vanishing mid-read just drops that connection.
    const stream = fs.createReadStream(full);
    stream.on('error', () => {
      try { res.destroy(); } catch { /* already gone */ }
    });
    stream.pipe(res);
  }
  return true;
}

/**
 * Build the server (used by BOTH electron/main.js and the standalone entry
 * at the bottom — one implementation, two launch paths).
 *
 * @param {{store: Object, file?: string}} opts  store object (persisted to
 *   `file`, default data/links.json). Returns an http.Server — NOT yet
 *   listening; the caller chooses the port. Tests pass an in-memory store +
 *   a temp file and listen on an ephemeral port, so the real data/ is never
 *   touched.
 */
function createServer({ store, file = DATA_FILE }) {
  /**
   * POST /api/shorten — the "shorten" endpoint the Vue form calls.
   * Two modes, one route:
   *   {"url": "https://…"}                   → 200 with 3 generated OPTIONS —
   *     proposals only: this stores NOTHING. The client commits the one it
   *     likes later, with POST /api/links (user decision 2026-12-07: links
   *     are created on commitment, not on generation)
   *   {"url": "https://…", "custom": "name"} → 200 with that one name (409
   *     if taken, 400 if malformed — the URL is checked first, so a bad URL
   *     always answers with the URL message). Typing a name IS a commitment,
   *     so custom requests save immediately, exactly as before.
   */
  async function handleShorten(req, res) {
    try {
      const parsed = await readJsonBody(req); // null = empty/unreadable body
      if (res.writableEnded) return; // connection already answered/gone
      let input = '';
      let requested; // custom name as sent; undefined = "no custom mode"
      // We expect {"url": "https://…"} plus an optional {"custom": "myproject"}.
      // Anything readJsonBody couldn't parse (or without a string url field)
      // simply counts as empty input, which validateUrl rejects with the
      // standard 400 below. A custom field that is missing or not a string
      // means "no custom name" — the 3-option path runs. ANY string, even
      // blank, enters custom mode: a blank name then fails validateCustomName
      // and gets the exact 400 answer, instead of silently answering 3 links
      // nobody asked for.
      if (parsed && typeof parsed.url === 'string') input = parsed.url;
      if (parsed && typeof parsed.custom === 'string') requested = parsed.custom;
      const url = validateUrl(input);
      if (!url) {
        return sendJson(res, 400, { error: INVALID_MESSAGE }); // nothing saved
      }
      const longUrl = input.trim();

      // --- custom-name mode: the client asked for ONE exact name ----------
      if (requested !== undefined) {
        const name = validateCustomName(requested);
        if (!name) {
          return sendJson(res, 400, { error: CUSTOM_NAME_MESSAGE }); // nothing saved
        }
        // The "never overwrite" promise, in one line: we only READ the
        // store here and answer 409 BEFORE any write — a rejected request
        // never touches the store object or the disk file. The read uses
        // Object.hasOwn, not store[name]: the store is a plain object, so
        // a plain lookup also sees INHERITED properties — a free name like
        // 'constructor' would otherwise look taken. hasOwn counts only
        // links we actually saved. A deleted link's tombstone stub does
        // NOT count either: a deleted name is FREE again, and the fresh
        // entry written below simply replaces the stub. The value guard
        // (store[name] && …) is the same one the other store lookups use:
        // a hand-edited data file can hold a null entry, and that counts
        // as "no link here" — free name — instead of crashing the request
        // into a 500.
        if (Object.hasOwn(store, name) && store[name] && store[name].deleted !== true) {
          return sendJson(res, 409, { error: TAKEN_MESSAGE });
        }
        // Free: store it in the SAME shape as generated links (kind gains
        // the value 'custom'), so redirects and future tickets see it for free.
        store[name] = { longUrl, created: new Date().toISOString(), kind: 'custom' };
        saveStore(store, file); // on disk BEFORE we answer — a 200 means saved
        return sendJson(res, 200, { longUrl, custom: { short: name, kind: 'custom' } });
      }
      // --- no custom name: 3 PROPOSALS, nothing stored ---------------------
      // Generate 3 options, avoiding every short name we already have. They
      // are PROPOSALS, not links: nothing goes into the store or to disk.
      // Clicking "Copy" on one posts it to POST /api/links — THAT is the
      // commitment that makes it a real link.
      const options = generateOptions(longUrl, new Set(Object.keys(store)));
      sendJson(res, 200, { longUrl, options });
    } catch {
      // e.g. saveStore failing (disk full, read-only data dir): 500 this
      // request instead of crashing the process (see fail500)
      fail500(res);
    }
  }

  /**
   * POST /api/links — commit the ONE link the client proposes (the Copy
   * click on an option). The client sends {"short", "longUrl", "kind"}; any
   * name is allowed that a custom name is: validateCustomName checks it, so
   * no 'api', no malformed names, no taking a LIVE name for a DIFFERENT URL.
   * Answers:
   *   400 INVALID_MESSAGE      missing/unreadable/invalid longUrl
   *   400 CUSTOM_NAME_MESSAGE  malformed short, unknown kind, missing field
   *   409 TAKEN_MESSAGE        name live with a different longUrl — nothing touched
   *   200 {saved:{short,kind}} the entry is on disk BEFORE the answer
   * Saving the SAME name + SAME URL again is idempotent: 200 with NO write,
   * so the disk file stays byte-identical. A tombstoned name is FREE again:
   * the fresh entry simply replaces the stub.
   */
  async function handleSaveLink(req, res) {
    try {
      const parsed = await readJsonBody(req); // null = empty/unreadable body
      if (res.writableEnded) return; // connection already answered/gone
      // Pull the three fields defensively: a missing or wrong-typed field
      // reads as '', which the validators below reject with the exact 400.
      const proposed = typeof parsed?.short === 'string' ? parsed.short : '';
      const longUrlInput = typeof parsed?.longUrl === 'string' ? parsed.longUrl : '';
      const kind = typeof parsed?.kind === 'string' ? parsed.kind : '';
      // Same check order as the custom flow: the URL first, so a bad URL
      // always answers with the URL message.
      const url = validateUrl(longUrlInput);
      if (!url) {
        return sendJson(res, 400, { error: INVALID_MESSAGE }); // nothing saved
      }
      const name = validateCustomName(proposed);
      if (!name) {
        return sendJson(res, 400, { error: CUSTOM_NAME_MESSAGE }); // nothing saved
      }
      if (kind !== 'code' && kind !== 'slug' && kind !== 'custom') {
        return sendJson(res, 400, { error: CUSTOM_NAME_MESSAGE }); // nothing saved
      }
      const longUrl = longUrlInput.trim();
      // Same hasOwn/value-guard reading as everywhere else (see handleShorten):
      // only entries WE saved that are not tombstones count as "live".
      if (Object.hasOwn(store, name) && store[name] && store[name].deleted !== true) {
        if (store[name].longUrl === longUrl) {
          // Already saved exactly this: idempotent 200, NO write — the disk
          // file must stay byte-identical.
          return sendJson(res, 200, { saved: { short: name, kind: store[name].kind } });
        }
        return sendJson(res, 409, { error: TAKEN_MESSAGE }); // nothing touched
      }
      // Free name (never used, or a deleted name's stub): save it in the
      // SAME shape as custom links, on disk BEFORE we answer.
      store[name] = { longUrl, created: new Date().toISOString(), kind };
      saveStore(store, file); // on disk BEFORE we answer — a 200 means saved
      return sendJson(res, 200, { saved: { short: name, kind } });
    } catch {
      // e.g. saveStore failing (disk full, read-only data dir): 500 this
      // request instead of crashing the process (see fail500)
      fail500(res);
    }
  }

  /**
   * GET /api/links — the "Your links" list (ticket 3).
   * Derived straight from the store — one source of truth, no second record
   * to keep in sync. We skip the deleted tombstone stubs and answer newest
   * first: comparing the ISO `created` strings works because their format
   * (year-month-day-hour…) sorts by time as naturally as it sorts by
   * alphabet. Ties (a 3-option batch shares one timestamp) simply keep
   * their Object.keys order — and that enumeration is NOT the creation
   * order: all-digit codes like '23456' are legal names, and integer-like
   * keys come out first, in numeric order. Nothing is pinned about the
   * order WITHIN a tie — the spec only asks for newest-first by timestamp.
   */
  function handleListLinks(res) {
    const links = Object.keys(store) // Object.keys = only names WE saved
      .filter((short) => store[short] && store[short].deleted !== true)
      .map((short) => ({
        short,
        longUrl: store[short].longUrl,
        created: store[short].created,
        kind: store[short].kind,
        // Optional (ticket 4): only a link that HAS an expiry carries the
        // field. Rows without it stay byte-identical to story 3's shape —
        // no-expiry links behave exactly as before, list included.
        ...(store[short].expires ? { expires: store[short].expires } : {}),
      }))
      .sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
    sendJson(res, 200, { links });
  }

  /**
   * DELETE /api/links/<short> — retire one link (ticket 3).
   * We do NOT erase the entry: it becomes a tombstone stub (deleted: true),
   * so a visitor opening the old short name later gets the honest 410
   * "no longer active" page instead of the original page — and instead of a
   * confusing "never existed" 404.
   * Unknown or already-deleted names answer 404 and change NOTHING. The
   * Object.hasOwn guard is the story 2 lesson again: DELETE /api/links/
   * constructor must 404, not "delete" an inherited property.
   */
  function handleDeleteLink(res, pathname) {
    const short = pathname.slice('/api/links/'.length);
    // single-segment only ('/api/links/a/b' can never be a stored name)
    const entry =
      short && !short.includes('/') && Object.hasOwn(store, short) ? store[short] : null;
    if (!entry || entry.deleted === true) {
      return sendJson(res, 404, { error: NO_SUCH_LINK_MESSAGE }); // nothing touched
    }
    entry.deleted = true;
    saveStore(store, file); // the tombstone is on disk BEFORE we answer
    sendJson(res, 200, { deleted: short });
  }

  /**
   * POST /api/links/<short>/expiry — set or clear one link's expiry date
   * (ticket 4). The body is {"expires": "YYYY-MM-DD"} to set, or {"expires":
   * ""} to clear (the date input delivers exactly these two shapes). The
   * chosen day is when a link may still be clicked ALL THROUGH it, so the
   * stored instant is that day's END in the computer's LOCAL time:
   * new Date(2030, 0, 15, 23, 59, 59, 999) — local 11:59:59.999 PM on
   * Jan 15 — converted to ISO for storage. A past date simply expires the
   * link right away; clearing makes it live again.
   * Answers:
   *   404 NO_SUCH_LINK_MESSAGE   unknown, deleted, or a guarded path — nothing touched
   *   400 EXPIRY_MESSAGE         missing/unreadable body or a date we can't use
   *   200 {expiry, expires}      set: stored, on disk BEFORE the answer
   *   200 {expires: null}        cleared
   * The date string is re-checked here even though the browser's date input
   * only produces YYYY-MM-DD: hand-crafted POSTs exist. The regex alone is
   * not enough — '2030-02-30' matches it but is no real date, so we rebuild
   * the day from its parts and compare. (JS Dates ROLL OVER impossible
   * parts: Feb 30 silently becomes Mar 2 — spotting the rollover is what
   * the three comparisons catch.)
   */
  async function handleSetExpiry(req, res, pathname) {
    try {
      // Read the body BEFORE answering anything, exactly like the sibling
      // POST handlers: ending a response over an unconsumed request body
      // makes Node cut the keep-alive connection, so we always drain it
      // first — even a request that ends up as a 404.
      const parsed = await readJsonBody(req); // null = empty/unreadable body
      if (res.writableEnded) return; // connection already answered/gone
      // The name is what sits BETWEEN '/api/links/' and the '/expiry' tail:
      // '/api/links/myproject/expiry' → 'myproject'.
      const short = pathname.slice('/api/links/'.length, -'/expiry'.length);
      // Same guards as DELETE, same reasons: single-segment only, and
      // Object.hasOwn so '/api/links/constructor/expiry' cannot "find" an
      // inherited property; tombstones are not live links. And the same
      // value guard the other store lookups use (see handleShorten): a
      // hand-edited data file can hold a null — or even a plain string —
      // where an entry should be, and writing .expires onto a string
      // silently goes NOWHERE, so a 200 on such junk would lie. Any entry
      // that is not a real object counts as "no link here" and 404s.
      const entry =
        short && !short.includes('/') && Object.hasOwn(store, short) ? store[short] : null;
      if (!entry || typeof entry !== 'object' || entry.deleted === true) {
        return sendJson(res, 404, { error: NO_SUCH_LINK_MESSAGE }); // nothing touched
      }
      const expires = parsed && typeof parsed === 'object' ? parsed.expires : undefined;
      if (expires === '') {
        // Clear: the field is gone from the entry again — no 'expires: null'
        // leftovers, the entry returns to exactly its no-expiry shape.
        delete entry.expires;
        saveStore(store, file); // on disk BEFORE we answer
        return sendJson(res, 200, { expires: null });
      }
      if (typeof expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expires)) {
        return sendJson(res, 400, { error: EXPIRY_MESSAGE }); // nothing touched
      }
      const [year, month, day] = expires.split('-').map(Number);
      const endOfDay = new Date(year, month - 1, day, 23, 59, 59, 999);
      if (
        endOfDay.getFullYear() !== year ||
        endOfDay.getMonth() !== month - 1 ||
        endOfDay.getDate() !== day
      ) {
        return sendJson(res, 400, { error: EXPIRY_MESSAGE }); // e.g. Feb 30 — nothing touched
      }
      entry.expires = endOfDay.toISOString();
      saveStore(store, file); // on disk BEFORE we answer — a 200 means saved
      return sendJson(res, 200, { expiry: short, expires: entry.expires });
    } catch {
      // e.g. saveStore failing (disk full, read-only data dir): 500 this
      // request instead of crashing the process (see fail500)
      fail500(res);
    }
  }

  /**
   * GET /api/info — what the Vue app asks once at startup to learn the base
   * address for its QR codes. The Electron window lives on localhost, but a
   * phone SCANNING the code needs an address IT can reach — the machine's
   * home-network IP (lanIp above) with this server's REAL port, read from
   * the live listener (server.address()) so it stays honest under any PORT.
   * No LAN address at all → base: null, and the UI falls back to its own
   * origin (QR still works for the user's own machine).
   */
  function handleInfo(res) {
    const address = server.address(); // null only if never listened
    const ip = lanIp();
    const base = ip && address ? `http://${ip}:${address.port}` : null;
    sendJson(res, 200, { base });
  }

  /**
   * GET/HEAD router — tried IN THIS ORDER, which is what lets one server
   * host both the app and the links:
   *   1. a real file in dist/          → serve it (the Vue app + its assets)
   *   2. a single-segment path in the store → redirect, or the 410 "gone"
   *      page (deleted link), or the 410 "expired" page (ticket 4: its
   *      expiry instant has passed), or the 404 page (never existed)
   *   3. everything else               → 404
   */
  function handleGet(res, method, pathname) {
    // 1) built Vue app from dist/ (index.html + hashed assets)
    if (tryServeStatic(res, method, pathname)) return;
    // 2) store lookup — single-segment paths only
    const short = shortNameFromPath(pathname);
    if (short !== null) {
      // Object.hasOwn, not store[short]: a plain lookup on the plain-object
      // store also finds INHERITED properties — /constructor would "find"
      // Object's constructor function and the 302 would crash into a 500
      // instead of showing the 404 page. hasOwn counts real links only.
      const entry = Object.hasOwn(store, short) ? store[short] : undefined;
      if (entry && entry.deleted === true) {
        // tombstone stub (ticket 3): this link was deleted. 410 Gone is the
        // HTTP status for "this existed and is permanently gone" — the
        // visitor NEVER reaches the deleted link's original page.
        return send(res, 410, 'text/html; charset=utf-8', gonePage(short));
      }
      if (entry && entry.expires && Date.now() > Date.parse(entry.expires)) {
        // past its expiry date (ticket 4): answered like a deletion — 410,
        // its own "this link has expired" page — because both mean "this
        // existed here and is gone", and either way the visitor must NEVER
        // reach the original. Date.parse reads the stored ISO instant; if a
        // hand-edited store ever holds junk there, Date.parse gives NaN and
        // the comparison is false — such a link keeps redirecting, which
        // beats a crashed request.
        return send(res, 410, 'text/html; charset=utf-8', expiredPage(short));
      }
      if (entry) {
        // THE REDIRECT — 302 means "go to this other address instead";
        // browsers follow it automatically, so the visitor lands on the
        // original page and types nothing. This one line IS the product.
        // locationHeader keeps the address header-safe (see its comment).
        res.writeHead(302, { location: locationHeader(entry.longUrl) });
        res.end();
        return;
      }
      return send(res, 404, 'text/html; charset=utf-8', notFoundPage(short));
    }
    // 3) 404 — if the UI was never built, say what to do about it
    if (!distDirExists()) {
      return send(res, 404, 'text/plain; charset=utf-8', 'run npm start first');
    }
    return send(res, 404, 'text/html; charset=utf-8', notFoundPage(pathname));
  }

  // The single entry point for EVERY request: fires once per request, gets
  // `req` (what the browser asked) and `res` (our chance to answer).
  const server = http.createServer((req, res) => {
    let pathname;
    try {
      // req.url is only the path part ('/abc?x=1'). new URL() resolves it
      // against a throwaway base so we can just take .pathname; then undo
      // percent-encoding (%20 → space). Malformed escapes → clean 400.
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return send(res, 400, 'text/plain; charset=utf-8', 'bad request');
    }
    try {
      if (req.method === 'POST' && pathname === '/api/shorten') return handleShorten(req, res);
      // The save route sits right next to /api/shorten: POST /api/links is
      // the "Copy commits one proposal" endpoint. The 405 allow list below
      // already covers POST, so nothing else needs to know about it.
      if (req.method === 'POST' && pathname === '/api/links') return handleSaveLink(req, res);
      // The expiry route (ticket 4) is matched BEFORE handleGet too, same as
      // the other /api/… routes: otherwise GET/POST on /api/links/<short>/…
      // would fall into the redirect logic. Only the exact '/expiry' tail is
      // ours; any other POST to /api/links/… still lands in the 405 below,
      // unchanged.
      if (
        req.method === 'POST' &&
        pathname.startsWith('/api/links/') &&
        pathname.endsWith('/expiry')
      ) {
        return handleSetExpiry(req, res, pathname);
      }
      // The two "manage your links" routes (ticket 3) MUST be matched before
      // handleGet: otherwise GET /api/links would fall into the redirect
      // logic, which would read 'links' as a short name. Same reason 'api'
      // itself is reserved: /api/… belongs to the server, never to a link.
      if (req.method === 'GET' && pathname === '/api/links') return handleListLinks(res);
      // The QR base-URL probe (ticket 4) sits beside the list route for the
      // same reason — /api/… never reaches the redirect logic.
      if (req.method === 'GET' && pathname === '/api/info') return handleInfo(res);
      if (req.method === 'DELETE' && pathname.startsWith('/api/links/')) return handleDeleteLink(res, pathname);
      if (req.method === 'GET' || req.method === 'HEAD') return handleGet(res, req.method, pathname);
      // Any other verb (PUT…) — say which ones we do speak.
      res.writeHead(405, { allow: 'GET, HEAD, POST, DELETE' });
      res.end();
    } catch {
      // Nothing in here may ever kill the app. A real case this catches:
      // a 302 whose Location contains a non-Latin-1 character throws inside
      // writeHead — that gets a 500, the process lives, other links work.
      fail500(res);
    }
  });

  return server;
}

// ---------------------------------------------------------------------------
// Standalone entry — `node server.js` runs the engine WITHOUT Electron
// (the Electron app imports this file instead of running the block below).
// ---------------------------------------------------------------------------

// require.main === module is Node's way of asking "was this file RUN
// directly?" — true for `node server.js`, false when it's require()'d by
// tests or by electron/main.js. So the same file is both a library and an
// app, without the server auto-starting on import.
if (require.main === module) {
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  const server = createServer({ store: loadStore(), file: DATA_FILE });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      // Most common start failure: the app is already running somewhere.
      console.error(`port ${port} is already in use — is the app already running?`);
      process.exit(1);
    }
    throw err; // anything else is unexpected — surface it
  });
  // '0.0.0.0' = listen on ALL network interfaces: localhost for you, plus
  // the home-network IP so other devices can reach your links.
  server.listen(port, '0.0.0.0', () => {
    console.log(`link-shortener listening on http://localhost:${port}`);
  });
}

// What other files get to use: the pure helpers (tests), the HTTP server
// (tests + Electron), and the store pieces (Electron).
module.exports = {
  validateUrl,
  validateCustomName,
  generateOptions,
  deriveWords,
  slugFor,
  createServer,
  loadStore,
  saveStore,
  DATA_FILE,
};
