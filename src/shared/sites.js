/* Supported-site registry. Pure data + URL matching (no DOM), so the popup, worker and content scripts all share one source of truth.
   To support a new site: add an entry here, add its host to manifest.json, and write an adapter in src/content/adapters/. */
(() => {
  const CS = globalThis.ChatSaver;
  const SITES = [
    { id: 'chatgpt', name: 'ChatGPT', hosts: ['chatgpt.com'] },
    { id: 'claude', name: 'Claude', hosts: ['claude.ai'] }
  ];
  CS.sites = {
    list: SITES,
    byId: id => SITES.find(s => s.id === id) || null,
    /** Returns the supported site for a URL string, or null (unsupported / not a web page). */
    detect(url) {
      try { const u = new URL(url); if (u.protocol !== 'https:') return null; return SITES.find(s => s.hosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h))) || null; }
      catch { return null; }
    }
  };
})();
