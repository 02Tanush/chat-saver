/* Conversation model -> Markdown text. One pure renderer, so nothing is duplicated or half-converted:
   nested inline styles are grouped properly (**bold *and italic***), whitespace is kept outside emphasis markers, code fences are longer than any
   backtick run inside the code, list continuation lines are indented to the marker width, tables use GFM syntax with alignment. */
(() => {
  const CS = globalThis.ChatSaver;
  const escText = t => t.replace(/\\(?=[!-\/:-@\[-`{-~])/g, '\\\\').replace(/\*/g, '\\*').replace(/`/g, '\\`').replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/\]\(/g, '\\](').replace(/!\[/g, '!\\[').replace(/<(?=[A-Za-z\/!?])/g, '\\<').replace(/~~/g, '\\~\\~').replace(/\u00A0/g, ' ');
  const codeSpan = t => { t = t.replace(/\n/g, ' '); const runs = t.match(/`+/g) || []; let n = 1; while (runs.includes('`'.repeat(n))) n++; const f = '`'.repeat(n); return /^`|`$/.test(t) || (/^ .* $/.test(t) && t.trim()) ? `${f} ${t} ${f}` : `${f}${t}${f}`; };
  const wrapWs = (s, open, close) => { const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/); return m[2] ? m[1] + open + m[2] + close + m[3] : s; };
  const linkText = (inner, href) => { const url = href.replace(/[()\s]/g, c => encodeURIComponent(c)); return inner.trim() ? wrapWs(inner, '[', `](${url})`) : inner; };

  /** Renders runs with proper nesting. layers: link > bold > italic > strike > leaf. */
  function inline(runs, table = false) {
    const group = (rs, layer) => {
      if (layer === 4) return rs.map(r => r.br ? (table ? '<br>' : '\\\n') : r.math ? `$${r.text}$` : r.code ? codeSpan(r.text) : escText(r.text || '')).join('');
      const key = [r => r.href || '', r => !!r.b, r => !!r.i, r => !!r.s][layer]; let out = '', i = 0;
      while (i < rs.length) { let j = i + 1; while (j < rs.length && key(rs[j]) === key(rs[i])) j++;
        const inner = group(rs.slice(i, j), layer + 1), v = key(rs[i]);
        out += !v ? inner : layer === 0 ? linkText(inner, v) : wrapWs(inner, ['', '**', '*', '~~'][layer], ['', '**', '*', '~~'][layer]); i = j; }
      return out;
    };
    let s = group(runs.filter(r => r.br || r.text), 0); if (table) s = s.replace(/\|/g, '\\|'); return s;
  }
  const fenceFor = text => { let f = '```'; while (text.includes(f)) f += '`'; return f; };
  const indent = (s, first, rest) => s.split('\n').map((l, i) => (l === '' ? '' : (i === 0 ? first : rest) + l)).join('\n');
  const lineStart = s => s.split('\n').map(l => l.replace(/^(\s*)(#{1,6}(?=\s|$)|>|[-+](?=\s)|\d+(?=[.)]\s))/, (m, a, b) => a + (/^\d/.test(b) ? b + '\\' : '\\' + b))).join('\n');

  function table(t) {
    const rows = [t.head, ...t.rows].filter(Boolean); if (!rows.length) return '';
    const w = Math.max(...rows.map(r => r.length)), cell = c => inline(c ? c.runs : [], true).trim();
    const norm = r => Array.from({ length: w }, (_, i) => cell(r[i]));
    const first = t.head || rows[0], body = t.head ? t.rows : rows.slice(1);
    const al = Array.from({ length: w }, (_, i) => { const a = (first[i] && first[i].align) || (body[0] && body[0][i] && body[0][i].align); return a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---'; });
    return [`| ${norm(first).join(' | ')} |`, `| ${al.join(' | ')} |`, ...body.map(r => `| ${norm(r).join(' | ')} |`)].join('\n');
  }
  function blocks(list, o) {
    const parts = [];
    list.forEach((b, i) => {
      let s = '';
      switch (b.t) {
        case 'p': s = lineStart(inline(b.runs)); break;
        case 'h': s = `${'#'.repeat(Math.min(6, b.level + (o.shift || 0)))} ${inline(b.runs).replace(/\\\n/g, ' ').trim()}`; break;
        case 'code': { const f = fenceFor(b.text); s = `${f}${(b.lang || '').replace(/\s/g, '')}\n${b.text}\n${f}`; break; }
        case 'math': s = `$$\n${b.text}\n$$`; break;
        case 'quote': s = blocks(b.blocks, { shift: o.shift }).split('\n').map(l => (l ? `> ${l}` : '>')).join('\n'); break;
        case 'hr': s = '---'; break;
        case 'table': s = table(b); break;
        case 'list': s = renderList(b, o); break;
        default: s = '';
      }
      if (!s) return; const prev = list[i - 1];
      parts.push({ s, tightJoin: o.tight && b.t === 'list' && prev && prev.t !== 'list' });
    });
    return parts.map((p, i) => (i ? (p.tightJoin ? '\n' : '\n\n') : '') + p.s).join('');
  }
  function renderList(l, o) {
    const loose = l.items.some(it => it.blocks.slice(1).some(b => b.t !== 'list')); const items = l.items.map((it, i) => {
      const marker = l.ordered ? `${l.start + i}.` : '-', pad = ' '.repeat(marker.length + 1);
      const body = blocks(it.blocks, { shift: o.shift, tight: true }) || ''; return indent(body, marker + ' ', pad) || marker;
    });
    return items.join(loose ? '\n\n' : '\n');
  }

  CS.markdown = {
    inline, blocks,
    /** @param conv model with .messages  @returns Markdown string */
    render(conv) {
      const out = [`# ${inline([{ text: conv.title || 'Conversation' }]).replace(/\n/g, ' ')}`, ''];
      const meta = [`Saved from ${conv.site.name}`, CS.format.date(), conv.subset ? `${conv.subset.selected} of ${conv.subset.total} messages (selection)` : CS.format.plural(conv.messageCount, 'message')]; if (conv.url) meta.push(conv.url);
      out.push(`> ${meta.join(' · ')}`, '');
      const errs = (conv.integrity && conv.integrity.issues || []).filter(i => i.severity === 'error');
      if (errs.length) out.push(`> **Incomplete export.** Chat Saver could not confirm that every message was captured: ${errs.map(i => i.message).join(' ')}`, '');
      const msgs = conv.messages.map(m => {
        const min = CS.ast.minHeading(m.blocks), shift = min && min < 3 ? 3 - min : 0;               // keep message headings below the "## User/Assistant" level
        return `## ${m.role === 'user' ? 'User' : 'Assistant'}\n\n${blocks(m.blocks, { shift })}\n`;
      });
      return out.join('\n') + '\n' + msgs.join('\n---\n\n').replace(/\n+$/, '') + '\n';
    }
  };
})();
