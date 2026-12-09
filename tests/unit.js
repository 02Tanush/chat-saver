// Unit tests (Node, no browser): file names, Markdown renderer edge cases, PDF engine output (validated with poppler tools).
const assert = require('assert'), fs = require('fs'), cp = require('child_process'), os = require('os'), path = require('path');
const CS = require('./load.js'); const { conversation } = require('./sample-conv.js');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  PASS', n); } catch (e) { fail++; console.log('  FAIL', n, '\n      ', String(e.message).split('\n').slice(0, 4).join('\n       ')); } };
const T = (text, f = {}) => ({ text, ...f }), P = (...r) => ({ t: 'p', runs: r.map(x => (typeof x === 'string' ? T(x) : x)) });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-unit-')), sh = (c, a) => cp.execFileSync(c, a, { encoding: 'utf8', maxBuffer: 1 << 28 });
(async () => {
  console.log('File names');
  const F = CS.format;
  await t('keeps readable names and adds the extension', () => { assert.strictEqual(F.fileName('Python Programming Help', 'pdf'), 'Python Programming Help.pdf'); assert.strictEqual(F.fileName('Python Programming Help', 'md'), 'Python Programming Help.md'); });
  await t('removes invalid characters', () => assert.strictEqual(F.sanitizeFileName('a/b\\c:d*e?f"g<h>i|j'), 'a b c d e f g h i j'));
  await t('never empty; reserved names and dots handled', () => { for (const bad of ['', '   ', '...', '///', null, undefined]) assert(F.sanitizeFileName(bad).length > 0, String(bad)); assert.notStrictEqual(F.sanitizeFileName('CON').toLowerCase(), 'con'); assert.strictEqual(F.sanitizeFileName('.hidden. '), 'hidden'); });
  await t('limits length, keeps unicode, strips control chars', () => { assert(F.sanitizeFileName('x'.repeat(500)).length <= 120); assert.strictEqual(F.sanitizeFileName('Entropie über ΔS ≥ 0'), 'Entropie über ΔS ≥ 0'); assert.strictEqual(F.sanitizeFileName('a\u0000b\nc'), 'a b c'); });
  await t('does not double an extension the user typed', () => assert.strictEqual(F.fileName('notes.pdf', 'pdf'), 'notes.pdf'));

  console.log('Markdown renderer');
  const md = blocks => CS.markdown.blocks(blocks, {});
  await t('nested inline styles group correctly (bold containing italic)', () => assert.strictEqual(md([P('a ', T('b ', { b: 1 }), T('c', { b: 1, i: 1 }), T(' d', { b: 1 }))]), 'a **b *c* d**'));
  await t('bold with outer spaces is valid Markdown', () => assert.strictEqual(md([P('x', T(' bold ', { b: 1 }), 'y')]), 'x **bold** y'));
  await t('escapes markup characters but not snake_case', () => assert.strictEqual(md([P('2 * 3 and snake_case and _lead and [x](y) and <div> and `tick`')]), '2 \\* 3 and snake_case and \\_lead and [x\\](y) and \\<div> and \\`tick\\`'));
  await t('code fence is longer than backtick runs inside code; language kept', () => assert.strictEqual(md([{ t: 'code', lang: 'python', text: 'x = """```"""\n  y' }]), '````python\nx = """```"""\n  y\n````'));
  await t('inline code containing backticks', () => assert.strictEqual(md([P(T('a`b', { code: 1 }))]), '``a`b``'));
  await t('nested and mixed lists keep indentation to marker width', () => {
    const out = md([{ t: 'list', ordered: true, start: 9, items: [{ blocks: [P('nine'), { t: 'list', ordered: false, start: 1, items: [{ blocks: [P('sub')] }] }] }, { blocks: [P('ten'), { t: 'code', lang: 'js', text: 'a();' }] }] }]);
    assert.strictEqual(out, '9. nine\n   - sub\n\n10. ten\n\n    ```js\n    a();\n    ```'); });
  await t('table: GFM syntax, alignment row, escaped pipes', () => assert.strictEqual(md([{ t: 'table', head: [{ runs: [T('A')], align: 'left' }, { runs: [T('B')], align: 'right' }], rows: [[{ runs: [T('x|y')] }, { runs: [T('1'), { br: true }, T('2')] }]] }]), '| A | B |\n| :--- | ---: |\n| x\\|y | 1<br>2 |'));
  await t('blockquote with list and hr', () => assert.strictEqual(md([{ t: 'quote', blocks: [P('q'), { t: 'list', ordered: false, start: 1, items: [{ blocks: [P('i')] }] }] }, { t: 'hr' }]), '> q\n>\n> - i\n\n---'));
  await t('headings inside messages are shifted below the speaker heading', async () => {
    const c = { site: { name: 'X' }, title: 'T', messageCount: 1, messages: [{ role: 'assistant', blocks: [{ t: 'h', level: 1, runs: [T('One')] }, { t: 'h', level: 2, runs: [T('Two')] }] }] };
    const out = CS.markdown.render(c); assert(out.includes('## Assistant\n\n### One\n\n#### Two'), out); });
  await t('line starts that look like markdown are escaped', () => assert.strictEqual(md([P('# not a heading'), P('1. not a list'), P('- not a bullet')]), '\\# not a heading\n\n1\\. not a list\n\n\\- not a bullet'));

  console.log('PDF engine');
  let out, pdf, pdfPath;
  await t('builds a 120-message hostile conversation quickly', async () => { const c = conversation(120); const t0 = Date.now(); out = await CS.exporters.pdf.build(c, { pageSize: 'A4' }); assert(Date.now() - t0 < 8000, 'too slow'); assert(out.pageCount > 30); pdfPath = path.join(tmp, 'a.pdf'); fs.writeFileSync(pdfPath, out.bytes); });
  await t('valid PDF: poppler opens it, fonts embedded as subsets with Unicode maps', () => {
    const info = sh('pdfinfo', [pdfPath]); assert(/Pages:\s+\d+/.test(info) && /A4/.test(info)); const fonts = sh('pdffonts', [pdfPath]).split('\n').slice(2).filter(Boolean);
    assert(fonts.length >= 4); for (const l of fonts) assert(/\byes\s+yes\s+yes\b/.test(l), l); });
  await t('text is real, selectable and searchable (title, labels, headings, lists, math symbols)', () => {
    pdf = sh('pdftotext', ['-layout', pdfPath, '-']); for (const s of ['Thermodynamics', 'User', 'Assistant', 'Section 7: Entropy', 'Microstates', 'Deeply nested item', 'ΔS ≥ 0', '→ ✓ ≤ ≈ ₹ € λ', 'Page 1 of', 'Entropy never decreases']) assert(pdf.includes(s), 'missing ' + s); });
  await t('page numbers run 1..N and every page has one', () => { const n = out.pageCount; for (const i of [1, 2, n]) assert(pdf.includes(`Page ${i} of ${n}`), `Page ${i} of ${n}`); });
  await t('long code: every line present, nothing cut off (wrapped lines rejoin)', () => {
    const flat = pdf.replace(/\s+/g, ''); for (const i of [0, 33, 69]) assert(flat.includes(`value_${i}=process(item_${i},option=`), 'code line ' + i);
    assert(flat.includes('compute_something_really_long(argument_number_one,argument_number_two,argument_number_three,argument_number_four,argument_number_five,argument_number_six)'), 'wrapped long line lost text'); });
  await t('wide 12-column table keeps every row and column (no content lost)', () => { const flat = sh('pdftotext', ['-raw', pdfPath, '-']).replace(/\s+/g, ''); for (const s of ['Column1', 'Column12', 'r0c0', 'r59c11', 'r30c10', 'https://example.com/very/long/path/segment/30/3/and/more', 'https://example.com/very/long/path/segment/59/3/and/more']) assert(flat.includes(s), s); });
  await t('table stays a table: the header row is repeated on every continuation page', () => {
    const pages = sh('pdftotext', ['-raw', pdfPath, '-']).split('\f'); const withRows = pages.map((p, i) => ({ i, rows: /r\d+c0/.test(p), cols: (p.match(/Column/g) || []).length })).filter(x => x.rows);
    assert(withRows.length >= 3, 'table should span several pages'); for (const x of withRows) assert(x.cols >= 12, `page ${x.i + 1} has no repeated header (${x.cols})`); });
  await t('link annotations exist (clickable URLs) and only http(s)/mailto', () => { const s = Buffer.from(out.bytes).toString('latin1'); const urls = [...s.matchAll(/\/URI \(([^)]*)\)/g)].map(m => m[1]); assert(urls.length > 50); assert(urls.every(u => /^(https?:|mailto:)/.test(u))); });
  await t('pages render (rasterizes without errors) and nothing overflows the right margin', () => { sh('pdftoppm', ['-r', '30', '-f', '1', '-l', '3', '-png', pdfPath, path.join(tmp, 'p')]); const bb = sh('pdftotext', ['-bbox', '-f', '1', '-l', '40', pdfPath, '-']); const xs = [...bb.matchAll(/xMax="([\d.]+)"/g)].map(m => +m[1]); assert(Math.max(...xs) <= 595.28 - 40, 'text beyond margin: ' + Math.max(...xs)); });
  await t('Letter page size works', async () => { const o = await CS.exporters.pdf.build(conversation(4), { pageSize: 'Letter' }); const p = path.join(tmp, 'l.pdf'); fs.writeFileSync(p, o.bytes); assert(/612 x 792/.test(sh('pdfinfo', [p]))); });
  await t('incomplete notice and selection subset are printed in the PDF', async () => {
    const c = conversation(3); c.integrity = { complete: false, issues: [{ severity: 'error', message: 'The end of the conversation could not be reached.' }] }; c.subset = { selected: 3, total: 9 };
    const o = await CS.exporters.pdf.build(c, {}); const p = path.join(tmp, 'i.pdf'); fs.writeFileSync(p, o.bytes); const txt = sh('pdftotext', [p, '-']).replace(/\s+/g, ' ');
    assert(txt.includes('Incomplete export') && txt.includes('could not be reached') && txt.includes('3 of 9 messages (selection)'), txt.slice(0, 400)); });
  await t('characters the fonts cannot draw are reported, not silently dropped', async () => {
    const c = conversation(1); c.messages[0].blocks = [P('Emoji 😀 and CJK 漢字')]; const o = await CS.exporters.pdf.build(c, {}); assert(o.warnings.length === 1 && /3 characters/.test(o.warnings[0]), JSON.stringify(o.warnings)); });
  await t('cancellation stops the export with a CANCELLED error', async () => { let n = 0; try { await CS.exporters.pdf.build(conversation(60), { isCancelled: () => ++n > 20 }); assert.fail('did not cancel'); } catch (e) { assert.strictEqual(e.code, 'CANCELLED'); } });
  await t('stress: 600 messages finish in reasonable time and stay valid', async () => { const t0 = Date.now(); const o = await CS.exporters.pdf.build(conversation(600), {}); const p = path.join(tmp, 'big.pdf'); fs.writeFileSync(p, o.bytes); assert(/Pages:\s+\d+/.test(sh('pdfinfo', [p]))); console.log(`      600 msgs -> ${o.pageCount} pages, ${(o.bytes.length / 1048576).toFixed(1)} MB, ${Date.now() - t0} ms`); assert(Date.now() - t0 < 40000); });
  await t('Markdown export of the hostile conversation is complete and ordered', async () => {
    const m = (await CS.exporters.markdown.build(conversation(120))).text; const idx = [...m.matchAll(/Question (\d+):/g)].map(x => +x[1]); assert.deepStrictEqual(idx, Array.from({ length: 60 }, (_, i) => i * 2)); assert((m.match(/^## User$/gm) || []).length === 60 && (m.match(/^## Assistant$/gm) || []).length === 60); });
  console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
})();
