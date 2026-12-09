/* Storage manager: the only module that touches browser storage. Holds small preferences only; conversations are never stored. */
(() => {
  const CS = globalThis.ChatSaver; const KEY = 'settings';
  const DEFAULTS = { scope: 'all', pageSize: 'A4' };      // scope: 'all' = whole conversation, 'selected' = chosen messages
  CS.storage = {
    DEFAULTS,
    async getSettings() { try { const r = await CS.api.storage.local.get(KEY); return { ...DEFAULTS, ...(r[KEY] || {}) }; } catch { return { ...DEFAULTS }; } },
    async setSettings(patch) { try { const cur = await this.getSettings(); await CS.api.storage.local.set({ [KEY]: { ...cur, ...patch } }); } catch { /* preferences are optional */ } }
  };
})();
