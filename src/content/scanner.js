/* Full-conversation scanner. Never assumes every message is in the DOM at once:
   1. scrolls to the top until no older messages load,   2. compares the DOM at top vs bottom to detect virtualised lists,
   3. if virtualised, walks top -> bottom in overlapping steps and stitches windows together (stable id or content fingerprint),
      shrinking the step and retrying when a window does not overlap the previous one,
   4. runs integrity checks. The result says honestly whether the capture is complete; callers must not claim otherwise. */
(() => {
  const CS = globalThis.ChatSaver;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const frame = () => new Promise(r => { let d = false; const f = () => { if (!d) { d = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 50); });
  const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
  const cancelled = () => Object.assign(new Error('Scan cancelled'), { code: 'CANCELLED' });

  function findScroller(el) {
    for (let p = el && el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY; if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return document.scrollingElement || document.documentElement;
  }
  /** Resolves once the page has stopped changing for `quiet` ms (or after `max` ms). */
  async function settle(root, { quiet = 60, min = 30, max = 700 } = {}) {
    const target = root === document.scrollingElement || root === document.documentElement ? document.body : root; const t0 = performance.now(); let last = t0;
    const mo = new MutationObserver(() => { last = performance.now(); }); mo.observe(target, { childList: true, subtree: true, characterData: true });
    try { await frame(); for (;;) { const now = performance.now(); if ((now - last >= quiet && now - t0 >= min) || now - t0 >= max) break; await sleep(20); } } finally { mo.disconnect(); }
  }

  async function scan({ onProgress = () => {}, signal } = {}) {
    const adapter = CS.adapters.forPage(); if (!adapter) throw new Error('This page is not a supported chat.');
    const site = CS.sites.byId(adapter.id), t0 = performance.now(), issues = [], notes = [], stats = { steps: 0, virtualized: false };
    const check = () => { if (signal && signal.aborted) throw cancelled(); };
    const say = (phase, message, percent) => onProgress({ phase, message, percent, found: found() });
    const read = () => adapter.getMessages(document).map(m => {
      const text = m.contentEls.map(e => e.textContent || '').join('\n');
      return { m, len: text.length, key: m.key ? 'id:' + m.key : `fp:${m.role}:${text.length}:${hash(text)}` };
    });
    let list = []; const found = () => list.length;
    const toItem = e => ({ key: e.key, role: e.m.role, turn: e.m.turn, len: e.len, ...CS.domToAst.convertMessage(e.m) });

    const first = read();
    if (adapter.isGenerating && adapter.isGenerating(document)) issues.push({ code: 'streaming', severity: 'error', message: `${site.name} is still writing a reply, so the last message is not final yet. Wait for it to finish and scan again.` });
    if (!first.length) return finish([], { code: 'no-messages', severity: 'error', message: 'No messages were found on this page. Open a conversation and let it finish loading.' });

    const scroller = findScroller(first[0].m.el), start = { fromBottom: scroller.scrollHeight - scroller.scrollTop };
    const maxTop = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const jump = async (top, o) => { scroller.scrollTo({ top, behavior: 'instant' }); await settle(scroller, o); check(); };
    let topReached = false, bottomReached = false, gap = false;

    try {
      // 1. load everything above (older messages may be fetched when the top is reached)
      say('top', 'Loading earlier messages…', 2); let prevH = -1, prevN = -1, stable = 0;
      for (let round = 0; round < 80; round++) {
        await jump(0, { quiet: 140, max: 1800 }); const n = adapter.getMessages(document).length, h = scroller.scrollHeight;
        if (h === prevH && n === prevN) { if (++stable >= 1) break; } else stable = 0; prevH = h; prevN = n;
        say('top', `Loading earlier messages… (${n} so far)`, 2 + Math.min(8, round));
      }
      topReached = scroller.scrollTop <= 2 && stable >= 1;
      if (!topReached) issues.push({ code: 'top-not-reached', severity: 'error', message: 'The start of the conversation could not be reached, so earlier messages may be missing.' });

      // 2. is the list virtualised? (compare what is in the DOM at the top with what is there at the bottom)
      const topSnap = read(); await jump(maxTop(), { quiet: 120, max: 1500 }); const botSnap = read();
      stats.virtualized = !(topSnap.length === botSnap.length && topSnap.every((x, i) => x.key === botSnap[i].key));

      if (!stats.virtualized) {
        say('read', 'Reading messages…', 20); bottomReached = scroller.scrollTop >= maxTop() - 2 || maxTop() === 0;
        const entries = botSnap; for (let i = 0; i < entries.length; i++) { check(); list.push(toItem(entries[i])); if (i % 6 === 5) { say('read', `Reading messages… ${i + 1} of ${entries.length}`, 20 + 70 * (i + 1) / entries.length); await frame(); } }
      } else {
        // 3. virtualised: walk top -> bottom, stitching overlapping windows
        const merge = (win, allowGap) => {
          if (!win.length) return true; if (!list.length) { win.forEach(w => list.push(toItem(w))); return true; }
          let best = { q: -1, k: 0 };
          for (let q = list.length - 1; q >= 0; q--) {
            if (list[q].key !== win[0].key) continue; let k = 0; while (k < win.length && q + k < list.length && list[q + k].key === win[k].key) k++;
            if ((q + k === list.length || k === win.length) && k > best.k) best = { q, k };
          }
          if (best.k > 0) { for (let i = 0; i < best.k; i++) if (win[i].len > list[best.q + i].len) list[best.q + i] = toItem(win[i]);   // keep the fullest rendering
            win.slice(best.k).forEach(w => list.push(toItem(w))); return true; }
          if (allowGap) win.forEach(w => list.push(toItem(w))); return false;
        };
        await jump(0, { quiet: 100, max: 1500 }); merge(read(), true);
        for (let guard = 0; guard < 4000; guard++) {
          check(); const max = maxTop(), from = scroller.scrollTop;
          if (from >= max - 2) { bottomReached = true; break; }
          say('scan', `Scanning conversation… ${found()} messages found`, 10 + 85 * (max ? from / max : 1));
          const base = Math.max(120, Math.floor(scroller.clientHeight * 0.6)); let ok = false;
          for (let tries = 0; tries < 4 && !ok; tries++) {
            const to = Math.min(maxTop(), from + base / 2 ** tries); await jump(to, { quiet: 50, max: 900 }); stats.steps++;
            ok = merge(read(), tries === 3); if (!ok && tries === 3) gap = true;
          }
          if (scroller.scrollTop <= from + 1 && scroller.scrollTop < maxTop() - 2) break;                      // scroller is stuck
        }
        bottomReached = scroller.scrollTop >= maxTop() - 2;
      }
    } finally {
      try { scroller.scrollTo({ top: Math.max(0, scroller.scrollHeight - start.fromBottom), behavior: 'instant' }); } catch { /* page navigated away */ }
    }
    if (!bottomReached) issues.push({ code: 'bottom-not-reached', severity: 'error', message: 'The end of the conversation could not be reached, so later messages may be missing.' });
    if (gap) issues.push({ code: 'gap', severity: 'error', message: 'Part of the conversation scrolled past too quickly to be stitched together, so some messages in the middle may be missing.' });

    // 4. integrity: the site's own turn numbers must be gap-free; the page must not have changed under us
    if (list.length && list.every(x => Number.isFinite(x.turn))) {
      list = list.map((x, i) => ({ x, i })).sort((a, b) => a.x.turn - b.x.turn || a.i - b.i).map(o => o.x);
      const turns = new Set(list.map(x => x.turn)), lo = Math.min(...turns), hi = Math.max(...turns); let missing = 0; for (let t = lo; t <= hi; t++) if (!turns.has(t)) missing++;
      if (missing) issues.push({ code: 'turn-gap', severity: 'error', message: `${missing} conversation turn${missing === 1 ? '' : 's'} between the first and last message were not captured.` });
    }
    if (!stats.virtualized) { const again = read(); if (again.length !== list.length) issues.push({ code: 'changed', severity: 'warning', message: 'The conversation changed while it was being read (a new message arrived). Scan again to include it.' }); }
    return finish(list);

    function finish(items, extra) {
      if (extra) issues.push(extra);
      const kept = items.filter(x => x.blocks.length), dropped = items.length - kept.length;
      if (dropped) notes.push(`${dropped} message${dropped === 1 ? ' has' : 's have'} no text (for example images or files only) and ${dropped === 1 ? 'was' : 'were'} skipped.`);
      const messages = kept.map((x, i) => ({ id: `m${i}`, index: i, key: x.key, role: x.role, blocks: x.blocks, codeBlocks: x.codeBlocks, preview: CS.ast.preview(x.blocks) }));
      return { site: { id: site.id, name: site.name }, title: adapter.getTitle(document), url: location.href, extractedAt: new Date().toISOString(), messages, messageCount: messages.length,
        codeBlockCount: messages.reduce((n, m) => n + m.codeBlocks, 0),
        integrity: { complete: !issues.some(i => i.severity === 'error'), issues, notes, stats: { ...stats, ms: Math.round(performance.now() - t0), topReached, bottomReached } } };
    }
  }
  CS.scanner = { scan, findScroller, settle };
})();
