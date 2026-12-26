// Copies the third-party libraries the extension ships into extension/vendor.
// To update one, change its version in package.json, then run
// `npm install && npm run vendor`.
import { copyFileSync } from "node:fs";

const FILES = {
    // The legacy build also covers browsers a few versions behind.
    "pdfjs-dist/legacy/build/pdf.min.mjs": "pdf.min.mjs",
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs": "pdf.worker.min.mjs",
    "mammoth/mammoth.browser.min.js": "mammoth.browser.min.js"
};

for (const [source, target] of Object.entries(FILES)) {
    copyFileSync(`node_modules/${source}`, `extension/vendor/${target}`);
    console.log(`extension/vendor/${target}`);
}
