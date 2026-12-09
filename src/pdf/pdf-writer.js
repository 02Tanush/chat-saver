/* Minimal PDF 1.7 writer: objects, Flate-compressed streams, xref, trailer; plus PDFFont (embedded TrueType subset as a Type0/CIDFontType2 font
   with a ToUnicode map, which is what makes the exported text selectable, searchable and copyable). No dependencies. */
(() => {
  const CS = globalThis.ChatSaver; const P = (CS.pdf = CS.pdf || {});
  const enc = new TextEncoder();
  const num = n => { const s = (Math.round(n * 100) / 100).toString(); return s === '-0' ? '0' : s; };

  async function deflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
  /** Text string for the Info dictionary: UTF-16BE with BOM, hex encoded (safe for any character). */
  function textString(s) { let h = 'FEFF'; for (const ch of String(s)) { const cp = ch.codePointAt(0); if (cp > 0xFFFF) { const c = cp - 0x10000; h += hex(0xD800 + (c >> 10), 4) + hex(0xDC00 + (c & 0x3FF), 4); } else h += hex(cp, 4); } return `<${h}>`; }
  /** ASCII-only URI string literal. */
  function uriString(u) { return '(' + String(u).replace(/[^\x21-\x7E]/g, c => encodeURIComponent(c)).replace(/[\\()]/g, '\\$&') + ')'; }
  function pdfDate(d = new Date()) { const p = (n, w = 2) => String(n).padStart(w, '0'); return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`; }

  class PDFDocument {
    constructor() { this.objs = [null]; }
    alloc() { this.objs.push(null); return this.objs.length - 1; }
    set(id, body) { this.objs[id] = body; }
    add(body) { const id = this.alloc(); this.set(id, body); return id; }
    async addStream(dict, data, compress = true) {
      let d = data, f = ''; if (compress) { d = await deflate(data); f = '/Filter /FlateDecode '; }
      return this.add({ dict: `<< ${dict} ${f}/Length ${d.length} >>`, stream: d });
    }
    build(rootId, infoId) {
      const chunks = [], offsets = []; let pos = 0; const push = c => { chunks.push(c); pos += c.length; };
      push(enc.encode('%PDF-1.7\n')); push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
      for (let id = 1; id < this.objs.length; id++) {
        const b = this.objs[id]; if (b == null) throw new Error(`PDF object ${id} was never set`); offsets[id] = pos;
        if (typeof b === 'string') push(enc.encode(`${id} 0 obj\n${b}\nendobj\n`));
        else { push(enc.encode(`${id} 0 obj\n${b.dict}\nstream\n`)); push(b.stream); push(enc.encode('\nendstream\nendobj\n')); }
      }
      const xref = pos; let x = `xref\n0 ${this.objs.length}\n0000000000 65535 f \n`;
      for (let id = 1; id < this.objs.length; id++) x += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
      const rnd = Array.from({ length: 16 }, () => hex(Math.floor(Math.random() * 256), 2)).join('');
      x += `trailer\n<< /Size ${this.objs.length} /Root ${rootId} 0 R${infoId ? ` /Info ${infoId} 0 R` : ''} /ID [<${rnd}> <${rnd}>] >>\nstartxref\n${xref}\n%%EOF\n`; push(enc.encode(x));
      const out = new Uint8Array(pos); let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; } return out;
    }
  }

  const STRIP = /[\u200B-\u200D\u2060\uFEFF\uFE00-\uFE0F\u00AD]/g;
  /** Wraps one TrueType font. Tracks the glyphs actually drawn so only those are embedded. */
  class PDFFont {
    constructor(ttf, resName, onMissing) { this.ttf = ttf; this.res = resName; this.used = new Map(); this.wcache = new Map(); this.onMissing = onMissing; this.fallbackGid = ttf.gid(0xFFFD) || ttf.gid(0x3F) || 0; }
    static clean(text) { return String(text).replace(STRIP, '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ''); }
    _map(cp) { if (cp === 0xA0 || cp === 0x2009 || cp === 0x202F || cp === 0x2007) cp = 0x20; if (cp === 0x2011) cp = 0x2D; return cp; }
    _glyph(cp, record) { cp = this._map(cp); let g = this.ttf.gid(cp); if (g) return [g, cp]; if (record && this.onMissing) this.onMissing(cp); return [this.fallbackGid, 0xFFFD]; }
    /** Advance width of one code point as a fraction of the font size. */
    adv(cp) { let w = this.wcache.get(cp); if (w === undefined) { const [g] = this._glyph(cp); w = this.ttf.advanceUnits(g) / this.ttf.unitsPerEm; this.wcache.set(cp, w); } return w; }
    measure(text, size) { let w = 0; for (const ch of text) w += this.adv(ch.codePointAt(0)); return w * size; }
    /** Hex string of glyph ids; records usage for subsetting and the ToUnicode map. */
    encode(text) { let h = ''; for (const ch of text) { const [g, cp] = this._glyph(ch.codePointAt(0), true); if (!this.used.has(g)) this.used.set(g, cp); h += hex(g, 4); } return h; }
    async embed(doc) {
      const t = this.ttf, upm = t.unitsPerEm, k = 1000 / upm, tag = this.tag || (this.tag = Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join(''));
      const base = `${tag}+${t.psName}`; const gids = [...this.used.keys()].sort((a, b) => a - b);
      const program = t.subset(gids); const file = await doc.addStream(`/Length1 ${program.length}`, program);
      const flags = 32 | (t.isFixedPitch ? 1 : 0) | (t.italicAngle ? 64 : 0);
      const desc = doc.add(`<< /Type /FontDescriptor /FontName /${base} /Flags ${flags} /FontBBox [${t.bbox.map(v => Math.round(v * k)).join(' ')}] /ItalicAngle ${num(t.italicAngle)} /Ascent ${Math.round(t.ascent * k)} /Descent ${Math.round(t.descent * k)} /CapHeight ${Math.round(t.capHeight * k)} /StemV 80 /FontFile2 ${file} 0 R >>`);
      const W = gids.map(g => `${g} [${Math.round(t.advanceUnits(g) * k)}]`).join(' ');
      const cid = doc.add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${W}] >>`);
      let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
      const entries = gids.map(g => { const cp = this.used.get(g); let u; if (cp > 0xFFFF) { const c = cp - 0x10000; u = hex(0xD800 + (c >> 10), 4) + hex(0xDC00 + (c & 0x3FF), 4); } else u = hex(cp, 4); return `<${hex(g, 4)}> <${u}>`; });
      for (let i = 0; i < entries.length; i += 100) { const part = entries.slice(i, i + 100); cmap += `${part.length} beginbfchar\n${part.join('\n')}\nendbfchar\n`; }
      cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
      const tu = await doc.addStream('', enc.encode(cmap));
      return doc.add(`<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${tu} 0 R >>`);
    }
  }
  P.PDFDocument = PDFDocument; P.PDFFont = PDFFont; P.num = num; P.textString = textString; P.uriString = uriString; P.pdfDate = pdfDate;
})();
