/* ChatGPT (chatgpt.com). Messages carry data-message-author-role and data-message-id; each conversation turn sits in an element whose
   data-testid is "conversation-turn-<n>". Assistant text lives in ".markdown" blocks; user text in ".whitespace-pre-wrap". */
(() => {
  const CS = globalThis.ChatSaver;
  const STOP = 'button[data-testid="stop-button"], button[aria-label="Stop streaming"], button[aria-label="Stop generating"], .result-streaming';
  CS.adapters.register({
    id: 'chatgpt',
    getTitle: doc => CS.adapters.cleanTitle(doc.title, /^ChatGPT$/i, 'Untitled ChatGPT chat'),
    isGenerating: doc => !!doc.querySelector(STOP),
    getMessages(doc) {
      const out = [];
      doc.querySelectorAll('[data-message-author-role]').forEach(el => {
        const role = el.getAttribute('data-message-author-role');
        if (role !== 'user' && role !== 'assistant') return;                                  // skip tool/system rows
        let contentEls;
        if (role === 'assistant') { const md = CS.adapters.outermost([...el.querySelectorAll('.markdown')], x => x); contentEls = md.length ? md : [el]; }
        else contentEls = [el.querySelector('.whitespace-pre-wrap') || el];
        const turnEl = el.closest('[data-testid^="conversation-turn-"]'), n = turnEl ? parseInt(turnEl.getAttribute('data-testid').replace(/\D+/g, ''), 10) : NaN;
        out.push({ el, role, contentEls, key: el.getAttribute('data-message-id') || null, turn: Number.isFinite(n) ? n : null });
      });
      return CS.adapters.outermost(out);
    }
  });
})();
