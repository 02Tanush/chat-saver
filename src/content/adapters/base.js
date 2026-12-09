/* Adapter contract. Every chat website gets one adapter object:
     id               matches the id in shared/sites.js
     getTitle(doc)    conversation title
     getMessages(doc) -> [{ el, role:'user'|'assistant', contentEls:[Element], key?, turn? }]  in page order, only what is in the DOM right now
                         key  = stable id the site puts on the message (lets the scanner de-duplicate exactly); omit if the site has none (a content fingerprint is used)
                         turn = the site's own running turn number (lets the scanner prove nothing is missing); omit if unknown
     isGenerating(doc) true while the AI is still writing (the text is not final yet)
   `el` is the message container; `contentEls` are the elements whose content is converted. */
(() => {
  const CS = globalThis.ChatSaver;
  CS.adapters = { all: {}, register(a) { this.all[a.id] = a; } };
  /** Drops elements that sit inside another matched element, so nothing is captured twice. */
  CS.adapters.outermost = (items, get = x => x.el) => items.filter(a => !items.some(b => b !== a && get(b).contains(get(a))));
  CS.adapters.cleanTitle = (t, suffixRe, fallback) => { const s = String(t || '').replace(suffixRe, '').trim(); return s || fallback; };
})();
