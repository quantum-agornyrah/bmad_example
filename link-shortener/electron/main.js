'use strict';

// ===========================================================================
// Electron main process — the desktop shell. Deliberately ~50 lines:
// its whole job is lifecycle glue around the engine in ../server.js.
//
// The flow, start to finish:
//   Electron is ready → start the HTTP server (port 3000) → open a window
//   pointed at http://localhost:3000 → the window shows the app.
//   Close the window → quit → release the port.
//
// Because the window loads the server's URL (not a local file), the window
// is just one more client of the same origin — what you see in the app is
// byte-for-byte what a second browser on your network gets.
// ===========================================================================

const path = require('node:path');
const { app, BrowserWindow, dialog } = require('electron');
// The engine lives one level up. Joining through __dirname keeps this working
// no matter which folder Electron happens to be launched from.
const { createServer, loadStore, DATA_FILE } = require(path.join(__dirname, '..', 'server.js'));

const PORT = 3000; // fixed, so short links are predictable: http://localhost:3000/<short>
let server = null; // the running HTTP server (also used for cleanup on quit)

function createWindow() {
  // Create the browser window.
  const win = new BrowserWindow({
    width: 900,
    height: 700,
    title: 'Link Shortener',
    webPreferences: {
      // These two are the safe defaults, written out loud for clarity:
      // the page gets NO direct Node access, and the world inside the page
      // is isolated from Electron internals.
      nodeIntegration: false,
      contextIsolation: true,
      // ...and no preload script ON PURPOSE: the page is a plain web app
      // that talks to the server with fetch, exactly like any visitor's
      // browser does. One code path for you and for everyone else — so
      // there is nothing for a preload/IPC bridge to add.
    },
  });
  // Load from the server, not from a file:// path — same origin as the API,
  // no CORS, and the window doubles as proof the server really serves the UI.
  win.loadURL(`http://localhost:${PORT}`);
}

// Electron isn't ready to create windows until this promise resolves —
// everything happens inside it.
app.whenReady().then(async () => {
  // Start the server BEFORE the window: when the window loads its URL,
  // there must already be something listening on the other side.
  server = createServer({ store: loadStore(), file: DATA_FILE });
  try {
    // listen() is asynchronous — wrap the two possible outcomes in a promise:
    // 'listening' = port bound successfully; 'error' = it failed (usually
    // EADDRINUSE: the app, or a stray `node server.js`, is already running).
    await new Promise((resolve, reject) => {
      server.once('listening', resolve); // once = handle it a single time
      server.once('error', reject);
      server.listen(PORT, '0.0.0.0'); // 0.0.0.0 = also reachable from the LAN
    });
  } catch (err) {
    // No server → no app. Tell the human plainly and stop, instead of
    // opening a window that could only ever show errors.
    const message =
      err && err.code === 'EADDRINUSE'
        ? `Port ${PORT} is already in use. Close the other app (or the running server) and try again.`
        : `Could not start the link server: ${(err && err.message) || err}`;
    dialog.showErrorBox('Link Shortener', message);
    app.quit();
    return;
  }

  createWindow();
});

// Single-window app: closing the window quits the app — and the server goes
// with it. (On macOS apps conventionally stay alive with no window; here the
// server is the app's whole purpose, so "window closed = links off" is the
// honest behavior.)
app.on('window-all-closed', () => app.quit());

// Final step before the process dies: close the HTTP server so the port is
// released immediately — otherwise a quick relaunch would hit EADDRINUSE.
app.on('will-quit', () => {
  if (server) server.close();
});
