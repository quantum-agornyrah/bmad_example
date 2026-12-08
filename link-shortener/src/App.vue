<script setup>
// The whole UI. It talks to the backend with ONE plain web request — no IPC,
// no Node in this file — because the server (link-shortener/server.js) both
// serves this page and answers the API from the same origin:
//   POST /api/shorten  {"url": "<long url>", "custom"?: "<your own name>"}
//     → 200 {"longUrl", "options": [{short, kind} ×3]}  — no custom asked for:
//       three PROPOSALS only, nothing is stored yet (user decision 2026-12-07:
//       links are created on commitment — the Copy click below is the commit)
//     → 200 {"longUrl", "custom": {short, kind}}        — custom name accepted
//       AND saved on the spot (typing a name is already a commitment)
//     → 400 {"error": …} invalid URL or malformed custom name
//     → 409 {"error": …} that custom name is already taken
//   POST /api/links  {"short", "longUrl", "kind"}  — save the ONE proposal
//     the user committed by clicking Copy:
//     → 200 {"saved": {short, kind}} — on disk; re-sending the SAME name +
//       SAME url answers 200 again without touching anything (idempotent)
//     → 400 {"error": …} malformed name / unknown kind / invalid url
//     → 409 {"error": …} that name went live (another window?) with another url
//   GET /api/links     → 200 {"links": [{short, longUrl, created, kind,
//                        expires?}…]} — every LIVE link, newest first (the
//                        "Your links" list); `expires` (ISO) rides along
//                        only on rows whose expiry is set
//   DELETE /api/links/<short>
//     → 200 {"deleted": "<short>"} — the link stops redirecting; its visitors
//       then get a server-made "this link is no longer active" page (410)
//     → 404 {"error": "no such link"} — unknown or already deleted
//   POST /api/links/<short>/expiry  {"expires": "YYYY-MM-DD" | ""} (ticket 4)
//     → 200 {"expiry": "<short>", "expires": "<ISO end-of-day>"} — set: entry
//       and disk updated BEFORE the answer; the link still redirects all
//       through the chosen day and stops once that day has passed
//     → 200 {"expires": null} — cleared with "": the link is live forever again
//     → 400 {"error": …} the server cannot use that date
//     → 404 {"error": "no such link"} — unknown or already deleted
//   GET /api/info   → 200 {"base": "http://<lan-ip>:<port>" | null} — the
//     home-network address a phone can reach; the QR codes below encode it
//   opening http://localhost:3000/<short> redirects to the long URL (302) —
//   or answers a server-made "this link has expired" page (410) once an
//   expiry date has passed.
import { onMounted, reactive, ref } from 'vue';
// Ticket 4: QR codes render IN THE BROWSER (user decision 2026-12-08) — this
// tiny library turns text into an <img>-ready data URL. It is bundled by
// Vite at build time; the server never generates images and stays
// dependency-free.
import QRCode from 'qrcode';

// Must match INVALID_MESSAGE / TAKEN_MESSAGE / CUSTOM_NAME_MESSAGE /
// NO_SUCH_LINK_MESSAGE / EXPIRY_MESSAGE in server.js exactly — these strings
// are part of the acceptance criteria; change them together. The handlers
// normally show the server's own message; these copies are the up-front
// guard against stale text. (The server's 410 page wordings — "this link is
// no longer active" and "this link has expired" — live only in server.js:
// the server renders those pages itself.)
const INVALID_MESSAGE = "that doesn't look like a valid URL";
const TAKEN_MESSAGE = 'that short name is already taken — please try another';
const CUSTOM_NAME_MESSAGE = 'use 2-30 lowercase letters, numbers, or dashes for that name';
const NO_SUCH_LINK_MESSAGE = 'no such link';
const EXPIRY_MESSAGE = 'that does not look like a date — use YYYY-MM-DD, e.g. 2030-01-15';
const GENERIC_ERROR = 'Something went wrong. Please try again.';

