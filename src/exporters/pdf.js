/* PDF exporter: conversation model -> real, structured PDF (selectable text, real tables, embedded fonts). Engine lives in src/pdf/. */
(() => {
  const CS = globalThis.ChatSaver; CS.exporters = CS.exporters || {}; const P = CS.pdf;
  const FILES = { sans: 'DejaVuSans.ttf', sansB: 'DejaVuSans-Bold.ttf', sansI: 'DejaVuSans-Oblique.ttf', sansBI: 'DejaVuSans-BoldOblique.ttf', mono: 'DejaVuSansMono.ttf', monoB: 'DejaVuSansMono-Bold.ttf' };
  const parsed = new Map();                                                         // parsed fonts are cached; per-export usage tracking lives in PDFFont
  async function loadFonts(loader) {
    const out = {};
    for (const [k, file] of Object.entries(FILES)) {
      if (!parsed.has(file)) { const data = await loader(file); parsed.set(file, new P.TTFont(data instanceof Uint8Array ? data : new Uint8Array(data))); }
      out[k] = parsed.get(file);
    }
    return out;
  }
  const hexName = cp => 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
  CS.exporters.pdf = {
    id: 'pdf', ext: 'pdf', mime: 'application/pdf', implemented: true,
    async build(conv, opts = {}) {
      const loader = opts.fontLoader || P.fontLoader; if (!loader) throw new Error('PDF fonts are not available.');
      const fonts = await loadFonts(loader);
      const r = await P.buildPDF(conv, { fonts, pageSize: opts.pageSize || 'A4', onProgress: opts.onProgress, isCancelled: opts.isCancelled });
      const warnings = []; const n = [...r.missing.values()].reduce((a, b) => a + b, 0);
      if (n) warnings.push(`${n} character${n === 1 ? '' : 's'} the PDF fonts cannot draw (for example emoji, CJK or complex scripts) ${n === 1 ? 'was' : 'were'} shown as �. The Markdown export keeps them.`);
      return { bytes: r.bytes, mime: this.mime, ext: this.ext, warnings, pageCount: r.pageCount, missing: r.missing };
    }
  };
})();
