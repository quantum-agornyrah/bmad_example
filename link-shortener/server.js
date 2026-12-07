'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

// Unambiguous alphabet: no 0/o, no 1/l, no uppercase.
const ALPHABET = '23456789abcdefghijkmnpqrstuvwxyz';
const CODE_LENGTH = 5;
const SLUG_MAX = 30;

// Hostname labels / path words we never want in a slug.
const STOPLIST = new Set(['www', 'com', 'org', 'net', 'io', 'co', 'html', 'index']);

/**
 * Validate user input as a shareable URL.
 * Returns the parsed URL, or null when the input is not a valid http(s) URL.
 */
function validateUrl(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  return url;
}

/** n random chars from ALPHABET, drawn with the given rng (0..1). */
function randChars(rng, n = CODE_LENGTH) {
  let out = '';
  for (let i = 0; i < n; i++) {
    out += ALPHABET[Math.floor(rng() * ALPHABET.length)];
  }
  return out;
}

/** Words a slug can be built from: path segments first, then hostname labels. */
function deriveWords(url) {
  const words = [];
  const take = (word) => {
    const w = word.toLowerCase();
    if (!w || STOPLIST.has(w) || /^\d+$/.test(w)) return;
    words.push(w);
  };
  for (const segment of url.pathname.split('/')) {
    for (const word of segment.split(/[^a-zA-Z0-9]+/)) take(word);
  }
  // Fill in hostname labels (dropping the TLD) only when the path had < 3 words.
  if (words.length < 3) {
    for (const label of url.hostname.split('.').slice(0, -1)) take(label);
  }
  return words;
}

/** Kebab-case a list of words and clamp to SLUG_MAX chars. */
function clampSlug(slug) {
  let out = slug.slice(0, SLUG_MAX).replace(/-+$/, '');
  if (!out) out = slug.split('-')[0].slice(0, SLUG_MAX);
  return out;
}

/**
 * The two slug windows: A = first 3 words, B = the next shifted window.
 * When B would be empty or identical to A, B = A + '-' + 3 random chars.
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

/** Odometer step over the alphabet space (deterministic collision escape). */
function incrementCode(code) {
  const chars = code.split('');
  for (let i = chars.length - 1; i >= 0; i--) {
    const idx = ALPHABET.indexOf(chars[i]);
    if (idx === ALPHABET.length - 1) {
      chars[i] = ALPHABET[0]; // wrap, carry continues
    } else {
      chars[i] = ALPHABET[idx + 1];
      return chars.join('');
    }
  }
  return chars.join('');
}

/** A short code guaranteed not to be in `used`; regenerates on collision. */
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
 * Generate the 3 options for a long URL.
 *
 * @param {string} longUrl          the (valid) long URL
 * @param {Set<string>} existing    short names already in the store
 * @param {() => number} rng        random source, injectable for tests
 * @returns {{short: string, kind: 'code'|'slug'}[]} 3 options in display order
 */
function generateOptions(longUrl, existing = new Set(), rng = Math.random) {
  const url = validateUrl(longUrl);
  if (!url) return null;

  const used = new Set(existing);
  const words = deriveWords(url);
  // 50/50 mix: 2 slugs + 1 code, or 2 codes + 1 slug.
  const pattern = rng() < 0.5 ? ['slug', 'slug', 'code'] : ['code', 'slug', 'code'];

  const options = [];
  for (let i = 0; i < pattern.length; i++) {
    const kind = pattern[i];
    if (kind === 'slug' && words.length > 0) {
      let slug = slugFor(words, i, rng);
      // Never reuse a short name that already exists; suffix on collision.
      let attempts = 0;
      while (used.has(slug) && attempts < 5) {
        slug = clampSlug(slug.slice(0, SLUG_MAX - 4) + '-' + randChars(rng, 3));
        attempts++;
      }
      if (!used.has(slug)) {
        used.add(slug);
        options.push({ short: slug, kind: 'slug' });
        continue;
      }
      // Suffixing failed: this slot degrades to a code. All 3 stay valid links.
    }
    const code = generateCode(used, rng);
    used.add(code);
    options.push({ short: code, kind: 'code' });
  }

  return shuffle(options, rng);
}

/** Fisher–Yates with an injectable rng (display order is shuffled). */
function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------------------
// JSON file store — data/links.json
// { "<short>": { longUrl, created: ISO-8601, kind: 'code' | 'slug' } }
// ---------------------------------------------------------------------------

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'links.json');

function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveStore(store, file = DATA_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// App — a plain node:http server, no framework
// ---------------------------------------------------------------------------
// One origin, two consumers: this server serves the built Vue app (dist/)
// and the link API. The Electron window loads http://localhost:3000, so what
// the window shows is exactly what a second browser (or a phone on the same
// network) sees.

const INVALID_MESSAGE = "that doesn't look like a valid URL";

const DIST_DIR = path.join(__dirname, 'dist');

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

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj));
}