const url = ref('');
const customName = ref('');
const error = ref('');
const errorVisible = ref(false);
// the options on screen: {short, kind, full, longUrl}. Each option carries
// the long URL it was generated for — a Copy click commits exactly THAT
// pair. That matters because "Use that name" PREPENDS its option to a plain
// batch still on screen: an OLD batch option and a NEWER url are then
// visible together, and the old option must still save ITS own url.
const options = ref([]);
// every live link in the store, newest first — the "Your links" section
const links = ref([]);
// short name → 'Copied!' / 'Copy failed', cleared after 2s
const copied = reactive({});
// short name → the text of that row's date input: 'YYYY-MM-DD' or '' (the
// two shapes the date control and the expiry route speak). loadLinks seeds
// it from the server; the Set button reads it back when clicked.
const expiryDraft = reactive({});
// the row currently showing a QR code — {short, dataUrl} — or null for none
const qr = ref(null);
// the LAN base from GET /api/info, null until fetched (or when there is no
// LAN address); showQr falls back to location.origin while it is null
const lanBase = ref(null);

/**
 * Turn a stored expiry ISO into the value a <input type="date"> wants.
 * The stored instant is the day's end in LOCAL time (server contract), so
 * reading the LOCAL date parts gives back exactly the day the user picked —
 * slicing the UTC string instead can land one day off in most timezones.
 */
function dayInputValue(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Refresh the "Your links" list from the server. A failed load (e.g. the
// server is mid-restart) simply keeps the list we already show — the forms
// surface their own errors, so no error refs here.
async function loadLinks() {
  try {
    const res = await fetch('/api/links');
    const data = await res.json().catch(() => null);
    if (res.status === 200 && data && Array.isArray(data.links)) {
      links.value = data.links.map((link) => {
        // seed the row's date input from the server's truth (see above),
        // and work out the quiet expiry note the row shows
        expiryDraft[link.short] = link.expires ? dayInputValue(link.expires) : '';
        const past = link.expires ? Date.now() > Date.parse(link.expires) : false;
        return {
          ...link,
          full: location.origin + '/' + link.short,
          // human-readable "made at", e.g. '12/7/2026, 3:33:44 PM'
          when: new Date(link.created).toLocaleString(),
          // '' (no expiry) / 'expires Mar 5, 2030' / 'expired' — quiet text,
          // the row itself still works exactly like before
          expiryText: !link.expires
            ? ''
            : past
              ? 'expired'
              : 'expires ' + new Date(link.expires).toLocaleDateString(),
        };
      });
      // prune the date inputs of rows that left the list (deleted links) —
      // a per-short reactive must not keep keys of links that are gone,
      // same upkeep as `copied` does for its entries
      const liveShorts = new Set(data.links.map((link) => link.short));
      for (const short of Object.keys(expiryDraft)) {
        if (!liveShorts.has(short)) delete expiryDraft[short];
      }
    }
  } catch {
    // server not reachable — keep the current list
  }
}

/**
 * Fetch the LAN base for the QR codes once at startup (GET /api/info).
 * A phone scanning a code must reach THIS machine over the home Wi-Fi, and
 * localhost means "the phone itself" to a phone — so the code encodes the
 * LAN address the server reports. No LAN, or the fetch fails? lanBase stays
 * null and showQr falls back to this page's own origin.
 */
async function loadBase() {
  try {
    const res = await fetch('/api/info');
    const data = await res.json().catch(() => null);
    if (res.status === 200 && data && typeof data.base === 'string') {
      lanBase.value = data.base;
    }
  } catch {
    // server could not answer — the location.origin fallback covers it
  }
}

// The app opens with the list already visible, not only after a create.
onMounted(loadLinks);
onMounted(loadBase);

async function submit(event) {
  event.preventDefault();
  options.value = [];
  // Restore the exact 400 message up front so a failed request never
  // leaves stale text from an earlier error — but keep it hidden until
  // the response actually needs it (no flash during the fetch).
  error.value = INVALID_MESSAGE;
  errorVisible.value = false;

  let res;
  try {
    res = await fetch('/api/shorten', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: url.value }),
    });
  } catch {
    // network failure (server not reachable)
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }

  const data = await res.json().catch(() => null);
  if (res.status === 400) {
    // error already holds the exact 400 message
    errorVisible.value = true;
    return;
  }
  if (res.status !== 200 || !data || !Array.isArray(data.options)) {
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }
  errorVisible.value = false;
  options.value = data.options.map((option) => ({
    short: option.short,
    kind: option.kind,
    // this page is served from http://localhost:3000, so origin is the base
    full: location.origin + '/' + option.short,
    longUrl: data.longUrl, // what a Copy click on THIS option commits
  }));
  // deliberately NO loadLinks() here: plain shortening stores nothing —
  // "Your links" only changes when a Copy click commits an option.
}

