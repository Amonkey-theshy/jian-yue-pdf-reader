/* S22PDF stored GB2312 strings in single-byte TrueType fonts. Correct only
 * that producer's unembedded Chinese fonts; embedded fonts remain untouched. */
(function () {
  async function repairLegacyChineseFonts(bytes) {
    const header = new TextDecoder('latin1').decode(bytes);
    if (!header.includes('S22PDF')) return { bytes, repaired: 0 };
    const { PDFDocument, PDFName, PDFDict } = PDFLib;
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    let repaired = 0;
    for (const [, font] of doc.context.enumerateIndirectObjects()) {
      if (!(font instanceof PDFDict) || font.get(PDFName.of('Subtype'))?.toString() !== '/TrueType') continue;
      if (font.get(PDFName.of('Encoding'))?.toString() !== '/WinAnsiEncoding') continue;
      const base = font.get(PDFName.of('BaseFont'))?.toString() || '';
      const raw = base.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      const name = new TextDecoder('gbk').decode(Uint8Array.from(raw, c => c.charCodeAt(0)));
      if (!/宋|黑体|楷体/.test(name)) continue;
      const descriptor = doc.context.lookup(font.get(PDFName.of('FontDescriptor')));
      if (descriptor instanceof PDFDict && ['FontFile','FontFile2','FontFile3'].some(k => descriptor.has(PDFName.of(k)))) continue;
      const cidFont = doc.context.obj({
        Type: 'Font', Subtype: 'CIDFontType0', BaseFont: 'STSong-Light',
        CIDSystemInfo: { Registry: PDFLib.PDFString.of('Adobe'), Ordering: PDFLib.PDFString.of('GB1'), Supplement: 4 },
        DW: 1000,
        FontDescriptor: { Type: 'FontDescriptor', FontName: 'STSong-Light', Flags: 6,
          FontBBox: [0,-200,1000,1000], Ascent: 880, Descent: -120,
          CapHeight: 880, ItalicAngle: 0, StemV: 80 }
      });
      // GBK-EUC-H maps one-byte ASCII to CIDs 814 onward.
      const widths = [];
      for (let i = 0; i < 95; i++) widths.push(500);
      cidFont.set(PDFName.of('W'), doc.context.obj([814, widths]));
      font.set(PDFName.of('Subtype'), PDFName.of('Type0'));
      font.set(PDFName.of('BaseFont'), PDFName.of('STSong-Light'));
      font.set(PDFName.of('Encoding'), PDFName.of('GBK-EUC-H'));
      font.set(PDFName.of('DescendantFonts'), doc.context.obj([doc.context.register(cidFont)]));
      for (const key of ['FirstChar','LastChar','Widths','FontDescriptor']) font.delete(PDFName.of(key));
      repaired++;
    }
    return { bytes: repaired ? await doc.save({ useObjectStreams: false }) : bytes, repaired };
  }
  window.repairLegacyChineseFonts = repairLegacyChineseFonts;
})();
