/* Claude (claude.ai). User turns carry data-testid="user-message"; assistant turns use the "font-claude-message" / "font-claude-response" container.
   Claude puts no message id in the DOM, so the scanner identifies messages by a content fingerprint. Consecutive assistant blocks inside the
   same turn wrapper ([data-test-render-count]) are merged into one message. */
(() => {
  const CS = globalThis.ChatSaver;
  const USER = '[data-testid="user-message"]', BOT = '.font-claude-message, .font-claude-response, [data-testid="assistant-message"]';
  const STOP = 'button[aria-label="Stop response"], button[aria-label="Stop Response"], [data-is-streaming="true"]';
  CS.adapters.register({
    id: 'claude',
    getTitle: doc => CS.adapters.cleanTitle(doc.title, /\s*[-|–]\s*Claude\s*$|^Claude$/i, 'Untitled Claude chat'),
    isGenerating: doc => !!doc.querySelector(STOP),
    getMessages(doc) {
      const raw = [];
      doc.querySelectorAll(`${USER}, ${BOT}`).forEach(el => raw.push({ el, role: el.matches(USER) ? 'user' : 'assistant', contentEls: [el], key: null, turn: null }));
      const out = []; let prevTurn = null;
      for (const m of CS.adapters.outermost(raw)) {
        const turn = m.el.closest('[data-test-render-count]'), prev = out[out.length - 1];
        if (prev && turn && turn === prevTurn && prev.role === m.role && m.role === 'assistant') prev.contentEls.push(m.el); else out.push(m);
        prevTurn = turn;
      }
      return out;
    }
  });
})();