// Second row: "make it yours" — ask for ONE exact name for whatever URL is
// in the field above. It posts to the same endpoint with a `custom` field;
// the server answers 200 (free), 409 (taken), or 400 (malformed / bad URL).
async function submitCustom(event) {
  event.preventDefault();
  // Stale-text lesson, same as submit(): restore this form's own exact
  // message up front (the name field's most likely error is a malformed
  // name) — hidden until a branch actually needs it. We deliberately do NOT
  // touch `options`: an error here must leave the existing links on screen.
  error.value = CUSTOM_NAME_MESSAGE;
  errorVisible.value = false;

  let res;
  try {
    res = await fetch('/api/shorten', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: url.value, custom: customName.value }),
    });
  } catch {
    // network failure (server not reachable)
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }

  const data = await res.json().catch(() => null);
  if (res.status === 400 || res.status === 409) {
    // The server owns the exact wording; fall back to the local copy if a
    // response ever arrives without a usable message.
    const fromServer = data && typeof data.error === 'string' ? data.error : '';
    error.value = fromServer || (res.status === 409 ? TAKEN_MESSAGE : CUSTOM_NAME_MESSAGE);
    errorVisible.value = true;
    return;
  }
  if (res.status !== 200 || !data || !data.custom || !data.custom.short) {
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }
  errorVisible.value = false;
  const option = {
    short: data.custom.short,
    kind: data.custom.kind, // 'custom' — the badge span renders it for free
    full: location.origin + '/' + data.custom.short,
    longUrl: data.longUrl, // Copy on this option hits the idempotent 200
  };
  // Newest first, and never twice: drop any older entry with the same name.
  options.value = [option, ...options.value.filter((o) => o.short !== option.short)];
  customName.value = '';
  loadLinks(); // the new link is in the store — keep "Your links" fresh
}

// Delete button on a "Your links" row. The server retires the link with a
// tombstone stub, so its old visitors get the server's own "no longer
// active" page — our only job here is to refresh the list afterwards.
async function removeLink(link) {
  // Stale-text lesson, same as the forms: restore this action's own exact
  // message up front, hidden until a branch actually needs it.
  error.value = NO_SUCH_LINK_MESSAGE;
  errorVisible.value = false;

  let res;
  try {
    res = await fetch('/api/links/' + encodeURIComponent(link.short), { method: 'DELETE' });
  } catch {
    // network failure (server not reachable)
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }

  if (res.status === 404) {
    // unknown or already deleted — the row was stale; "already gone" is
    // what we wanted anyway, so just let the refresh tell the truth.
    await loadLinks();
    return;
  }
  if (res.status !== 200) {
    // the server owns the exact wording; fall back if no usable message
    const data = await res.json().catch(() => null);
    const fromServer = data && typeof data.error === 'string' ? data.error : '';
    error.value = fromServer || GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }
  await loadLinks();
}

