/* The conversation document model shared by the content script and every exporter. Plain JSON, so it travels through extension messaging.
   Block:  {t:'p',runs} {t:'h',level,runs} {t:'list',ordered,start,items:[{blocks}]} {t:'code',lang,text} {t:'quote',blocks}
           {t:'table',head:[cell]|null,rows:[[cell]]} {t:'hr'} {t:'math',text}        cell = {runs, align}
   Run:    {text, b?, i?, s?, code?, math?, href?}  or  {br:true} (hard line break) */
(() => {
  const CS = globalThis.ChatSaver;
  const runsText = runs => (runs || []).map(r => (r.br ? '\n' : r.text || '')).join('');
  function blocksText(blocks, sep = '\n') {
    return (blocks || []).map(b => {
      switch (b.t) {
        case 'p': case 'h': return runsText(b.runs);
        case 'code': case 'math': return b.text;
        case 'quote': return blocksText(b.blocks, sep);
        case 'list': return b.items.map(it => blocksText(it.blocks, sep)).join(sep);
        case 'table': return [b.head, ...b.rows].filter(Boolean).map(r => r.map(c => runsText(c.runs)).join(' ')).join(sep);
        default: return '';
      }
    }).filter(Boolean).join(sep);
  }
  function walk(blocks, fn) { for (const b of blocks || []) { fn(b); if (b.t === 'quote') walk(b.blocks, fn); if (b.t === 'list') b.items.forEach(it => walk(it.blocks, fn)); } }
  CS.ast = {
    runsText, blocksText, walk,
    countCode(blocks) { let n = 0; walk(blocks, b => { if (b.t === 'code') n++; }); return n; },
    minHeading(blocks) { let m = 7; walk(blocks, b => { if (b.t === 'h') m = Math.min(m, b.level); }); return m === 7 ? null : m; },
    preview(blocks, max = 140) { const t = blocksText(blocks, ' ').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; }
  };
})();
