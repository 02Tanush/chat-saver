/* Background service worker. Deliberately small in Stage 1: it only shows, on the toolbar button, whether the current tab is a supported chat site.
   (Extraction runs in the content script, exporting in the popup; the worker never sees conversation data.) */
importScripts('../shared/namespace.js', '../shared/sites.js');
const CS = globalThis.ChatSaver;
async function mark(tabId, url) {
  const site = CS.sites.detect(url);
  try { await CS.api.action.setTitle({ tabId, title: site ? `Chat Saver: save this ${site.name} chat` : 'Chat Saver: open a supported chat to save it' }); } catch { /* tab closed */ }
}
CS.api.tabs.onUpdated.addListener((tabId, change, tab) => { if (change.url || change.status === 'complete') mark(tabId, tab.url); });
CS.api.tabs.onActivated.addListener(async ({ tabId }) => { try { const t = await CS.api.tabs.get(tabId); mark(tabId, t.url); } catch { /* ignore */ } });
