'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
global.window = global;
global.PDFLib = require('../vendor/pdf-lib.min.js');
require('../legacy-fonts.js');
require('../vendor/pdf-resources.js');
class LocalCMapReader {
  async fetch({ name }) {
    return { cMapData: new Uint8Array(Buffer.from(PDF_LOCAL_RESOURCES[name + '.bcmap'], 'base64')), compressionType: 1 };
  }
}
class LocalStandardFonts {
  async fetch({ filename }) { return new Uint8Array(Buffer.from(PDF_LOCAL_RESOURCES[filename], 'base64')); }
}
const pdfjs = require('../vendor/pdf.min.js');
pdfjs.GlobalWorkerOptions.workerSrc = path.resolve(__dirname, '../vendor/pdf.worker.min.js');
(async () => {
  if (!process.argv[2]) throw new Error('Usage: node scripts/verify-pdf.cjs <input.pdf>');
  const bytes = new Uint8Array(fs.readFileSync(process.argv[2]));
  const repaired = await repairLegacyChineseFonts(bytes);
  const doc = await pdfjs.getDocument({ data: repaired.bytes,
    CMapReaderFactory: LocalCMapReader, StandardFontDataFactory: LocalStandardFonts,
    useWorkerFetch: false, cMapPacked: true, isEvalSupported: false }).promise;
  let characters = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const text = (await page.getTextContent()).items.map(item => item.str).join('');
    assert.ok(!text.includes('\uFFFD'), `Invalid character on page ${n}`);
    characters += text.length;
  }
  console.log(`PASS: ${doc.numPages} pages, ${characters} characters, ${repaired.repaired} legacy fonts repaired.`);
  await doc.destroy();
})().catch(error => { console.error(error.message); process.exitCode = 1; });
