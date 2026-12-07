'use strict';

// Vite config for the link-shortener UI. Only plugin: Vue single-file
// components. The build lands in dist/, which server.js serves from the same
// origin as the API (see server.js).
//
// Note: defineConfig from 'vite' is a type-only helper, so we export the
// plain options object — this keeps the config loadable as CommonJS.
const vue = require('@vitejs/plugin-vue');

module.exports = {
  plugins: [vue()],
};
