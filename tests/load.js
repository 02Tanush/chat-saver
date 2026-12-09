// Loads the extension's browser-side modules into Node (they are plain IIFEs that attach to globalThis.ChatSaver).
const path = require('path'), fs = require('fs'); const root = path.resolve(__dirname, '..');
globalThis.ChatSaver = globalThis.ChatSaver || {};
for (const f of ['shared/namespace.js', 'shared/sites.js', 'shared/ast.js', 'shared/format.js', 'shared/markdown-render.js', 'pdf/ttf.js', 'pdf/pdf-writer.js', 'pdf/pdf-layout.js', 'exporters/markdown.js', 'exporters/pdf.js']) require(path.join(root, 'src', f));
globalThis.ChatSaver.pdf.fontLoader = async name => new Uint8Array(fs.readFileSync(path.join(root, 'fonts', name)));
module.exports = globalThis.ChatSaver;