// Set / Clear button on a "Your links" row (ticket 4 — the list is the ONE
// place expiry is managed, never the Shorten form). `expires` is what to
// send: the row's date value 'YYYY-MM-DD', or '' to clear. A past date
// expires the link right away; the server stores the END of the chosen day,
// so the link keeps working all through it.
async function setExpiry(link, expires) {
  // Stale-text lesson, same as removeLink(): restore this action's own
  // exact message up front, hidden until a branch actually needs it.
  error.value = EXPIRY_MESSAGE;
  errorVisible.value = false;

  let res;
  try {
    res = await fetch(
      '/api/links/' + encodeURIComponent(link.short) + '/expiry',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expires }),
      },
    );
  } catch {
    // network failure (server not reachable)
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return;
  }

  if (res.status === 404) {
    // unknown or already deleted — the row was stale; just let the refresh
    // tell the truth, like removeLink does.
    await loadLinks();
    return;
  }
  if (res.status === 200) {
    errorVisible.value = false; // success hides any error still on screen
    await loadLinks(); // the row re-reads its expiry (and date input) fresh
    return;
  }
  if (res.status === 400) {
    // The server owns the exact wording; fall back to the local copy if a
    // response ever arrives without a usable message.
    const data = await res.json().catch(() => null);
    const fromServer = data && typeof data.error === 'string' ? data.error : '';
    error.value = fromServer || EXPIRY_MESSAGE;
    errorVisible.value = true;
    return;
  }
  error.value = GENERIC_ERROR;
  errorVisible.value = true;
}

// QR button on a "Your links" row (ticket 4). Renders the QR IN THE BROWSER
// from the link's reachable address — the LAN base from GET /api/info so a
// phone on the same Wi-Fi can open what it scans, falling back to this
// page's own origin when the server reports no LAN address. Pressing the
// button again on the SAME row hides the code.
async function showQr(link) {
  if (qr.value && qr.value.short === link.short) {
    qr.value = null; // toggle: same row again = hide
    return;
  }
  const target = (lanBase.value ?? location.origin) + '/' + link.short;
  try {
    qr.value = { short: link.short, dataUrl: await QRCode.toDataURL(target) };
  } catch {
    // the library failed for some odd reason — show no code rather than a
    // broken image; the link itself is unaffected
    qr.value = null;
  }
}

// The Copy button IS the commitment: clicking it saves this proposal via
// POST /api/links and only then copies. Saving comes first on purpose — the
// link is stored even if the clipboard itself fails ("Copy failed" feedback
// plus a saved link), because an announced-but-unsaved link would contradict
// "links are created on commitment".
async function copyOption(option) {
  const saved = await saveOption(option);
  if (!saved) return; // 400/409/network: the message is already in the error refs
  const ok = await copyText(option.full);
  copied[option.short] = ok ? 'Copied!' : 'Copy failed';
  setTimeout(() => {
    delete copied[option.short];
  }, 2000);
  loadLinks(); // the link is in the store now — keep "Your links" fresh
}

// Save ONE proposed option (POST /api/links). True = committed (200, also
// covers the idempotent re-save of an already-saved custom entry); false =
// the error refs now carry the message and NOTHING was copied or listed.
// Stale-text lesson, same as the forms: the branches own the exact wording,
// nothing is shown until a branch actually needs it.
async function saveOption(option) {
  let res;
  try {
    res = await fetch('/api/links', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        short: option.short,
        longUrl: option.longUrl, // the URL THIS option was generated for
        kind: option.kind,
      }),
    });
  } catch {
    // network failure (server not reachable)
    error.value = GENERIC_ERROR;
    errorVisible.value = true;
    return false;
  }

  if (res.status === 200) {
    errorVisible.value = false; // a success hides any error still on screen
    return true;
  }
  if (res.status === 400 || res.status === 409) {
    // The server owns the exact wording; fall back to the local copy if a
    // response ever arrives without a usable message.
    const data = await res.json().catch(() => null);
    const fromServer = data && typeof data.error === 'string' ? data.error : '';
    error.value = fromServer || (res.status === 409 ? TAKEN_MESSAGE : CUSTOM_NAME_MESSAGE);
    errorVisible.value = true;
    return false;
  }
  error.value = GENERIC_ERROR;
  errorVisible.value = true;
  return false;
}

// One-click copy: Clipboard API first (localhost is a secure context),
// textarea + execCommand fallback.
async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the fallback
    }
  }
  return fallbackCopy(text);
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}
</script>

