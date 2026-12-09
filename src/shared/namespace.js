/* Shared namespace + browser API shim. Every script (content, popup, worker) is a classic script that attaches to globalThis.ChatSaver,
   so the same files run unchanged in Chrome (chrome.*) and Firefox (browser.*). */
(() => {
  const CS = (globalThis.ChatSaver = globalThis.ChatSaver || {});
  CS.api = globalThis.browser ?? globalThis.chrome;      // Firefox exposes promise-based `browser`; Chrome MV3's `chrome` is promise-based too
  CS.VERSION = '0.2.0';
  CS.MSG = { INFO: 'chatsaver:info' };                 // one-shot popup -> content script request
  CS.PORT_SCAN = 'chatsaver:scan';                    // long-lived port used for the (scrolling) full scan, so progress can stream and the popup can cancel
})();
