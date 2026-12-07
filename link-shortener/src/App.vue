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
//   GET /api/links     → 200 {"links": [{short, longUrl, created, kind}…]}
//                        every LIVE link, newest first (the "Your links" list)
//   DELETE /api/links/<short>
//     → 200 {"deleted": "<short>"} — the link stops redirecting; its visitors
//       then get a server-made "this link is no longer active" page (410)
//     → 404 {"error": "no such link"} — unknown or already deleted
//   opening http://localhost:3000/<short> redirects to the long URL (302).
import { onMounted, reactive, ref } from 'vue';

// Must match INVALID_MESSAGE / TAKEN_MESSAGE / CUSTOM_NAME_MESSAGE /
// NO_SUCH_LINK_MESSAGE in server.js exactly — these strings are part of the
// acceptance criteria; change them together. The handlers normally show the
// server's own message; these copies are the up-front guard against stale
// text. (The server's 410 page wording — "this link is no longer active" —
// lives only in server.js: the server renders that page itself.)
const INVALID_MESSAGE = "that doesn't look like a valid URL";
const TAKEN_MESSAGE = 'that short name is already taken — please try another';
const CUSTOM_NAME_MESSAGE = 'use 2-30 lowercase letters, numbers, or dashes for that name';
const NO_SUCH_LINK_MESSAGE = 'no such link';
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

// Refresh the "Your links" list from the server. A failed load (e.g. the
// server is mid-restart) simply keeps the list we already show — the forms
// surface their own errors, so no error refs here.
async function loadLinks() {
  try {
    const res = await fetch('/api/links');
    const data = await res.json().catch(() => null);
    if (res.status === 200 && data && Array.isArray(data.links)) {
      links.value = data.links.map((link) => ({
        ...link,
        full: location.origin + '/' + link.short,
        // human-readable "made at", e.g. '12/7/2026, 3:33:44 PM'
        when: new Date(link.created).toLocaleString(),
      }));
    }
  } catch {
    // server not reachable — keep the current list
  }
}

// The app opens with the list already visible, not only after a create.
onMounted(loadLinks);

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
    <h1>Shorten &amp; share</h1>
    <p class="hint">Paste a long URL and get 3 short links to share.</p>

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

    <section v-if="options.length">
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

    <!-- ticket 3: every live link, read from GET /api/links, newest first -->
    <section class="your-links">
      <h2>Your links</h2>
      <p class="hint">
        Every link this app has made, newest first. Deleting one stops its
        short URL — visitors who open it later see it is no longer active.
      </p>
      <p v-if="!links.length" class="hint">Nothing here yet — shorten a URL above.</p>
      <ul class="links">
        <li v-for="link in links" :key="link.short">
          <div class="link-row">
            <a :href="'/' + link.short">{{ link.full }}</a>
            <span class="kind">{{ link.kind }}</span>
            <button type="button" class="delete" @click="removeLink(link)">Delete</button>
          </div>
          <p class="target" :title="link.longUrl">{{ link.longUrl }}</p>
          <p class="when">made {{ link.when }}</p>
        </li>
      </ul>
    </section>
  </main>
</template>

<style>
body { font-family: system-ui, sans-serif; margin: 0; background: #fafafa; color: #222; }
main { max-width: 40rem; margin: 3rem auto; padding: 0 1rem; }
h1 { font-size: 1.6rem; }
form { display: flex; gap: .5rem; }
form.custom-row { margin-top: .5rem; }
input[type="text"] { flex: 1; padding: .6rem .75rem; font-size: 1rem; border: 1px solid #ccc; border-radius: .5rem; }
button { padding: .6rem 1rem; font-size: 1rem; border: 1px solid transparent; border-radius: .5rem; background: #2563eb; color: #fff; cursor: pointer; }
button:hover { background: #1d4ed8; }
button.copied { background: #16a34a; }
.error { color: #b91c1c; margin: .75rem 0 0; }
.hint { color: #666; font-size: .9rem; }
section { margin-top: 1.5rem; }
.options { list-style: none; margin: 0; padding: 0; }
.options li { display: flex; align-items: center; gap: .75rem; padding: .6rem .75rem; border: 1px solid #e5e5e5; border-radius: .5rem; margin-bottom: .5rem; background: #fff; }
.options a { flex: 1; color: #2563eb; text-decoration: none; word-break: break-all; }
.options a:hover { text-decoration: underline; }
.kind { font-size: .75rem; color: #888; text-transform: uppercase; letter-spacing: .05em; }
/* "Your links" rows (ticket 3): row 1 = short link + kind + delete, then the
   original URL and the "made at" time as quiet detail lines */
.links { list-style: none; margin: 0; padding: 0; }
.links li { padding: .6rem .75rem; border: 1px solid #e5e5e5; border-radius: .5rem; margin-bottom: .5rem; background: #fff; }
.link-row { display: flex; align-items: center; gap: .75rem; }
.links a { flex: 1; color: #2563eb; text-decoration: none; word-break: break-all; }
.links a:hover { text-decoration: underline; }
.links .target { margin: .35rem 0 0; color: #666; font-size: .85rem; word-break: break-all; }
.links .when { margin: .15rem 0 0; color: #888; font-size: .8rem; }
button.delete { background: #b91c1c; }
button.delete:hover { background: #991b1b; }
</style>
