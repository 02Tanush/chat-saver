/* DOM -> structured document (see shared/ast.js). Walks a message's real DOM and keeps headings, paragraphs, bold/italic/strike, inline code,
   code blocks (+ language), nested ordered/unordered lists, tables (alignment, colspan), blockquotes, links, math (TeX source) and hard line breaks.
   Never reads "visible text only": structure is preserved so the PDF and Markdown exporters can both rebuild it faithfully. */
(() => {
  const CS = globalThis.ChatSaver; const NBSP = '\u00A0';
  const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'summary', 'div', 'dl', 'dt', 'dd', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'table', 'ul', 'center']);
  const SKIP = new Set(['button', 'svg', 'style', 'script', 'noscript', 'template', 'canvas', 'audio', 'video', 'iframe', 'object', 'select', 'textarea', 'head', 'link', 'meta', 'dialog']);
  const LANG_RE = /^[a-z][a-z0-9+#._-]{0,24}$/i, NOT_LANG = /^(copy|copied|code|copy code|edit|run|download|expand|collapse)$/i;
  const wsCache = new WeakMap();

  const skip = el => SKIP.has(el.localName) || el.hidden || el.classList.contains('sr-only') || (el.getAttribute('aria-hidden') === 'true' && !el.classList.contains('katex'));
  function preserved(el) {                                                       // does CSS keep newlines/spaces here? (pre-wrap user text, <pre>, ...)
    if (!el) return false; let v = wsCache.get(el);
    if (v === undefined) { const ws = getComputedStyle(el).whiteSpace; v = ws === 'pre' || ws === 'pre-wrap' || ws === 'pre-line' || ws === 'break-spaces'; wsCache.set(el, v); }
    return v;
  }
  const flag = (text, c) => { const r = { text }; if (c.b) r.b = 1; if (c.i) r.i = 1; if (c.s) r.s = 1; if (c.code) r.code = 1; if (c.href) r.href = c.href; return r; };
  function safeHref(a) {
    const raw = a.getAttribute('href'); if (!raw || raw.startsWith('#')) return null;
    try { const u = new URL(raw, document.baseURI); return /^(https?:|mailto:)$/.test(u.protocol) ? u.href : null; } catch { return null; }
  }
  function texOf(el) {
    const a = el.querySelector('annotation[encoding="application/x-tex"]'); if (a) return a.textContent.trim();
    const m = el.querySelector('.katex-mathml'); return (m ? m.textContent : el.textContent).trim();
  }

  // ---- inline -------------------------------------------------------------------------------------------------------------
  function addText(node, c, buf) {
    const v = node.nodeValue; if (!v) return;
    if (!c.code && /\n|  |\t/.test(v) && preserved(node.parentElement)) {
      v.replace(/\r/g, '').split('\n').forEach((part, i) => {
        if (i) buf.push({ br: true });
        part = part.replace(/\t/g, '    ').replace(/^ +/, m => NBSP.repeat(m.length)).replace(/ {2,}/g, m => ' ' + NBSP.repeat(m.length - 1));
        if (part) buf.push(flag(part, c));
      });
    } else buf.push(flag(c.code ? v : v.replace(/[ \t\r\n\f]+/g, ' '), c));
  }
  function inline(node, c, buf) {
    if (node.nodeType === 3) return addText(node, c, buf);
    if (node.nodeType !== 1 || skip(node)) return;
    const t = node.localName;
    switch (t) {
      case 'br': buf.push({ br: true }); return;
      case 'strong': case 'b': c = { ...c, b: 1 }; break;
      case 'em': case 'i': case 'cite': c = { ...c, i: 1 }; break;
      case 's': case 'del': case 'strike': c = { ...c, s: 1 }; break;
      case 'code': case 'kbd': case 'samp': case 'tt': c = { ...c, code: 1 }; break;
      case 'a': { const h = safeHref(node); if (h) c = { ...c, href: h }; break; }
      case 'img': { const alt = (node.getAttribute('alt') || '').trim(); buf.push({ text: alt ? `[image: ${alt}]` : '[image]', i: 1 }); return; }
      case 'input': if (node.type === 'checkbox') buf.push({ text: node.checked ? '[x] ' : '[ ] ' }); return;
      default:
        if (node.classList.contains('katex')) { const tex = texOf(node); if (tex) buf.push({ text: tex, math: 1 }); return; }
    }
    node.childNodes.forEach(ch => inline(ch, c, buf));
  }
  const sameStyle = (a, b) => !a.br && !b.br && !!a.b === !!b.b && !!a.i === !!b.i && !!a.s === !!b.s && !!a.code === !!b.code && !!a.math === !!b.math && a.href === b.href;
  /** Cleans a run list: collapses spaces across run boundaries, trims, drops empties, merges neighbours with the same style. */
  function tidy(runs) {
    const out = [];
    for (const r of runs) {
      const p = out[out.length - 1];
      if (r.br) { if (p && !p.br && !p.code) p.text = p.text.replace(/ +$/, ''); out.push(r); continue; }
      if (!r.text) continue; let text = r.text;
      if (!r.code && !r.math && (!p || p.br)) text = text.replace(/^ +/, '');
      else if (p && !p.br && / $/.test(p.text) && /^ /.test(text)) text = text.replace(/^ +/, '');
      if (text) out.push({ ...r, text });
    }
    while (out.length && out[out.length - 1].br) out.pop();
    while (out.length) { const l = out[out.length - 1]; if (!l.code && !l.math) l.text = l.text.replace(/ +$/, ''); if (l.text === '') out.pop(); else break; }
    const merged = []; for (const r of out) { const p = merged[merged.length - 1]; if (p && sameStyle(p, r)) p.text += r.text; else merged.push({ ...r }); } return merged;
  }
  const runsOf = (el, c = {}) => { const buf = []; el.childNodes.forEach(ch => inline(ch, c, buf)); return tidy(buf); };

  // ---- code ---------------------------------------------------------------------------------------------------------------
  function codeText(el) {
    let s = '';
    const walk = n => {
      if (n.nodeType === 3) { s += n.nodeValue; return; } if (n.nodeType !== 1 || skip(n)) return;
      if (n.localName === 'br') { s += '\n'; return; }
      const blockish = n.localName === 'div' || n.localName === 'p'; if (blockish && s && !s.endsWith('\n')) s += '\n';
      n.childNodes.forEach(walk); if (blockish && s && !s.endsWith('\n') && n.nextSibling) s += '\n';
    };
    walk(el); return s;
  }
  function langOf(pre, code, label) {
    for (let e = code, n = 0; e && n < 4; e = e.parentElement, n++) {
      const m = (typeof e.className === 'string' ? e.className : '').match(/(?:^|\s)(?:language|lang)-([\w+#.-]+)/); if (m) return m[1];
      const d = e.getAttribute && (e.getAttribute('data-language') || e.getAttribute('data-lang')); if (d && LANG_RE.test(d)) return d;
      if (e === pre) n = 3;
    }
    if (label && LANG_RE.test(label) && !NOT_LANG.test(label)) return label; return '';
  }
  const ownText = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('').trim();
  /** The small caption ("python") most chat UIs print above a code block. Looked for ONLY inside the <pre> before the code, or in the element right before it. */
  function labelNear(pre, code) {
    const cand = [];
    for (const e of pre.querySelectorAll('*')) {
      if (e === code) break; if (e.contains(code) || skip(e)) continue; const t = ownText(e); if (t) cand.push(t); if (cand.length > 4) break;
    }
    const prev = pre.previousElementSibling; if (prev && !skip(prev) && !prev.querySelector('pre')) cand.push(ownText(prev) || (prev.textContent || '').trim());
    return cand.find(x => LANG_RE.test(x) && !NOT_LANG.test(x)) || '';
  }
  function codeBlock(pre, labelHint = '') {
    const cm = pre.querySelector('.cm-content'); let text, code;
    if (cm) { code = cm; text = [...cm.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n'); }
    else { code = pre.querySelector('code') || pre; text = codeText(code); }
    text = text.replace(/\r\n?/g, '\n').replace(/\u00A0/g, ' ').replace(/^\n+/, '').replace(/\s+$/, '');
    return { t: 'code', lang: langOf(pre, code, labelHint || labelNear(pre, code)).toLowerCase(), text };
  }
  /** <div><span>python</span><button/><pre>..</pre></div> : a wrapper whose only real content is one <pre> plus a caption/buttons. */
  function wrapperCode(el) {
    const pres = el.querySelectorAll('pre'); if (pres.length !== 1) return null; const pre = pres[0];
    if (pre === el || el.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote')) return null;
    const rest = (el.textContent || '').length - (pre.textContent || '').length; if (rest > 40) return null;
    const cap = [...el.querySelectorAll('*')].filter(e => !pre.contains(e) && !e.contains(pre) && !skip(e) && ownText(e)).map(ownText)[0] || '';
    return codeBlock(pre, LANG_RE.test(cap) && !NOT_LANG.test(cap) ? cap : '');
  }

  // ---- blocks -------------------------------------------------------------------------------------------------------------
  const hasBlockDesc = el => !!el.querySelector('p,div,ul,ol,pre,table,blockquote,h1,h2,h3,h4,h5,h6,hr,li,.katex-display');
  const isDisplayMath = el => el.classList && el.classList.contains('katex-display');
  function blocks(node, c) {
    const out = []; let buf = [];
    const flush = () => { const runs = tidy(buf); buf = []; if (runs.length) out.push({ t: 'p', runs }); };
    node.childNodes.forEach(ch => {
      if (ch.nodeType === 3) return addText(ch, c, buf);
      if (ch.nodeType !== 1 || skip(ch)) return;
      if (isDisplayMath(ch)) { flush(); const tex = texOf(ch); if (tex) out.push({ t: 'math', text: tex }); return; }
      if (BLOCK.has(ch.localName) || (ch.localName !== 'a' && !ch.classList.contains('katex') && hasBlockDesc(ch))) { flush(); out.push(...blockEl(ch, c)); return; }
      inline(ch, c, buf);
    });
    flush(); return out;
  }
  function blockEl(el, c) {
    const t = el.localName;
    if (/^h[1-6]$/.test(t)) { const runs = runsOf(el, c); return runs.length ? [{ t: 'h', level: +t[1], runs }] : []; }
    switch (t) {
      case 'pre': { const b = codeBlock(el); return b.text ? [b] : []; }
      case 'ul': case 'ol': return [listBlock(el, c)];
      case 'blockquote': { const b = blocks(el, c); return b.length ? [{ t: 'quote', blocks: b }] : []; }
      case 'table': { const b = tableBlock(el, c); return b ? [b] : []; }
      case 'hr': return [{ t: 'hr' }];
      case 'details': case 'dl': case 'summary': case 'dt': {
        const out = blocks(el, c); if (t === 'summary' || t === 'dt') out.forEach(b => b.runs && b.runs.forEach(r => (r.b = 1))); return out; }
      default: { const w = wrapperCode(el); if (w) return w.text ? [w] : []; return blocks(el, c); }
    }
  }
  function listBlock(el, c) {
    const ordered = el.localName === 'ol', start = parseInt(el.getAttribute('start'), 10), items = [];
    for (const ch of el.children) {
      if (ch.localName === 'li') items.push({ blocks: blocks(ch, c) });
      else if (ch.localName === 'ul' || ch.localName === 'ol') { if (items.length) items[items.length - 1].blocks.push(listBlock(ch, c)); else items.push({ blocks: [listBlock(ch, c)] }); }
    }
    return { t: 'list', ordered, start: Number.isFinite(start) ? start : 1, items };
  }
  function flatten(bl, runs) {
    bl.forEach((b, i) => {
      if (i) runs.push({ br: true });
      if (b.t === 'p' || b.t === 'h') runs.push(...b.runs);
      else if (b.t === 'code') runs.push({ text: b.text.replace(/\s*\n\s*/g, ' '), code: 1 });
      else if (b.t === 'math') runs.push({ text: b.text, math: 1 });
      else if (b.t === 'quote') flatten(b.blocks, runs);
      else if (b.t === 'list') b.items.forEach((it, k) => { if (k) runs.push({ br: true }); runs.push({ text: b.ordered ? `${b.start + k}. ` : '• ' }); flatten(it.blocks, runs); });
      else if (b.t === 'table') runs.push({ text: CS.ast.blocksText([b], ' ') });
    });
    return runs;
  }
  const alignOf = td => { const a = String(td.getAttribute('align') || td.style.textAlign || '').toLowerCase(); return a === 'center' ? 'center' : a === 'right' || a === 'end' ? 'right' : a === 'left' || a === 'start' ? 'left' : null; };
  function tableBlock(el, c) {
    const trs = [...el.querySelectorAll('tr')].filter(tr => tr.closest('table') === el);
    const rows = trs.map(tr => {
      const cells = []; for (const td of tr.children) {
        if (td.localName !== 'td' && td.localName !== 'th') continue;
        const bl = blocks(td, c), runs = tidy(flatten(bl, [])), cell = { runs, align: alignOf(td), th: td.localName === 'th' };
        cells.push(cell); for (let k = 1; k < Math.min(parseInt(td.getAttribute('colspan'), 10) || 1, 50); k++) cells.push({ runs: [], align: null });
      }
      return { cells, inHead: !!tr.closest('thead') };
    }).filter(r => r.cells.length);
    if (!rows.length) return null;
    const strip = r => r.map(({ runs, align }) => ({ runs, align }));
    const hasHead = rows[0].inHead || rows[0].cells.every(x => x.th);
    return { t: 'table', head: hasHead ? strip(rows[0].cells) : null, rows: rows.slice(hasHead ? 1 : 0).map(r => strip(r.cells)) };
  }

  // ---- user text ----------------------------------------------------------------------------------------------------------
  const RICH = 'pre,ul,ol,table,blockquote,h1,h2,h3,h4,h5,h6,a,code,strong,b,em,i,img,del,s,.katex';
  /** Plain pasted text: blank lines separate paragraphs, single newlines stay line breaks, indented paragraphs stay verbatim (as code) so nothing is re-flowed. */
  function plainBlocks(text) {
    const out = []; const paras = String(text).replace(/\r\n?/g, '\n').replace(/\u00A0/g, ' ').split(/\n[ \t]*\n/);
    for (const para of paras) {
      const lines = para.replace(/^\n+|\s+$/g, '').split('\n'); if (!lines.length || (lines.length === 1 && !lines[0].trim())) continue;
      if (lines.some(l => /^( {2,}|\t)\S/.test(l))) out.push({ t: 'code', lang: '', text: lines.join('\n') });
      else { const runs = []; lines.forEach((l, i) => { if (i) runs.push({ br: true }); if (l) runs.push({ text: l.trim() }); }); const r = tidy(runs); if (r.length) out.push({ t: 'p', runs: r }); }
    }
    return out;
  }
  CS.domToAst = {
    /** @param m adapter message {role, contentEls} @returns {blocks, codeBlocks} */
    convertMessage(m) {
      const out = [];
      for (const el of m.contentEls) {
        if (m.role === 'user' && !el.querySelector(RICH)) out.push(...plainBlocks(el.innerText != null ? el.innerText : el.textContent));
        else out.push(...blocks(el, {}));
      }
      return { blocks: out, codeBlocks: CS.ast.countCode(out) };
    },
    blocks, tidy
  };
})();
