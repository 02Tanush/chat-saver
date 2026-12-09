/* Popup controller. Flow: detect site -> (on save, or when "Selected messages" is chosen) run the full scan in the page over a port with live progress ->
   check integrity -> build the PDF/Markdown locally -> download and confirm it really finished. Nothing is claimed that has not happened. */
(() => {
  const CS = globalThis.ChatSaver; const $ = id => document.getElementById(id);
  const show = name => ['loading', 'ready', 'empty'].forEach(v => ($('view-' + v).hidden = v !== name));
  const S = { tabId: null, site: null, info: null, conv: null, sel: new Set(), nameEdited: false, busy: false, cancelled: false, port: null, pending: null, acceptPartial: false, lastClick: -1, lastDownload: null };
  CS.pdf.fontLoader = async name => new Uint8Array(await (await fetch(CS.api.runtime.getURL('fonts/' + name))).arrayBuffer());

  function setStatus(state, text, { percent = null, cancel = false, folder = false } = {}) {
    $('status').dataset.state = state; $('status-text').textContent = text; const fill = $('bar-fill');
    if (percent == null) { fill.classList.remove('det'); fill.style.width = ''; } else { fill.classList.add('det'); fill.style.width = Math.max(2, Math.min(100, percent)) + '%'; }
    $('btn-cancel').hidden = !cancel; $('btn-folder').hidden = !folder;
  }
  const setBusy = on => { S.busy = on; for (const id of ['btn-pdf', 'btn-md', 'btn-rescan', 'btn-anyway', 'sel-all', 'sel-none']) $(id).disabled = on; $('fname').disabled = on; };
  const scope = () => document.querySelector('input[name=scope]:checked')?.value || 'all';
  const tell = msg => CS.api.tabs.sendMessage(S.tabId, msg);
  const errText = e => (e.code === 'CANCELLED' ? 'Cancelled. Nothing was saved.' : `Could not read the conversation: ${e.message}`);

  function showUnsupported(host) {
    show('empty'); $('site-pill').hidden = true;
    $('empty-h').textContent = host ? 'This page is not a supported chat' : 'Open an AI chat to save it';
    $('empty-p').textContent = 'Chat Saver works on these websites. Open a conversation there, then click the extension again.';
    $('site-list').innerHTML = CS.sites.list.map(s => `<li>${s.name}<span>${s.hosts[0]}</span></li>`).join('');
  }
  function showReload(site) {
    show('empty'); $('site-pill').hidden = true; $('empty-h').textContent = `Reload this ${site.name} tab`;
    $('empty-p').textContent = 'The tab was opened before Chat Saver was installed or updated. Refresh the page, then try again.'; $('site-list').innerHTML = '';
  }

  // ---- page info ----------------------------------------------------------------------------------------------------------
  async function refresh() {
    show('loading');
    const [tab] = await CS.api.tabs.query({ active: true, currentWindow: true }); S.tabId = tab?.id ?? null;
    const site = tab?.url ? CS.sites.detect(tab.url) : null; S.site = site;
    if (!site) { let host = ''; try { host = new URL(tab.url).hostname; } catch { /* no URL */ } return showUnsupported(host); }
    let res; try { res = await tell({ type: CS.MSG.INFO }); } catch { return showReload(site); }
    if (!res?.ok || !res.info) return showUnsupported(site.hosts[0]);
    const i = (S.info = res.info); S.conv = null; S.sel = new Set(); S.acceptPartial = false; S.pending = null;
    const st = await CS.storage.getSettings(); $('pagesize').value = st.pageSize;
    $('site-pill').textContent = i.site.name; $('site-pill').hidden = false; $('chat-title').textContent = i.title; $('st-site').textContent = i.site.name;
    $('st-msgs').textContent = i.messageCount; $('st-msgs-l').textContent = 'Messages in page'; $('st-code').textContent = i.codeBlockCount; $('row-check').hidden = true;
    if (!S.nameEdited) $('fname').value = CS.format.baseName(i.title);
    $('warn').hidden = true; $('picker').hidden = true; $('sel-count').hidden = true; document.querySelector('input[name=scope][value=all]').checked = true;
    const none = i.messageCount === 0; $('btn-pdf').disabled = $('btn-md').disabled = none;
    setStatus('idle', none ? 'No messages found yet. Open a conversation and wait for it to load.' : i.generating ? 'The AI is still replying. Wait for it to finish before saving.' : 'Ready. A long chat is scanned automatically when you save.');
    show('ready');
  }

  // ---- full scan ----------------------------------------------------------------------------------------------------------
  function runScan() {
    return new Promise((resolve, reject) => {
      const port = (S.port = CS.api.tabs.connect(S.tabId, { name: CS.PORT_SCAN })); let finished = false;
      const end = (fn, v) => { if (finished) return; finished = true; S.port = null; fn(v); };
      port.onMessage.addListener(m => {
        if (m.type === 'progress') setStatus('working', m.message || 'Scanning…', { percent: m.percent, cancel: true });
        else if (m.type === 'done') { try { port.disconnect(); } catch { /* ok */ } end(resolve, m.conversation); }
        else if (m.type === 'error') { try { port.disconnect(); } catch { /* ok */ } end(reject, Object.assign(new Error(m.message), { code: m.code })); }
      });
      port.onDisconnect.addListener(() => end(reject, new Error('The page stopped responding. Reload the tab and try again.')));
      S.cancelScan = () => { try { port.postMessage({ cmd: 'cancel' }); port.disconnect(); } catch { /* ok */ } end(reject, Object.assign(new Error('Cancelled'), { code: 'CANCELLED' })); };
      setStatus('working', 'Scanning the conversation… the page will scroll while it is read.', { cancel: true }); port.postMessage({ cmd: 'scan' });
    });
  }
  function adopt(conv) {
    const occ = new Map(); conv.messages.forEach(m => { const n = (occ.get(m.key) || 0) + 1; occ.set(m.key, n); m.sk = `${m.key}#${n}`; });
    S.sel = new Set([...S.sel].filter(k => conv.messages.some(m => m.sk === k))); S.conv = conv;
    $('st-msgs-l').textContent = 'Messages found'; $('st-msgs').textContent = conv.messageCount; $('st-code').textContent = conv.codeBlockCount; $('row-check').hidden = false;
    const ok = conv.integrity.complete; $('st-check').textContent = ok ? 'Complete ✓' : 'Incomplete ⚠'; $('st-check').className = ok ? 'ok' : 'bad';
    renderList(); updateSel();
  }
  async function ensureScan(force = false) { if (S.conv && !force) return S.conv; S.conv = null; adopt(await runScan()); return S.conv; }
  function showWarn(conv) {
    $('warn-list').textContent = ''; conv.integrity.issues.filter(i => i.severity === 'error').forEach(i => { const li = document.createElement('li'); li.textContent = i.message; $('warn-list').appendChild(li); }); $('warn').hidden = false;
    setStatus('warn', 'Nothing was saved yet. Scan again, or save what was captured (the file will say it is incomplete).');
  }

  // ---- message picker -----------------------------------------------------------------------------------------------------
  function renderList() {
    const ul = $('msg-list'); ul.textContent = ''; if (!S.conv) return; const frag = document.createDocumentFragment();
    S.conv.messages.forEach((m, i) => {
      const li = document.createElement('li'), lab = document.createElement('label'), cb = document.createElement('input'), who = document.createElement('span'), pv = document.createElement('span');
      cb.type = 'checkbox'; cb.dataset.i = i; cb.checked = S.sel.has(m.sk); who.className = 'who ' + (m.role === 'user' ? 'user' : 'bot'); who.textContent = m.role === 'user' ? 'User' : 'AI';
      pv.className = 'prev'; pv.textContent = m.preview || '(no text)'; lab.append(cb, who, pv); li.appendChild(lab); frag.appendChild(li);
    });
    ul.appendChild(frag);
  }
  function updateSel() {
    const total = S.conv ? S.conv.messages.length : 0; $('sel-text').textContent = `${S.sel.size} of ${total} selected`;
    $('sel-count').textContent = String(S.sel.size); $('sel-count').hidden = !(S.conv && scope() === 'selected');
    if (S.conv) $('msg-list').querySelectorAll('input').forEach(cb => { cb.checked = S.sel.has(S.conv.messages[+cb.dataset.i].sk); });
  }
  $('msg-list').addEventListener('click', e => {
    const cb = e.target; if (!(cb instanceof HTMLInputElement) || !S.conv) return; const i = +cb.dataset.i, msgs = S.conv.messages;
    if (e.shiftKey && S.lastClick >= 0) { const [a, b] = [Math.min(i, S.lastClick), Math.max(i, S.lastClick)]; for (let k = a; k <= b; k++) cb.checked ? S.sel.add(msgs[k].sk) : S.sel.delete(msgs[k].sk); }
    else cb.checked ? S.sel.add(msgs[i].sk) : S.sel.delete(msgs[i].sk);
    S.lastClick = i; updateSel();
  });
  $('sel-all').onclick = () => { if (S.conv) { S.conv.messages.forEach(m => S.sel.add(m.sk)); updateSel(); } };
  $('sel-none').onclick = () => { S.sel.clear(); updateSel(); };
  async function onScopeChange() {
    const sel = scope() === 'selected'; CS.storage.setSettings({ scope: scope() }); $('picker').hidden = !sel; $('sel-count').hidden = !(sel && S.conv);
    if (!sel || S.conv || S.busy) return;
    setBusy(true);
    try { const c = await ensureScan(); updateSel(); setStatus('idle', c.integrity.complete ? `Found ${CS.format.plural(c.messageCount, 'message')}. Tick the ones to save.` : 'Scan finished, but it may be incomplete.'); if (!c.integrity.complete) showWarn(c); }
    catch (e) { setStatus(e.code === 'CANCELLED' ? 'idle' : 'error', errText(e)); document.querySelector('input[name=scope][value=all]').checked = true; $('picker').hidden = true; }
    finally { setBusy(false); }
  }
  document.querySelectorAll('input[name=scope]').forEach(r => r.addEventListener('change', onScopeChange));

  // ---- export -------------------------------------------------------------------------------------------------------------
  async function exportAs(exporter, label) {
    S.pending = { exporter, label }; S.cancelled = false; setBusy(true); $('warn').hidden = true; S.lastDownload = null;
    try {
      const conv = await ensureScan(false);
      if (!conv.messageCount) throw new Error('There are no messages to save yet.');
      if (!conv.integrity.complete && !S.acceptPartial) { showWarn(conv); return; }
      const sel = scope() === 'selected'; let msgs = conv.messages;
      if (sel) { msgs = conv.messages.filter(m => S.sel.has(m.sk)); if (!msgs.length) throw new Error('Select at least one message first.'); }
      const out = { ...conv, messages: msgs, messageCount: msgs.length, codeBlockCount: msgs.reduce((n, m) => n + m.codeBlocks, 0), subset: sel ? { selected: msgs.length, total: conv.messages.length } : null };
      setStatus('working', `Building ${label}…`, { percent: 0, cancel: true });
      const pageSize = $('pagesize').value; CS.storage.setSettings({ pageSize });
      const built = await exporter.build(out, { pageSize, isCancelled: () => S.cancelled, onProgress: p => {
        if (p.phase === 'layout') setStatus('working', `Laying out page ${p.pages} (message ${p.done} of ${p.total})…`, { percent: 100 * p.done / p.total, cancel: true });
        else if (p.phase === 'finalize') setStatus('working', 'Embedding fonts and finishing the PDF…', { percent: 98, cancel: true }); } });
      const fileName = CS.format.fileName($('fname').value || CS.format.baseName(conv.title), built.ext);
      setStatus('working', `Saving ${fileName}…`);
      const saved = await CS.download.save({ bytes: built.bytes, mime: built.mime, fileName });
      const notes = [...built.warnings, ...(conv.integrity.complete ? [] : ['Saved as an incomplete export, and the file says so.']), ...conv.integrity.issues.filter(i => i.severity === 'warning').map(i => i.message), ...conv.integrity.notes];
      const detail = [built.pageCount ? CS.format.plural(built.pageCount, 'page') : null, CS.format.bytes(saved.size)].filter(Boolean).join(' · ');
      if (saved.confirmed) { S.lastDownload = saved.id; setStatus('success', `Saved ${saved.fileName} (${detail})${notes.length ? '. ' + notes.join(' ') : ''}`, { folder: true }); }
      else setStatus('success', `Download of ${saved.fileName} started (${detail}). This browser cannot confirm it finished; check your downloads.${notes.length ? ' ' + notes.join(' ') : ''}`);
      S.acceptPartial = false;
    } catch (e) {
      if (e.code === 'CANCELLED') setStatus('idle', 'Cancelled. Nothing was saved.'); else setStatus('error', `Could not save: ${e.message}`);
    } finally { setBusy(false); }
  }

  $('btn-md').onclick = () => exportAs(CS.exporters.markdown, 'Markdown');
  $('btn-pdf').onclick = () => exportAs(CS.exporters.pdf, 'PDF');
  $('btn-cancel').onclick = () => { S.cancelled = true; if (S.cancelScan && S.port) S.cancelScan(); };
  $('btn-folder').onclick = () => { if (S.lastDownload != null) CS.download.show(S.lastDownload); };
  $('fname').addEventListener('input', () => { S.nameEdited = true; });
  $('btn-rescan').onclick = async () => {
    S.conv = null; S.acceptPartial = false; $('warn').hidden = true; setBusy(true);
    try { const c = await ensureScan(true); updateSel(); if (!c.integrity.complete) showWarn(c); else setStatus('idle', `Scan complete: ${CS.format.plural(c.messageCount, 'message')}. Press save to continue.`); }
    catch (e) { setStatus(e.code === 'CANCELLED' ? 'idle' : 'error', errText(e)); } finally { setBusy(false); }
  };
  $('btn-anyway').onclick = () => { S.acceptPartial = true; if (S.pending) exportAs(S.pending.exporter, S.pending.label); };

  CS.popup = { refresh, state: S };                           // lets the automated tests re-run detection
  refresh().catch(() => showUnsupported(''));
})();
