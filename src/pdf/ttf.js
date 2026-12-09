/* TrueType parser + glyph subsetter (no dependencies). Only what the PDF engine needs:
   cmap lookup (formats 4 and 12), advance widths, font metrics, and subset() which keeps glyph ids stable (unused glyphs become empty),
   so the PDF can use an Identity CIDToGIDMap and each export embeds only the glyphs it actually uses. */
(() => {
  const CS = globalThis.ChatSaver; const P = (CS.pdf = CS.pdf || {});

  class TTFont {
    constructor(bytes) {
      this.bytes = bytes; const dv = (this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      const sfnt = dv.getUint32(0);
      if (sfnt !== 0x00010000 && sfnt !== 0x74727565) throw new Error('Unsupported font: TrueType outlines required');
      const n = dv.getUint16(4); this.tables = {};
      for (let i = 0; i < n; i++) {
        const o = 12 + i * 16; const tag = String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
        this.tables[tag] = { offset: dv.getUint32(o + 8), length: dv.getUint32(o + 12) };
      }
      for (const t of ['head', 'hhea', 'maxp', 'hmtx', 'loca', 'glyf', 'cmap']) if (!this.tables[t]) throw new Error(`Font is missing the '${t}' table`);
      const head = this.tables.head.offset, hhea = this.tables.hhea.offset;
      this.unitsPerEm = dv.getUint16(head + 18); this.locaLong = dv.getInt16(head + 50) === 1;
      this.bbox = [dv.getInt16(head + 36), dv.getInt16(head + 38), dv.getInt16(head + 40), dv.getInt16(head + 42)];
      this.ascent = dv.getInt16(hhea + 4); this.descent = dv.getInt16(hhea + 6); this.numHMetrics = dv.getUint16(hhea + 34);
      this.numGlyphs = dv.getUint16(this.tables.maxp.offset + 4);
      this.capHeight = this.unitsPerEm * 0.73;
      const os2 = this.tables['OS/2']; if (os2 && os2.length >= 90 && dv.getUint16(os2.offset) >= 2) this.capHeight = dv.getInt16(os2.offset + 88) || this.capHeight;
      const post = this.tables.post; this.italicAngle = post ? dv.getInt32(post.offset + 4) / 65536 : 0;
      this.isFixedPitch = post ? dv.getUint32(post.offset + 12) !== 0 : false;
      this.psName = this._name(6) || 'Font';
      this._cmap = this._findCmap(); this._gidCache = new Map();
    }
    _name(id) {
      const t = this.tables.name; if (!t) return ''; const dv = this.dv, o = t.offset, count = dv.getUint16(o + 2), so = o + dv.getUint16(o + 4);
      for (let i = 0; i < count; i++) {
        const r = o + 6 + i * 12; if (dv.getUint16(r + 6) !== id) continue;
        const plat = dv.getUint16(r), len = dv.getUint16(r + 8), off = so + dv.getUint16(r + 10); let s = '';
        if (plat === 3 || plat === 0) for (let k = 0; k < len; k += 2) s += String.fromCharCode(dv.getUint16(off + k)); else for (let k = 0; k < len; k++) s += String.fromCharCode(this.bytes[off + k]);
        return s.replace(/[^A-Za-z0-9-]/g, '');
      }
      return '';
    }
    _findCmap() {
      const dv = this.dv, cm = this.tables.cmap.offset, n = dv.getUint16(cm + 2); let best = null, bestScore = -1;
      for (let i = 0; i < n; i++) {
        const plat = dv.getUint16(cm + 4 + i * 8), enc = dv.getUint16(cm + 6 + i * 8), off = cm + dv.getUint32(cm + 8 + i * 8), fmt = dv.getUint16(off);
        const score = fmt === 12 && plat === 3 && enc === 10 ? 4 : fmt === 12 && plat === 0 ? 3 : fmt === 4 && plat === 3 && enc === 1 ? 2 : fmt === 4 && plat === 0 ? 1 : -1;
        if (score > bestScore) { bestScore = score; best = { off, fmt }; }
      }
      if (!best) throw new Error('Font has no usable Unicode cmap'); return best;
    }
    /** Glyph id for a code point, 0 when the font has no glyph for it. */
    gid(cp) {
      let g = this._gidCache.get(cp); if (g !== undefined) return g; g = 0;
      const dv = this.dv, { off, fmt } = this._cmap;
      if (fmt === 12) {
        let lo = 0, hi = dv.getUint32(off + 12) - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1, r = off + 16 + mid * 12, s = dv.getUint32(r), e = dv.getUint32(r + 4);
          if (cp < s) hi = mid - 1; else if (cp > e) lo = mid + 1; else { g = dv.getUint32(r + 8) + (cp - s); break; } }
      } else if (cp <= 0xFFFF) {
        const segs = dv.getUint16(off + 6) / 2, endO = off + 14, startO = endO + segs * 2 + 2, deltaO = startO + segs * 2, rangeO = deltaO + segs * 2;
        let lo = 0, hi = segs - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1, e = dv.getUint16(endO + mid * 2);
          if (cp > e) lo = mid + 1; else { const s = dv.getUint16(startO + mid * 2);
            if (cp >= s) { const delta = dv.getInt16(deltaO + mid * 2), ro = dv.getUint16(rangeO + mid * 2);
              if (ro === 0) g = (cp + delta) & 0xFFFF; else { const v = dv.getUint16(rangeO + mid * 2 + ro + (cp - s) * 2); g = v ? (v + delta) & 0xFFFF : 0; } break; }
            hi = mid - 1; } }
      }
      this._gidCache.set(cp, g); return g;
    }
    /** Advance width of a glyph in font units. */
    advanceUnits(gid) { const t = this.tables.hmtx.offset; return this.dv.getUint16(t + Math.min(gid, this.numHMetrics - 1) * 4); }
    _glyphRange(g) {
      const loca = this.tables.loca.offset, glyf = this.tables.glyf.offset;
      const a = this.locaLong ? this.dv.getUint32(loca + g * 4) : this.dv.getUint16(loca + g * 2) * 2;
      const b = this.locaLong ? this.dv.getUint32(loca + g * 4 + 4) : this.dv.getUint16(loca + g * 2 + 2) * 2;
      return [glyf + a, glyf + b];
    }
    _components(g) {
      const [s, e] = this._glyphRange(g); if (e - s < 10 || this.dv.getInt16(s) >= 0) return [];
      const out = []; let o = s + 10, flags;
      do { flags = this.dv.getUint16(o); out.push(this.dv.getUint16(o + 2)); o += 4 + (flags & 1 ? 4 : 2); if (flags & 8) o += 2; else if (flags & 0x40) o += 4; else if (flags & 0x80) o += 8; } while (flags & 0x20);
      return out;
    }
    /** Returns a valid TrueType file containing only the glyphs in `gids` (plus .notdef and composite parts). Glyph ids are unchanged. */
    subset(gids) {
      const keep = new Set([0, ...gids]); const stack = [...keep];
      while (stack.length) for (const c of this._components(stack.pop())) if (!keep.has(c)) { keep.add(c); stack.push(c); }
      const parts = [], loca = new Uint32Array(this.numGlyphs + 1); let off = 0;
      for (let g = 0; g < this.numGlyphs; g++) {
        loca[g] = off; if (!keep.has(g)) continue; const [s, e] = this._glyphRange(g); if (e <= s) continue;
        parts.push(this.bytes.subarray(s, e)); off += e - s; const pad = (4 - (off % 4)) % 4; if (pad) { parts.push(new Uint8Array(pad)); off += pad; }
      }
      loca[this.numGlyphs] = off; const glyf = new Uint8Array(off); let p = 0; for (const part of parts) { glyf.set(part, p); p += part.length; }
      const copy = tag => { const t = this.tables[tag]; return t ? this.bytes.slice(t.offset, t.offset + t.length) : null; };
      const head = copy('head'); head[8] = head[9] = head[10] = head[11] = 0; head[50] = 0; head[51] = 1;      // checkSumAdjustment cleared, long loca
      const locaBytes = new Uint8Array(loca.buffer.slice(0)); const lv = new DataView(locaBytes.buffer); for (let i = 0; i <= this.numGlyphs; i++) lv.setUint32(i * 4, loca[i]);
      const tables = { glyf, head, hhea: copy('hhea'), hmtx: copy('hmtx'), loca: locaBytes, maxp: copy('maxp') };
      for (const t of ['cvt ', 'fpgm', 'prep']) { const c = copy(t); if (c) tables[t] = c; }
      return assemble(tables);
    }
  }

  function checksum(b) { let sum = 0; const n = b.length; for (let i = 0; i < n; i += 4) sum = (sum + (((b[i] << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0)) >>> 0)) >>> 0; return sum; }
  function assemble(tables) {
    const tags = Object.keys(tables).sort(); const n = tags.length; let pow = 1, sel = 0; while (pow * 2 <= n) { pow *= 2; sel++; }
    const searchRange = pow * 16; let size = 12 + n * 16; const padded = {};
    for (const t of tags) { const len = tables[t].length; padded[t] = (len + 3) & ~3; size += padded[t]; }
    const out = new Uint8Array(size), dv = new DataView(out.buffer); dv.setUint32(0, 0x00010000); dv.setUint16(4, n); dv.setUint16(6, searchRange); dv.setUint16(8, sel); dv.setUint16(10, n * 16 - searchRange);
    let pos = 12 + n * 16;
    tags.forEach((t, i) => { const d = 12 + i * 16; for (let k = 0; k < 4; k++) out[d + k] = t.charCodeAt(k);
      out.set(tables[t], pos); dv.setUint32(d + 4, checksum(out.subarray(pos, pos + padded[t]))); dv.setUint32(d + 8, pos); dv.setUint32(d + 12, tables[t].length); pos += padded[t]; });
    return out;
  }
  P.TTFont = TTFont;
})();
