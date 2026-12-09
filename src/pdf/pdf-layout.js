/* PDF layout engine: turns the conversation model (structured blocks, never screenshots) into paginated PDF pages with real text.
   Handles inline styles + links, headings, nested lists, quotes, code blocks that wrap and continue across pages, and tables with
   auto-sized columns, repeated header rows and row splitting. Pure JS, async with periodic yielding so the browser never freezes. */
(() => {
  const CS = globalThis.ChatSaver; const P = CS.pdf; const { PDFDocument, PDFFont, num } = P;
  const enc = new TextEncoder();
  const PAGE = { A4: [595.28, 841.89], Letter: [612, 792] };
  const COL = { text: '#1F2937', muted: '#6B7280', quoteText: '#4B5563', link: '#1D4ED8', code: '#111827', inlineBg: '#EDF0F5', codeBg: '#F6F7F9', codeHead: '#E9ECF1', codeBorder: '#D9DDE5',
    tableBorder: '#C5CBD6', tableHead: '#EEF1F6', quoteBar: '#C3CAD6', user: '#2563EB', userTint: '#E4EDFE', bot: '#0F7B5F', botTint: '#DDF3EB', title: '#111827', warnBg: '#FFF7E6', warnLine: '#E0A21B', warnText: '#7A4B00', rule: '#D5DAE3' };
  const LH = 1.45;                                   // line-height factor
  const rgbCache = new Map();
  const rgb = h => { let v = rgbCache.get(h); if (!v) { const n = parseInt(h.slice(1), 16); v = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(x => (x / 255).toFixed(3)).join(' '); rgbCache.set(h, v); } return v; };
  const SAFE_URL = /^(https?:|mailto:)/i;
  const cancelled = () => Object.assign(new Error('Export cancelled'), { code: 'CANCELLED' });

  class Renderer {
    /** fonts: { sans, sansB, sansI, sansBI, mono, monoB } PDFFont instances */
    constructor({ fonts, pageSize = 'A4', title = '', onProgress, isCancelled }) {
      this.F = fonts; [this.W, this.H] = PAGE[pageSize] || PAGE.A4; this.mL = 52; this.mR = 52; this.mT = 56; this.mB = 64; this.title = title;
      this.contentW = this.W - this.mL - this.mR; this.contentBottom = this.H - this.mB; this.pageH = this.contentBottom - this.mT;
      this.onProgress = onProgress; this.isCancelled = isCancelled; this.pages = []; this.decos = []; this.ticks = 0; this.missing = new Map();
      const t = fonts.sans.ttf; this.ASC = t.ascent / t.unitsPerEm; this.DESC = -t.descent / t.unitsPerEm; this.newPage();
    }
    // ---- pages and decorations ------------------------------------------------------------------------------------------
    newPage() { this.page = { bg: [], fg: [], links: [] }; this.pages.push(this.page); this.y = this.mT; }
    atTop() { return this.y <= this.mT + 0.5; }
    ensure(h) { if (this.y + h > this.contentBottom) { this.breakPage(); return true; } return false; }
    breakPage() {
      for (const d of this.decos) this.flushDeco(d, this.y + (d.padBottom || 0));
      this.newPage(); for (const d of this.decos) { d.top = this.y; if (d.contPad) this.y += d.contPad; }
    }
    pushDeco(d) { d.top = this.y; this.decos.push(d); return d; }
    popDeco(d) { this.flushDeco(d, this.y); this.decos.splice(this.decos.indexOf(d), 1); }
    flushDeco(d, bottom) {
      const h = bottom - d.top; if (h <= 0.5) return;
      if (d.type === 'bar') this.fillRect(d.x, d.top, d.w, h, d.color);
      else { this.fillRect(d.x, d.top, d.w, h, d.fill); this.strokeRect(d.x, d.top, d.w, h, d.stroke, 0.6); }
    }
    async tick() {
      if (this.isCancelled && this.isCancelled()) throw cancelled();
      if (++this.ticks % 30 === 0) await new Promise(r => setTimeout(r, 0));
    }
    // ---- drawing primitives (coordinates are top-down; converted to PDF space here) --------------------------------------
    fillRect(x, top, w, h, color, layer = this.page.bg) { layer.push(`${rgb(color)} rg ${num(x)} ${num(this.H - top - h)} ${num(w)} ${num(h)} re f`); }
    strokeRect(x, top, w, h, color, lw, layer = this.page.bg) { layer.push(`${rgb(color)} RG ${num(lw)} w ${num(x)} ${num(this.H - top - h)} ${num(w)} ${num(h)} re S`); }
    line(x1, y1, x2, y2, color, lw, layer = this.page.bg) { layer.push(`${rgb(color)} RG ${num(lw)} w ${num(x1)} ${num(this.H - y1)} m ${num(x2)} ${num(this.H - y2)} l S`); }
    polyline(pts, color, lw, layer = this.page.fg) { layer.push(`${rgb(color)} RG ${num(lw)} w 1 J 1 j ${pts.map(([x, y], i) => `${num(x)} ${num(this.H - y)} ${i ? 'l' : 'm'}`).join(' ')} S`); }
    roundRect(x, top, w, h, r, color, layer = this.page.bg) {
      const k = 0.5523 * r, y0 = this.H - top - h, y1 = this.H - top, x1 = x + w, n = num;
      layer.push(`${rgb(color)} rg ${n(x + r)} ${n(y0)} m ${n(x1 - r)} ${n(y0)} l ${n(x1 - r + k)} ${n(y0)} ${n(x1)} ${n(y0 + r - k)} ${n(x1)} ${n(y0 + r)} c ${n(x1)} ${n(y1 - r)} l ${n(x1)} ${n(y1 - r + k)} ${n(x1 - r + k)} ${n(y1)} ${n(x1 - r)} ${n(y1)} c ${n(x + r)} ${n(y1)} l ${n(x + r - k)} ${n(y1)} ${n(x)} ${n(y1 - r + k)} ${n(x)} ${n(y1 - r)} c ${n(x)} ${n(y0 + r)} l ${n(x)} ${n(y0 + r - k)} ${n(x + r - k)} ${n(y0)} ${n(x + r)} ${n(y0)} c f`);
    }
    text(font, size, x, baseline, str, color) { this.page.fg.push(`BT ${font.res} ${num(size)} Tf ${rgb(color)} rg ${num(x)} ${num(this.H - baseline)} Td <${font.encode(str)}> Tj ET`); }
    // ---- inline layout ----------------------------------------------------------------------------------------------------
    fontFor(r, base) {
      const b = r.b || base.b, i = r.i || base.i;
      if (r.code || r.math) return b ? this.F.monoB : this.F.mono;
      return b ? (i ? this.F.sansBI : this.F.sansB) : (i ? this.F.sansI : this.F.sans);
    }
    /** Greedy line breaking of styled runs. Returns [{items:[{text,font,size,run,w}], width, size}]. Words wider than the line are split by character. */
    breakLines(runs, width, o) {
      const lines = []; let cur = { items: [], width: 0, size: 0 }, pending = null;
      const finish = () => { lines.push(cur); cur = { items: [], width: 0, size: 0 }; pending = null; };
      const add = (text, font, size, run, w) => { cur.items.push({ text, font, size, run, w }); cur.width += w; if (size > cur.size) cur.size = size; };
      for (const run of runs) {
        if (run.br) { if (!cur.items.length) cur.size = Math.max(cur.size, o.size); finish(); continue; }
        const font = this.fontFor(run, o), size = run.code || run.math ? o.size * 0.9 : o.size, spW = font.measure(' ', size);
        for (const tok of PDFFont.clean(run.text || '').split(/([ \t\r\n\f]+)/)) {
          if (!tok) continue;
          if (/^[ \t\r\n\f]+$/.test(tok)) { if (cur.items.length) pending = { font, size, run, w: spW }; continue; }
          const ww = font.measure(tok, size);
          if (cur.items.length && cur.width + (pending ? pending.w : 0) + ww > width + 0.01) finish();
          if (ww <= width) { if (pending && cur.items.length) add(' ', pending.font, pending.size, pending.run, pending.w); pending = null; add(tok, font, size, run, ww); continue; }
          const chars = [...tok]; let i = 0;                                       // unbreakable word wider than the whole line: split by character
          while (i < chars.length) {
            let avail = width - cur.width - (pending && cur.items.length ? pending.w : 0);
            if (cur.items.length && avail < font.measure(chars[i], size)) { finish(); avail = width; }
            else if (pending && cur.items.length) { add(' ', pending.font, pending.size, pending.run, pending.w); pending = null; }
            let chunk = '', cw = 0;
            while (i < chars.length) { const w = font.measure(chars[i], size); if (cw + w > avail && chunk) break; chunk += chars[i]; cw += w; i++; }
            add(chunk, font, size, run, cw); if (i < chars.length) finish();
          }
        }
      }
      if (cur.items.length) finish();
      for (const ln of lines) {                                                   // merge neighbours that share a style (one text-show per styled stretch)
        const out = []; for (const it of ln.items) { const p = out[out.length - 1], a = it.run, b = p && p.run;
          if (p && p.font === it.font && p.size === it.size && a.href === b.href && !!a.s === !!b.s && !!a.code === !!b.code && !!a.math === !!b.math) { p.text += it.text; p.w += it.w; } else out.push({ ...it }); }
        ln.items = out; if (!ln.size) ln.size = o.size;
      }
      return lines;
    }
    /** Draws one broken line with its top at `top`. baseSize fixes the baseline so neighbouring cells/lines align. */
    drawLine(line, x, top, boxW, o) {
      const lh = o.lh || line.size * LH, sz = o.baseSize || line.size, baseline = top + (lh - (this.ASC + this.DESC) * sz) / 2 + this.ASC * sz;
      let cx = x + (o.align === 'center' ? (boxW - line.width) / 2 : o.align === 'right' ? boxW - line.width : 0);
      for (const it of line.items) {
        const r = it.run, isCode = r.code || r.math, isLink = r.href && SAFE_URL.test(r.href);
        if (isCode && it.text.trim()) this.fillRect(cx - 1, baseline - this.ASC * it.size - 0.6, it.w + 2, (this.ASC + this.DESC) * it.size + 1.2, COL.inlineBg);
        if (it.text.trim() || isLink) {
          this.text(it.font, it.size, cx, baseline, it.text, isLink ? COL.link : isCode ? COL.code : (o.color || COL.text));
          if (isLink) { this.line(cx, baseline + 1.3, cx + it.w, baseline + 1.3, COL.link, 0.5, this.page.fg);
            this.page.links.push({ rect: [cx, this.H - (baseline + this.DESC * it.size), cx + it.w, this.H - (baseline - this.ASC * it.size)], url: r.href }); }
          if (r.s) this.line(cx, baseline - it.size * 0.3, cx + it.w, baseline - it.size * 0.3, o.color || COL.text, 0.6, this.page.fg);
        }
        cx += it.w;
      }
    }
    // ---- blocks -------------------------------------------------------------------------------------------------------------
    async blocks(list, box, ctx) {
      for (const b of list) {
        switch (b.t) {
          case 'p': await this.paragraph(b.runs, box, ctx); break;
          case 'h': await this.heading(b, box, ctx); break;
          case 'list': await this.list(b, box, ctx); break;
          case 'code': await this.codeBlock(b, box, ctx); break;
          case 'math': await this.codeBlock({ lang: 'TeX', text: b.text }, box, ctx); break;
          case 'quote': await this.quote(b, box, ctx); break;
          case 'table': await this.table(b, box, ctx); break;
          case 'hr': this.ensure(14); this.y += 5; this.line(box.x, this.y, box.x + box.w, this.y, COL.rule, 0.8); this.y += 9; break;
          default: break;
        }
        await this.tick();
      }
    }
    async paragraph(runs, box, ctx, o = {}) {
      const lines = this.breakLines(runs, box.w, { size: ctx.size, ...o });
      for (let i = 0; i < lines.length; i++) {
        const lh = lines[i].size * LH, keep = (i === 0 && lines.length > 1) || (i === lines.length - 2 && lines.length > 2) ? lh * 2 : lh;   // avoid orphan / widow lines
        this.ensure(keep); this.drawLine(lines[i], box.x, this.y, box.w, { color: ctx.color, baseSize: ctx.size, lh }); this.y += lh;
        if ((i & 63) === 63) await this.tick();
      }
      this.y += ctx.tight ? 2 : 6;
    }
    async heading(h, box, ctx) {
      const size = [0, 17, 14.5, 12.5, 11, 10.5, 10][h.level] || 10, before = [0, 12, 11, 9, 8, 8, 8][h.level] || 8, lh = size * LH;
      const lines = this.breakLines(h.runs, box.w, { size, b: true });
      if (!this.ensure(before + lines.length * lh + 34) && !this.atTop()) this.y += before;                         // keep the heading with what follows
      for (const ln of lines) { this.ensure(lh); this.drawLine(ln, box.x, this.y, box.w, { color: COL.title, baseSize: size, lh }); this.y += lh; }
      this.y += 3;
    }
    async list(list, box, ctx) {
      const depth = ctx.listDepth || 0, size = ctx.size, f = this.F.sans;
      const markers = list.items.map((_, i) => list.ordered ? `${list.start + i}.` : ['•', '◦', '▪'][depth % 3]);
      const indent = Math.max(16, ...markers.map(m => f.measure(m, size) + 7)); const lh = size * LH;
      for (let i = 0; i < list.items.length; i++) {
        this.ensure(lh + 2); const top = this.y, base = top + (lh - (this.ASC + this.DESC) * size) / 2 + this.ASC * size, mw = f.measure(markers[i], size);
        this.text(f, size, list.ordered ? box.x + indent - 5 - mw : box.x + 2, base, markers[i], list.ordered ? COL.muted : COL.text);
        await this.blocks(list.items[i].blocks.length ? list.items[i].blocks : [{ t: 'p', runs: [] }], { x: box.x + indent, w: box.w - indent }, { ...ctx, tight: true, listDepth: depth + 1 });
        this.y += 1.5;
      }
      this.y += ctx.tight ? 0 : 4;
    }
    async quote(q, box, ctx) {
      const bar = this.pushDeco({ type: 'bar', x: box.x, w: 2.6, color: COL.quoteBar });
      await this.blocks(q.blocks, { x: box.x + 11, w: box.w - 11 }, { ...ctx, color: COL.quoteText }); this.popDeco(bar); this.y += 3;
    }
    async codeBlock(c, box, ctx) {
      const size = 8.5, lh = 12, padH = 7, padV = 6, head = c.lang ? 15 : 0, mono = this.F.mono, avail = box.w - 2 * padH;
      const src = PDFFont.clean(String(c.text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ')), vlines = [];
      for (const ln of src.split('\n')) {                                         // wrap by measured width; nothing is cut off
        if (!ln) { vlines.push({ t: '', wrap: false }); continue; }
        let cur = '', w = 0; for (const ch of ln) { const cw = mono.adv(ch.codePointAt(0)) * size; if (w + cw > avail && cur) { vlines.push({ t: cur, wrap: true }); cur = ''; w = 0; } cur += ch; w += cw; }
        vlines.push({ t: cur, wrap: false });
      }
      this.y += ctx.tight ? 1 : 2; this.ensure(head + padV + lh * Math.min(3, vlines.length) + padV);
      const deco = this.pushDeco({ type: 'box', x: box.x, w: box.w, fill: COL.codeBg, stroke: COL.codeBorder, padBottom: padV, contPad: padV });
      if (c.lang) { this.fillRect(box.x, this.y, box.w, head, COL.codeHead); this.text(this.F.sansB, 7, box.x + padH, this.y + 10.2, PDFFont.clean(c.lang).slice(0, 40), COL.muted); this.y += head; }
      this.y += padV;
      for (let i = 0; i < vlines.length; i++) {
        this.ensure(lh + padV); const v = vlines[i], base = this.y + (lh - (this.ASC + this.DESC) * size) / 2 + this.ASC * size;
        if (v.t) this.text(mono, size, box.x + padH, base, v.t, COL.code);
        if (v.wrap) { const xr = box.x + box.w - 3.5, my = base - 2.5; this.polyline([[xr, my - 4], [xr, my], [xr - 4, my]], COL.muted, 0.7); this.polyline([[xr - 2.4, my - 1.8], [xr - 4, my], [xr - 2.4, my + 1.8]], COL.muted, 0.7); }
        this.y += lh; if ((i & 127) === 127) await this.tick();
      }
      this.y += padV; this.popDeco(deco); this.y += 7;
    }
    async table(t, box, ctx) {
      const all = (t.head ? [t.head] : []).concat(t.rows), ncol = Math.max(0, ...all.map(r => r.length)); if (!ncol) return;
      const padH = 4, padV = 3, avail = box.w, norm = r => Array.from({ length: ncol }, (_, i) => r[i] || { runs: [] });
      const rows = all.map(norm); const headRow = t.head ? rows[0] : null;
      const natural = (cell, size, isHead) => { const o = { size, b: isHead }; let nat = 0, minw = 0; const runs = cell.runs || [];
        for (const ln of this.breakLines(runs, 1e6, o)) nat = Math.max(nat, ln.width);
        for (const r of runs) { if (r.br) continue; const f = this.fontFor(r, o), s = r.code || r.math ? size * 0.9 : size; for (const tok of PDFFont.clean(r.text || '').split(/\s+/)) if (tok) minw = Math.max(minw, f.measure(tok, s)); }
        return { nat: nat + 2 * padH, minw: minw + 2 * padH }; };
      let size = 9, colNat, colMin, fitted = false;
      for (const sz of [9, 8.5, 8, 7.5, 7, 6.5]) {
        size = sz; colNat = Array(ncol).fill(2 * padH + 6); colMin = colNat.slice();
        rows.forEach((r, ri) => r.forEach((cell, c) => { const m = natural(cell, sz, headRow && ri === 0); colNat[c] = Math.max(colNat[c], m.nat); colMin[c] = Math.max(colMin[c], m.minw); }));
        if (colMin.reduce((a, b) => a + b, 0) <= avail) { fitted = true; break; }
      }
      if (!fitted) colMin = colNat.map(n => Math.min(n, size * 0.62 * 3 + 2 * padH));          // very wide table: allow breaking inside words, nothing is dropped
      const natTotal = colNat.reduce((a, b) => a + b, 0); let widths;
      if (natTotal <= avail) { widths = natTotal >= avail * 0.55 ? colNat.map(w => w * avail / natTotal) : colNat.slice(); }
      else {                                                                       // water-filling: narrow columns get their natural width first, wide ones share what is left
        widths = colMin.slice(); let left = Math.max(0, avail - widths.reduce((a, b) => a + b, 0)); const order = colNat.map((n, i) => i).sort((a, b) => (colNat[a] - colMin[a]) - (colNat[b] - colMin[b]));
        order.forEach((c, k) => { const give = Math.min(Math.max(0, colNat[c] - colMin[c]), left / (order.length - k)); widths[c] += give; left -= give; });
        const s = widths.reduce((a, b) => a + b, 0); if (s > avail) widths = widths.map(w => w * avail / s); }
      const tableW = widths.reduce((a, b) => a + b, 0), lineH = size * LH, x0 = box.x;
      const aligns = ncol && rows[0].map((c, i) => (t.head ? t.head[i]?.align : null) || (t.rows[0] && t.rows[0][i]?.align) || null);
      const layoutRow = (r, isHead) => r.map((cell, c) => this.breakLines(cell.runs || [], widths[c] - 2 * padH, { size, b: isHead }));
      const segment = (cl, isHead, offset, n) => {
        const h = n * lineH + 2 * padV, top = this.y; if (isHead) this.fillRect(x0, top, tableW, h, COL.tableHead);
        this.line(x0, top, x0 + tableW, top, COL.tableBorder, 0.6); let cx = x0;
        for (let c = 0; c <= ncol; c++) { this.line(cx, top, cx, top + h, COL.tableBorder, 0.6); if (c < ncol) cx += widths[c]; }
        cx = x0; for (let c = 0; c < ncol; c++) { cl[c].slice(offset, offset + n).forEach((ln, k) => this.drawLine(ln, cx + padH, top + padV + k * lineH, widths[c] - 2 * padH, { align: (rows[0] && aligns[c]) || null, baseSize: size, lh: lineH, color: ctx.color })); cx += widths[c]; }
        this.y += h;
      };
      const headLines = headRow ? layoutRow(headRow, true) : null, headH = headLines ? Math.max(1, ...headLines.map(l => l.length)) * lineH + 2 * padV : 0;
      const place = async (cl, isHead) => {
        const total = Math.max(1, ...cl.map(l => l.length)); let offset = 0;
        while (offset < total) {
          const room = this.contentBottom - this.y, fit = Math.floor((room - 2 * padV) / lineH), fullH = (total - offset) * lineH + 2 * padV;
          if (!this.atTop() && (fit < 1 || (offset === 0 && fullH > room && fullH <= this.pageH))) {                // not enough room: close this page's table part, continue on a new page
            this.line(x0, this.y, x0 + tableW, this.y, COL.tableBorder, 0.6); this.breakPage(); if (headLines && !isHead) segment(headLines, true, 0, Math.max(1, ...headLines.map(l => l.length))); continue;
          }
          const n = Math.max(1, Math.min(fit, total - offset)); segment(cl, isHead, offset, n); offset += n;
        }
      };
      this.y += 2; this.ensure(headH + 2 * padV + lineH * 2);
      if (headLines) await place(headLines, true);
      for (let i = headRow ? 1 : 0; i < rows.length; i++) { await place(layoutRow(rows[i], false), false); if ((i & 31) === 31) await this.tick(); }
      this.line(x0, this.y, x0 + tableW, this.y, COL.tableBorder, 0.6); this.y += 9;
    }
    // ---- document -------------------------------------------------------------------------------------------------------
    async titleBlock(conv, opts) {
      const box = { x: this.mL, w: this.contentW }, ctx = { size: 10, color: COL.text };
      const tl = this.breakLines([{ text: conv.title || 'Conversation', b: true }], box.w, { size: 20, b: true });
      for (const ln of tl) { this.ensure(30); this.drawLine(ln, box.x, this.y, box.w, { color: COL.title, baseSize: 20, lh: 27 }); this.y += 27; }
      const when = (CS.format && CS.format.date) ? CS.format.date() : new Date().toISOString().slice(0, 10);
      const meta = [`${conv.site.name} conversation`, `Saved ${when}`, conv.subset ? `${conv.subset.selected} of ${conv.subset.total} messages (selection)` : `${conv.messageCount} messages`];
      this.y += 2; this.drawLine(this.breakLines([{ text: meta.join('  ·  ') }], box.w, { size: 9 })[0], box.x, this.y, box.w, { color: COL.muted, baseSize: 9, lh: 13 }); this.y += 15;
      if (conv.url && /^https:/.test(conv.url)) { const ul = this.breakLines([{ text: conv.url, href: conv.url }], box.w, { size: 8 }); for (const ln of ul) { this.drawLine(ln, box.x, this.y, box.w, { baseSize: 8, lh: 11.5 }); this.y += 11.5; } this.y += 2; }
      const issues = (conv.integrity && conv.integrity.issues || []).filter(i => i.severity === 'error');
      if (issues.length) {
        const lines = [{ text: 'Incomplete export. ', b: true }, { text: 'Chat Saver could not confirm that every message was captured: ' + issues.map(i => i.message).join(' ') }];
        const bl = this.breakLines(lines, box.w - 16, { size: 8.5 }), h = bl.length * 8.5 * LH + 12; this.y += 4; this.ensure(h);
        this.fillRect(box.x, this.y, box.w, h, COL.warnBg); this.fillRect(box.x, this.y, 3, h, COL.warnLine); let ty = this.y + 6;
        for (const ln of bl) { this.drawLine(ln, box.x + 11, ty, box.w - 16, { color: COL.warnText, baseSize: 8.5, lh: 8.5 * LH }); ty += 8.5 * LH; } this.y += h + 4;
      }
      this.y += 6; this.line(box.x, this.y, box.x + box.w, this.y, COL.rule, 1); this.y += 14;
    }
    async message(m, i, conv) {
      const isUser = m.role === 'user', label = isUser ? 'User' : 'Assistant', color = isUser ? COL.user : COL.bot, tint = isUser ? COL.userTint : COL.botTint, f = this.F.sansB;
      const lw = f.measure(label, 8.5) + 16;
      this.ensure(16 + 22 + 40); if (i > 0 && !this.atTop()) this.y += 10;
      this.roundRect(this.mL, this.y, lw, 16, 8, tint); this.text(f, 8.5, this.mL + 8, this.y + 11.4, label, color);
      this.line(this.mL + lw + 8, this.y + 8, this.mL + this.contentW, this.y + 8, COL.rule, 0.7); this.y += 24;
      const bar = this.pushDeco({ type: 'bar', x: this.mL, w: 2.4, color: isUser ? '#93B4F7' : '#B8CCC5' });
      await this.blocks(m.blocks, { x: this.mL + 11, w: this.contentW - 11 }, { size: 10, color: COL.text }); this.popDeco(bar);
    }
    fit(text, width, size, font) { let t = PDFFont.clean(text); if (font.measure(t, size) <= width) return t; while (t.length > 1 && font.measure(t + '…', size) > width) t = t.slice(0, -1); return t.trimEnd() + '…'; }
    footers() {
      const n = this.pages.length, f = this.F.sans;
      this.pages.forEach((pg, i) => {
        this.page = pg; const label = `Page ${i + 1} of ${n}`, y = this.H - 38; this.line(this.mL, y - 12, this.W - this.mR, y - 12, COL.rule, 0.6, pg.fg);
        const lw = f.measure(label, 8); this.text(f, 8, this.W - this.mR - lw, y, label, COL.muted);
        this.text(f, 8, this.mL, y, this.fit(this.title, this.contentW - lw - 24, 8, f), COL.muted);
      });
    }
    async render(conv, opts = {}) {
      await this.titleBlock(conv, opts); const total = conv.messages.length;
      for (let i = 0; i < total; i++) {
        await this.message(conv.messages[i], i, conv); await this.tick();
        if (this.onProgress && (i % 3 === 2 || i === total - 1)) this.onProgress({ phase: 'layout', done: i + 1, total, pages: this.pages.length });
      }
      this.footers(); return this.pages;
    }
  }

  /** Builds the finished PDF bytes. */
  async function buildPDF(conv, { fonts, pageSize, onProgress, isCancelled, onMissing }) {
    const missing = new Map(); const note = cp => missing.set(cp, (missing.get(cp) || 0) + 1);
    fonts = Object.fromEntries(Object.entries(fonts).map(([k, v], i) => [k, new PDFFont(v, `/F${i + 1}`, note)]));
    const r = new Renderer({ fonts, pageSize, title: conv.title || 'Conversation', onProgress, isCancelled }); const pages = await r.render(conv);
    onProgress && onProgress({ phase: 'finalize', done: 0, total: pages.length });
    const doc = new PDFDocument(), used = Object.values(fonts).filter(f => f.used.size), fontRefs = [];
    for (const f of used) fontRefs.push(`${f.res} ${await f.embed(doc)} 0 R`);
    const pagesId = doc.alloc(), res = `<< /Font << ${fontRefs.join(' ')} >> >>`, kids = [];
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i], content = await doc.addStream('', enc.encode(pg.bg.join('\n') + '\n' + pg.fg.join('\n')));
      const annots = pg.links.map(l => doc.add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(num).join(' ')}] /Border [0 0 0] /A << /S /URI /URI ${P.uriString(l.url)} >> >>`));
      kids.push(doc.add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(r.W)} ${num(r.H)}] /Resources ${res} /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map(a => `${a} 0 R`).join(' ')}]` : ''} >>`));
      if (onProgress && i % 5 === 4) { onProgress({ phase: 'finalize', done: i + 1, total: pages.length }); await new Promise(r2 => setTimeout(r2, 0)); }
    }
    doc.set(pagesId, `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
    const catalog = doc.add(`<< /Type /Catalog /Pages ${pagesId} 0 R /PageMode /UseNone /ViewerPreferences << /DisplayDocTitle true >> >>`);
    const info = doc.add(`<< /Title ${P.textString(conv.title || 'Conversation')} /Subject ${P.textString(`${conv.site.name} conversation`)} /Producer ${P.textString('Chat Saver')} /Creator ${P.textString('Chat Saver')} /CreationDate (${P.pdfDate()}) >>`);
    return { bytes: doc.build(catalog, info), pageCount: pages.length, missing };
  }
  P.Renderer = Renderer; P.buildPDF = buildPDF;
})();
