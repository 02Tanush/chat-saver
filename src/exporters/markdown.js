/* Markdown exporter: conversation model -> .md bytes. Pure and local; the real work is in shared/markdown-render.js. */
(() => {
  const CS = globalThis.ChatSaver; CS.exporters = CS.exporters || {};
  CS.exporters.markdown = {
    id: 'markdown', ext: 'md', mime: 'text/markdown;charset=utf-8',
    async build(conv, opts = {}) {
      if (opts.onProgress) opts.onProgress({ phase: 'render', done: 0, total: 1 });
      const text = CS.markdown.render(conv); if (opts.onProgress) opts.onProgress({ phase: 'render', done: 1, total: 1 });
      return { bytes: new TextEncoder().encode(text), text, mime: this.mime, ext: this.ext, warnings: [] };
    }
  };
})();
