<script setup>
// The whole UI. It talks to the backend with ONE plain web request — no IPC,
// no Node in this file — because the server (link-shortener/server.js) both
// serves this page and answers the API from the same origin:
//   POST /api/shorten  {"url": "<long url>", "custom"?: "<your own name>"}
//     → 200 {"longUrl", "options": [{short, kind} ×3]}  — no custom asked for
//     → 200 {"longUrl", "custom": {short, kind}}        — custom name accepted
//     → 400 {"error": …} invalid URL or malformed custom name
//     → 409 {"error": …} that custom name is already taken
//   opening http://localhost:3000/<short> redirects to the long URL (302).
import { reactive, ref } from 'vue';

// Must match INVALID_MESSAGE / TAKEN_MESSAGE / CUSTOM_NAME_MESSAGE in
// server.js exactly — all three strings are part of the acceptance criteria;
// change them together. The handlers normally show the server's own message;
// these copies are the up-front guard against stale text.
const INVALID_MESSAGE = "that doesn't look like a valid URL";
const TAKEN_MESSAGE = 'that short name is already taken — please try another';
const CUSTOM_NAME_MESSAGE = 'use 2-30 lowercase letters, numbers, or dashes for that name';
const GENERIC_ERROR = 'Something went wrong. Please try again.';

const url = ref('');
const customName = ref('');
const error = ref('');
const errorVisible = ref(false);
const options = ref([]);
// short name → 'Copied!' / 'Copy failed', cleared after 2s
const copied = reactive({});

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
  }));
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
  };
  // Newest first, and never twice: drop any older entry with the same name.
  options.value = [option, ...options.value.filter((o) => o.short !== option.short)];
  customName.value = '';
}

async function copyOption(option) {
  const ok = await copyText(option.full);
  copied[option.short] = ok ? 'Copied!' : 'Copy failed';
  setTimeout(() => {
    delete copied[option.short];
  }, 2000);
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
      <p class="hint">Every option is a real link — pick the one you like and copy it.</p>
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
</style>
