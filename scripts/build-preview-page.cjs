// Generate a constant local page. Media URLs are only supplied via IPC at runtime.
const path = require('node:path');
const fs = require('node:fs');
const { createPreviewDocument } = require('../dist-electron/preview_document.js');
fs.writeFileSync(path.resolve(__dirname, '../dist-electron/preview.html'), createPreviewDocument(), 'utf8');