/**
 * Last resort for unexpected errors in the request pipeline: 500 this
 * request (if the response is still answerable) and keep the process alive.
 */
function fail500(res) {
  try {
    if (res.headersSent) {
      res.end();
    } else {
      send(res, 500, 'text/plain; charset=utf-8', 'internal server error');
    }
  } catch {
    // response already closed — nothing left to do
  }
}

/** '/abcde' → 'abcde'; '/' and any multi-segment path → null. */
function shortNameFromPath(pathname) {
  if (pathname.length < 2 || pathname[0] !== '/') return null;
  const name = pathname.slice(1);
  if (!name || name.includes('/')) return null;
  return name;
}

function distDirExists() {
  try {
    return fs.statSync(DIST_DIR).isDirectory();
  } catch {
    return false;
  }
}

/** Serve a file from dist/ when one matches; true when handled. */
function tryServeStatic(res, method, pathname) {
  if (!distDirExists()) return false;
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const full = path.normalize(path.join(DIST_DIR, rel));
  // Never serve anything outside dist/ (.. tricks, encoded paths).
  if (full === DIST_DIR || !full.startsWith(DIST_DIR + path.sep)) return false;
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const type = CONTENT_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size });
  if (method === 'HEAD') {
    res.end();
  } else {
    const stream = fs.createReadStream(full);
    stream.on('error', () => {
      // a file that vanished or a read error must not crash the process
      try { res.destroy(); } catch { /* already gone */ }
    });
    stream.pipe(res);
  }
  return true;
}

/**
 * Build the server.
 *
 * @param {{store: Object, file?: string}} opts  store object (persisted to
 *   `file`, default data/links.json). Returns an http.Server (not listening).
 */
function createServer({ store, file = DATA_FILE }) {
  function handleShorten(req, res) {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy(); // runaway body — drop the connection
      }
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      try {
        let input = '';
        try {
          const parsed = JSON.parse(body || '');
          if (parsed && typeof parsed.url === 'string') input = parsed.url;
        } catch {
          input = ''; // malformed JSON → not a valid URL
        }
        const url = validateUrl(input);
        if (!url) {
          return sendJson(res, 400, { error: INVALID_MESSAGE });
        }
        const longUrl = input.trim();
        const options = generateOptions(longUrl, new Set(Object.keys(store)));
        const created = new Date().toISOString();
        for (const option of options) {
          store[option.short] = { longUrl, created, kind: option.kind };
        }
        saveStore(store, file);
        sendJson(res, 200, { longUrl, options });
      } catch {
        // e.g. saveStore failing (disk full, read-only data dir): 500 this
        // request instead of crashing the process
        fail500(res);
      }
    });
    req.on('error', () => {
      // body read aborted (e.g. we destroyed it above): nothing to answer
    });
  }

  function handleGet(res, method, pathname) {
    // 1) built Vue app from dist/ (index.html + hashed assets)
    if (tryServeStatic(res, method, pathname)) return;
    // 2) store lookup — single-segment paths only
    const short = shortNameFromPath(pathname);
    if (short !== null) {
      const entry = store[short];
      if (entry) {
        res.writeHead(302, { location: entry.longUrl });
        res.end();
        return;
      }
      return send(res, 404, 'text/html; charset=utf-8', notFoundPage(short));
    }
    // 3) 404
    if (!distDirExists()) {
      return send(res, 404, 'text/plain; charset=utf-8', 'run npm start first');
    }
    return send(res, 404, 'text/html; charset=utf-8', notFoundPage(pathname));
  }

  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return send(res, 400, 'text/plain; charset=utf-8', 'bad request');
    }
    try {
      if (req.method === 'POST' && pathname === '/api/shorten') return handleShorten(req, res);
      if (req.method === 'GET' || req.method === 'HEAD') return handleGet(res, req.method, pathname);
      res.writeHead(405, { allow: 'GET, HEAD, POST' });
      res.end();
    } catch {
      // e.g. a 302 Location with non-latin1 chars throws in writeHead:
      // 500 this request instead of crashing the process
      fail500(res);
    }
  });

  return server;
}

if (require.main === module) {
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  const server = createServer({ store: loadStore(), file: DATA_FILE });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`port ${port} is already in use — is the app already running?`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`link-shortener listening on http://localhost:${port}`);
  });
}

module.exports = {
  validateUrl,
  generateOptions,
  deriveWords,
  slugFor,
  createServer,
  loadStore,
  saveStore,
  DATA_FILE,
};