<template>
  <main>
    <header>
      <span class="mark" aria-hidden="true">→</span>
      <div>
        <p class="eyebrow">Link shortener</p>
        <h1>Shorten &amp; share</h1>
      </div>
    </header>
    <p class="tagline">Paste a long URL and get 3 short links to share.</p>

    <!-- the command panel: everything you DO lives in one lifted card -->
    <div class="panel">
      <form @submit="submit">
        <input v-model="url" type="text"
               placeholder="https://example.com/a/very/long/path"
               autocomplete="off" spellcheck="false" autofocus>
        <button type="submit">Shorten</button>
      </form>

      <!-- own <form> per row, so Enter in either field submits only that row -->
      <form class="custom-row" @submit="submitCustom">
        <input v-model="customName" type="text"
               placeholder="your own name, e.g. myproject"
               autocomplete="off" spellcheck="false">
        <button type="submit">Use that name</button>
      </form>

      <p v-if="errorVisible" class="error">{{ error }}</p>
    </div>

    <section v-if="options.length" class="panel">
      <h2>Your short links</h2>
      <p class="hint">
        Copy the one you like — copying is what saves it as a real link.
        Unpicked options are only suggestions.
      </p>
      <ul class="options">
        <li v-for="option in options" :key="option.short">
          <a :href="'/' + option.short">{{ option.full }}</a>
          <span class="kind">{{ option.kind }}</span>
          <button type="button"
                  :class="{ copied: copied[option.short] === 'Copied!' }"
                  @click="copyOption(option)">
            {{ copied[option.short] || 'Copy' }}
          </button>
        </li>
      </ul>
    </section>

    <!-- ticket 3: every live link, read from GET /api/links, newest first;
         ticket 4 adds the per-row expiry controls and the QR button -->
    <section class="your-links panel">
      <h2>Your links</h2>
      <p class="hint">
        Every link this app has made, newest first. Deleting one stops its
        short URL — visitors who open it later see it is no longer active.
        A date stops the link at the end of that day instead, and QR shows a
        code a phone on the same Wi-Fi can scan.
      </p>
      <p v-if="!links.length" class="empty">Nothing here yet — shorten a URL above.</p>
      <ul class="links">
        <li v-for="link in links" :key="link.short">
          <div class="link-row">
            <a :href="'/' + link.short">{{ link.full }}</a>
            <span class="kind">{{ link.kind }}</span>
            <button type="button" class="qr" @click="showQr(link)">QR</button>
            <button type="button" class="delete" @click="removeLink(link)">Delete</button>
          </div>
          <p class="target" :title="link.longUrl">{{ link.longUrl }}</p>
          <p class="when">made {{ link.when }}</p>
          <!-- expiry lives on the ROW only (user decision 2026-12-08): set a
               day — it works all through that day — or clear it again -->
          <div class="expiry-row">
            <input type="date" v-model="expiryDraft[link.short]">
            <button type="button" class="expiry"
                    @click="setExpiry(link, expiryDraft[link.short] || '')">Set</button>
            <button type="button" class="expiry" @click="setExpiry(link, '')">Clear</button>
            <span v-if="link.expiryText" class="expiry-state">{{ link.expiryText }}</span>
          </div>
          <img v-if="qr && qr.short === link.short"
               class="qr-code" :src="qr.dataUrl"
               :alt="'QR code for ' + link.short">
        </li>
      </ul>
    </section>

    <footer>everything lives in data/links.json on this machine</footer>
  </main>
</template>

<style>
/* ---------------------------------------------------------------------------
   THE DESIGN — "quiet tool" direction, chosen with the UX designer 2026-12-08.
   First pass restyled the colors and type; the user asked for a visible jump,
   so the second pass added STRUCTURE: a brand header, a command panel, one
   card per list, a designed empty state, an ambient glow. Template changes
   were wrappers and labels only — every binding and string untouched, and
   the logic never moved. The ideas, so a future reader can keep them:
   - ONE voice per screen: the dark "Shorten" button is the only shout.
     Everything else is a ghost (outline) button, and Delete just whispers red.
   - The short links ARE the product → they wear a monospace font, like the
     little pieces of code they are.
   - Near-white canvas, white cards with hairline borders, no heavy shadows.
   - All colors/sizes are variables up top — change a value once, the app
     changes everywhere. (That also fixes the old drift where five colors
     were typed by hand.)
   --------------------------------------------------------------------------- */
