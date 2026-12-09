/* Picks the adapter for the current page. Returns null on unsupported sites (callers handle that gracefully). */
(() => {
  const CS = globalThis.ChatSaver;
  CS.adapters.forPage = (url = location.href) => { const site = CS.sites.detect(url); return site ? (CS.adapters.all[site.id] || null) : null; };
})();
