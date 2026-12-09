/* Saves bytes as a file through the browser's downloads API and only reports success when the browser says the download COMPLETED.
   If the downloads API is unavailable it falls back to a link click, which cannot be confirmed, and says so (confirmed:false). */
(() => {
  const CS = globalThis.ChatSaver;
  function waitFor(dl, id, timeoutMs) {
    return new Promise((resolve, reject) => {
      let timer; const done = (fn, v) => { clearTimeout(timer); dl.onChanged.removeListener(on); fn(v); };
      const look = async () => { const [it] = await dl.search({ id }); if (!it) return done(reject, new Error('The browser lost track of the download.'));
        if (it.state === 'complete') done(resolve, it); else if (it.state === 'interrupted') done(reject, new Error(`The browser could not save the file (${String(it.error || 'interrupted').replace(/_/g, ' ').toLowerCase()}).`)); };
      const on = d => { if (d.id === id && d.state && d.state.current !== 'in_progress') look().catch(e => done(reject, e)); };
      dl.onChanged.addListener(on); timer = setTimeout(() => done(reject, new Error('The download did not finish in time.')), timeoutMs); look().catch(e => done(reject, e));
    });
  }
  CS.download = {
    forceAnchor: false,
    /** @returns {Promise<{fileName:string, id:number|null, confirmed:boolean, size:number}>} rejects on any failure */
    async save({ bytes, mime, fileName, timeoutMs = 120000 }) {
      const blob = new Blob([bytes], { type: mime }), url = URL.createObjectURL(blob), dl = CS.api && CS.api.downloads;
      try {
        if (dl && dl.download && !this.forceAnchor) {
          let id; try { id = await dl.download({ url, filename: fileName, conflictAction: 'uniquify', saveAs: false }); } catch (e) { throw new Error(`The browser rejected the download: ${e.message || e}`); }
          if (id === undefined) throw new Error('The browser did not start the download.');
          const it = await waitFor(dl, id, timeoutMs); const base = String(it.filename || fileName).split(/[\\/]/).pop();
          if (it.exists === false) throw new Error('The file was saved but is no longer on disk.');
          return { fileName: base, id, confirmed: true, size: it.fileSize || blob.size };
        }
        const a = document.createElement('a'); a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove(); await new Promise(r => setTimeout(r, 1500));
        return { fileName, id: null, confirmed: false, size: blob.size };
      } finally { setTimeout(() => URL.revokeObjectURL(url), 15000); }
    },
    show(id) { try { CS.api.downloads.show(id); } catch { /* not supported */ } }
  };
})();