:root {
  --canvas: #fcfcfd;   /* the page: near-white, so white cards feel lifted  */
  --surface: #ffffff;  /* cards and inputs                                   */
  --wash: #f4f4f5;     /* quiet fills: hovers, the link "chips"              */
  --border: #e4e4e7;   /* hairlines everywhere                               */
  --border-strong: #d4d4d8;
  --ink: #18181b;      /* headings + the one dark button                     */
  --body: #3f3f46;     /* ordinary text                                      */
  --muted: #71717a;    /* hints and detail lines                             */
  --faint: #a1a1aa;    /* timestamps, placeholders                           */
  --accent: #4f46e5;   /* links and focus rings — the app's only real color  */
  --accent-ring: rgb(79 70 229 / .18);
  --danger: #dc2626;
  --danger-wash: #fef2f2;
  --danger-border: #fecaca;
  --ok: #166534;       /* the green "Copied!" confirmation                   */
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  color-scheme: light; /* the date picker stays light to match               */
}
body { font-family: system-ui, sans-serif; margin: 0; color: var(--body); -webkit-font-smoothing: antialiased;
  /* ambient indigo glow behind the header — the "alive" feeling, so faint
     you only notice it when it's gone */
  background: radial-gradient(50rem 24rem at 50% -6rem, rgb(79 70 229 / .07), transparent 70%) var(--canvas); }
main { max-width: 40rem; margin: 4rem auto; padding: 0 1.25rem; }

/* brand header: a mark + tiny eyebrow label above the title — the two things
   that make a screen read as "an app" instead of "a form" */
header { display: flex; align-items: center; gap: .8rem; }
.mark { display: grid; place-items: center; width: 2.5rem; height: 2.5rem; border-radius: .65rem; background: var(--ink); color: #fff; font-size: 1.15rem; font-weight: 600; box-shadow: 0 4px 12px -4px rgb(24 24 27 / .4); }
.eyebrow { margin: 0 0 .1rem; font-size: .6875rem; font-weight: 600; text-transform: uppercase; letter-spacing: .14em; color: var(--accent); }
h1 { font-size: 1.5rem; font-weight: 600; letter-spacing: -.02em; color: var(--ink); margin: 0; }
h2 { font-size: 1.05rem; font-weight: 600; letter-spacing: -.01em; color: var(--ink); margin: 0 0 .35rem; }
.tagline { color: var(--muted); font-size: .9375rem; margin: .5rem 0 1.5rem; }
.hint { color: var(--muted); font-size: .875rem; line-height: 1.5; margin: 0 0 1rem; }

/* panels: the structural pass 2026-12-08 — everything lives in lifted cards
   (a command panel, then one panel per list) instead of loose rows floating
   on a page. Soft two-layer shadow: close + tight, far + faint. */
.panel { margin-top: 1.5rem; padding: 1.15rem 1.25rem; background: var(--surface); border: 1px solid var(--border); border-radius: .875rem; box-shadow: 0 1px 2px rgb(0 0 0 / .04), 0 12px 32px -16px rgb(0 0 0 / .12); }
section.panel { margin-top: 1.25rem; }

form { display: flex; gap: .5rem; margin-top: 0; }
/* the custom-name row is a SECONDARY mode: a hairline separates it from the
   main action, so the panel reads "one thing, plus an option" */
form.custom-row { margin-top: .85rem; padding-top: .85rem; border-top: 1px solid var(--border); }

/* inputs: white on the canvas, and a soft indigo ring when focused —
   a keyboard user can ALWAYS see where they are (focus-visible = keyboard
   only, so a plain mouse click stays calm) */
input[type="text"] { flex: 1; padding: .6rem .8rem; font-size: .9375rem; color: var(--ink); background: var(--surface); border: 1px solid var(--border-strong); border-radius: .5rem; }
input[type="text"]::placeholder { color: var(--faint); }
input[type="text"]:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-ring); }

