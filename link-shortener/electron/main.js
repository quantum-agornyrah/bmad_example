'use strict';

const path = require('node:path');
const { app, BrowserWindow, dialog } = require('electron');
const { createServer, loadStore, DATA_FILE } = require(path.join(__dirname, '..', 'server.js'));

// One origin: the server serves the built UI and the API, and this window
// loads that same local URL. No preload script, no node integration — the
// page is a plain web app that talks to the API with fetch.
const PORT = 3000;
let server = null;

app.whenReady().then(async () => {
  server = createServer({ store: loadStore(), file: DATA_FILE });
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
      server.listen(PORT, '0.0.0.0');
    });
  } catch (err) {
    const message =
      err && err.code === 'EADDRINUSE'
        ? `Port ${PORT} is already in use. Close the other app (or the running server) and try again.`
        : `Could not start the link server: ${(err && err.message) || err}`;
    dialog.showErrorBox('Link Shortener', message);
    app.quit();
    return;
  }

  const win = new BrowserWindow({
    width: 960,
    height: 720,
    title: 'Link Shortener',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.loadURL(`http://localhost:${PORT}`);
});

// Single-window app: closing the window quits, which closes the server too.
app.on('window-all-closed', () => app.quit());

app.on('will-quit', () => {
  if (server) server.close();
});
