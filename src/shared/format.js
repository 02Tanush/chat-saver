/* Formatting utilities shared by the exporters and popup: file names, dates, pluralising. */
(() => {
  const CS = globalThis.ChatSaver;
  const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  CS.format = {
    /** Makes any string a safe file name base (no extension): removes characters Windows/macOS/Linux reject, control characters, trailing dots/spaces,
        reserved device names; collapses whitespace; limits length; never returns an empty string. Spaces and letters are kept ("Python Programming Help"). */
    sanitizeFileName(name, fallback = 'Chat') {
      let s = String(name ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F\u0080-\u009F]/g, ' ').replace(/[<>:"/\\|?*]/g, ' ').replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
        .replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
      if ([...s].length > 120) s = [...s].slice(0, 120).join('').trim().replace(/[. ]+$/, '');
      if (!s || RESERVED.test(s)) s = s ? `${s} chat` : fallback; return s;
    },
    /** Default name from a conversation title. */
    baseName(title) { return this.sanitizeFileName(title, 'Untitled chat'); },
    /** "Python Help" + "pdf" -> "Python Help.pdf" (never doubles an extension the user typed). */
    fileName(base, ext) { let b = this.sanitizeFileName(base, 'Untitled chat'); const e = '.' + ext; if (b.toLowerCase().endsWith(e)) b = b.slice(0, -e.length).trim() || 'Untitled chat'; return b + e; },
    date(d = new Date()) { return d.toISOString().slice(0, 10); },
    plural(n, one, many = one + 's') { return `${n} ${n === 1 ? one : many}`; },
    bytes(n) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`; }
  };
})();