/* buttons: dark = the one action; ghost = everything else (design comment
   at the top). Row buttons are small on purpose — helpers, not events. */
button { padding: .55rem .9rem; font-size: .875rem; font-weight: 500; border: 1px solid transparent; border-radius: .5rem; background: var(--ink); color: #fff; cursor: pointer; transition: background-color .15s ease, border-color .15s ease, color .15s ease; }
button:hover { background: #000; }
button:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--accent-ring); }
form.custom-row button, button.qr, button.expiry { background: transparent; border-color: var(--border-strong); color: var(--body); }
form.custom-row button:hover, button.qr:hover, button.expiry:hover { background: var(--wash); border-color: var(--muted); color: var(--ink); }
button.qr, button.expiry { padding: .3rem .65rem; font-size: .8125rem; }
button.copied, button.copied:hover { background: var(--ok); border-color: transparent; color: #fff; }
/* Delete whispers: plain red text until hovered, then a red wash — a filled
   red button on EVERY row shouted "danger" when most rows are calm. */
button.delete { background: transparent; border-color: transparent; color: var(--danger); }
button.delete:hover { background: var(--danger-wash); border-color: var(--danger-border); }

.error { color: #b91c1c; font-size: .875rem; font-weight: 500; margin: .85rem 0 0; }

/* the empty state is a real state — designed, not an afterthought sentence */
.empty { margin: 0; padding: 1.4rem 1rem; text-align: center; color: var(--muted); font-size: .875rem; border: 1px dashed var(--border-strong); border-radius: .625rem; background: var(--canvas); }

/* rows live INSIDE panels, so they are deliberately recessed instead of
   lifted: a faint canvas-tinted well with a hairline, no shadow of their own
   (the panel carries the lift — two stacked shadows would look muddy) */
.options, .links { list-style: none; margin: 0; padding: 0; }
.options li, .links li { padding: .7rem .9rem; border: 1px solid var(--border); border-radius: .625rem; margin-bottom: .5rem; background: var(--canvas); transition: border-color .15s ease, background-color .15s ease; }
.options li:hover, .links li:hover { border-color: var(--border-strong); background: var(--surface); }
.options li:last-child, .links li:last-child { margin-bottom: 0; }
.options li { display: flex; align-items: center; gap: .75rem; }
.options a, .links a { flex: 1; font-family: var(--mono); font-size: .875rem; color: var(--accent); text-decoration: none; word-break: break-all; }
.options a:hover, .links a:hover { text-decoration: underline; text-underline-offset: 3px; }
.kind { font-size: .6875rem; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; border: 1px solid var(--border); border-radius: 999px; padding: .15rem .5rem; white-space: nowrap; }

/* "Your links" rows (ticket 3): row 1 = short link + kind + delete, then the
   original URL and the "made at" time as quiet detail lines */
.link-row { display: flex; align-items: center; gap: .75rem; }
.links .target { margin: .4rem 0 0; color: var(--muted); font-size: .8125rem; word-break: break-all; }
.links .when { margin: .15rem 0 0; color: var(--faint); font-size: .75rem; }

/* ticket 4 row extras: quiet expiry controls under the link + a QR button */
.expiry-row { display: flex; align-items: center; gap: .5rem; margin-top: .55rem; flex-wrap: wrap; }
.expiry-row input[type="date"] { padding: .3rem .5rem; font-size: .8125rem; border: 1px solid var(--border-strong); border-radius: .4rem; background: var(--surface); color: var(--body); }
.expiry-row input[type="date"]:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-ring); }
.expiry-state { color: var(--muted); font-size: .75rem; }
.qr-code { display: block; margin-top: .65rem; width: 9rem; height: 9rem; padding: .5rem; background: #fff; border: 1px solid var(--border); border-radius: .625rem; box-shadow: 0 1px 2px rgb(0 0 0 / .04); }

/* the honest footer: one faint line about where your data actually lives */
footer { margin: 2.5rem 0 1rem; text-align: center; color: var(--faint); font-size: .75rem; }

/* respect people whose systems ask for less motion */
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
</style>
