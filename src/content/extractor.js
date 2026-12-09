/* Extraction facade. info() is a cheap look at what is in the DOM right now (no scrolling, no conversion);
   scan() runs the full scroll-and-harvest (scanner.js) and returns the conversation model:
   { site, title, url, extractedAt, messages:[{id,index,key,role,blocks,codeBlocks,preview}], messageCount, codeBlockCount, integrity:{complete,issues,notes,stats} } */
(() => {
  const CS = globalThis.ChatSaver; let running = false;
  CS.extractor = {
    info() {
      const adapter = CS.adapters.forPage(); if (!adapter) return null; const site = CS.sites.byId(adapter.id), msgs = adapter.getMessages(document);
      return { site: { id: site.id, name: site.name }, title: adapter.getTitle(document), messageCount: msgs.length, codeBlockCount: msgs.reduce((n, m) => n + m.contentEls.reduce((k, e) => k + e.querySelectorAll('pre').length, 0), 0),
        generating: !!(adapter.isGenerating && adapter.isGenerating(document)) };
    },
    async scan(opts) {
      if (running) throw Object.assign(new Error('A scan is already running on this tab.'), { code: 'BUSY' });
      running = true; try { return await CS.scanner.scan(opts); } finally { running = false; }
    }
  };
})();
