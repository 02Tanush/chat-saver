/* Content script entry. Answers the popup (one-shot info, and a long-lived port for the full scan). It reads the page and replies only to the popup. */
(() => {
  const CS = globalThis.ChatSaver; if (CS.__contentStarted) return; CS.__contentStarted = true;
  CS.api.runtime.onMessage.addListener((msg, _s, reply) => {
    try { if (msg && msg.type === CS.MSG.INFO) { reply({ ok: true, info: CS.extractor.info() }); return false; } } catch (e) { reply({ ok: false, error: String(e && e.message || e) }); }
    return false;
  });
  CS.api.runtime.onConnect.addListener(port => {
    if (port.name !== CS.PORT_SCAN) return;
    const ac = new AbortController(); let open = true; port.onDisconnect.addListener(() => { open = false; ac.abort(); });
    const send = m => { if (open) { try { port.postMessage(m); } catch { /* popup closed */ } } };
    port.onMessage.addListener(async msg => {
      if (msg && msg.cmd === 'cancel') return ac.abort();
      if (!msg || msg.cmd !== 'scan') return;
      try { const conversation = await CS.extractor.scan({ signal: ac.signal, onProgress: p => send({ type: 'progress', ...p }) }); send({ type: 'done', conversation }); }
      catch (e) { send({ type: 'error', code: e.code || 'ERROR', message: String(e && e.message || e) }); }
    });
  });
})();
