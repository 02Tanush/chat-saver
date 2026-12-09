# Chat Saver

A local-first browser extension (Manifest V3) for saving ChatGPT and Claude conversations as clean **PDF** or **Markdown** files. Everything runs locally in your browser with no servers, accounts, or analytics.

## Installation (Chrome / Edge / Brave)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this `chat-saver` directory.
3. Open a conversation on `chatgpt.com` or `claude.ai` (refresh any already-open tabs) and click the Chat Saver toolbar icon.

For Firefox 115+, rename `manifest.firefox.json` to `manifest.json` and load it via `about:debugging` → **Load Temporary Add-on** (experimental / untested).

## Features

- **Full-conversation scanning:** Automatically scrolls through long, lazy-loaded, or virtualised conversations and stitches message windows together without duplicates.
- **Integrity checks:** Verifies that the top and bottom of the thread were reached, windows stitched cleanly, turn numbers have no gaps (on ChatGPT), and the assistant is not mid-reply. Incomplete scans warn you before saving.
- **Message selection:** Export the whole conversation or pick specific messages (supports Select All, Deselect All, and Shift+click range selection).
- **Markdown & PDF export:** Converts DOM content into a structured AST (headings, lists, tables, blockquotes, code blocks with language tags, inline formatting, links, and TeX math) before rendering to Markdown or PDF.
- **Custom offline PDF engine:** Built with zero external dependencies using embedded TrueType subsets (`DejaVu Sans` and `DejaVu Sans Mono`) so PDF text is selectable, searchable, and copyable. Supports A4/Letter, page numbers, clickable links, wrapped code blocks, and auto-sized tables with repeated headers across pages.
- **Confirmed downloads:** Uses `chrome.downloads` to save files with sanitized chat titles, optional rename-before-export, and real download status feedback.

## Project Structure

```text
manifest.json           # Chrome/Chromium Manifest V3 config
manifest.firefox.json   # Experimental Firefox manifest
fonts/                  # DejaVu Sans & Sans Mono subsets + LICENSE-DejaVu.txt
tools/build-fonts.sh    # Script to regenerate font subsets (requires fonttools)
src/
  shared/               # Namespace, site config, storage, AST, formatting, download helpers
  content/              # DOM-to-AST converter, scroller/scanner, site adapters
  pdf/                  # TrueType subsetter, PDF writer, and layout/pagination engine
  exporters/            # Markdown and PDF exporters
  popup/                # Extension popup UI
tests/                  # Unit tests (Node) and E2E tests (Chromium)
```

### Adding a New Site

1. Add the site entry in `src/shared/sites.js`.
2. Add its URL pattern to `host_permissions` and `content_scripts.matches` in `manifest.json`.
3. Implement an adapter following the contract in `src/content/adapters/base.js` and register it with `ChatSaver.adapters.register(...)`.

## Testing

```bash
# Unit tests (requires poppler: pdftotext, pdfinfo, pdffonts, pdftoppm)
node tests/unit.js

# End-to-end tests in Chromium (requires playwright)
NODE_PATH=<path-to-playwright> node tests/e2e.js
```

## Known Limitations

- **Fonts:** Embedded subsets cover Latin, Greek, Cyrillic, common symbols, arrows, math, and currency. Emoji, CJK, and RTL/complex-shaping scripts (Arabic, Indic, Hebrew) fall back to replacement glyphs in PDF exports (Markdown preserves them).
- **Media & special blocks:** Images are exported as `[image: alt]` placeholders. Claude thinking blocks, artifacts, and tool-use panels are not specially formatted, and table `rowspan` is not supported.
- **Math:** Exported as TeX source (`$...$`) in Markdown and monospaced TeX in PDFs.
- **Popup behavior:** Keep the extension popup open while scanning and exporting; clicking outside closes Chrome popups.
