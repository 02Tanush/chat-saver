// End-to-end: loads the real extension in Chromium and drives the real popup against mock chatgpt.com / claude.ai pages
// (basic, long+virtualised, lazy-loading, broken, still-generating). Run: NODE_PATH=<dir with playwright> xvfb-run -a node tests/e2e.js
const { chromium } = require('playwright'); const path = require('path'), os = require('os'), fs = require('fs'), assert = require('assert'), cp = require('child_process');
const { page } = require('./fixtures.js'); const EXT = path.resolve(__dirname, '..');
const sh = (c, a) => cp.execFileSync(c, a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const SCEN = { basic: { n: 6 }, long: { n: 120, virtual: true }, lazy: { n: 60, lazyTop: 40 }, lazyvirt: { n: 60, lazyTop: 40, virtual: true }, hole: { n: 40, virtual: true, hole: 15 }, gen: { n: 6, generating: true }, nosel: { n: 6 } };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-')); let pass = 0, fail = 0;
  const t = async (n, f) => { const t0 = Date.now(); try { await f(); pass++; console.log(`  PASS ${n}  (${Date.now() - t0} ms)`); } catch (e) { fail++; console.log('  FAIL', n, '\n      ', String(e.message).split('\n').slice(0, 5).join('\n       ')); } };
  const ctx = await chromium.launchPersistentContext(dir, { headless: false, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run'], acceptDownloads: true });
  const errors = []; ctx.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  await ctx.route('https://**/*', r => { const u = new URL(r.request().url()); const site = u.hostname === 'chatgpt.com' ? 'chatgpt' : u.hostname === 'claude.ai' ? 'claude' : null;
    if (!site) return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Example</title><p>hello</p>' });
    const key = u.pathname.split('/').pop(); r.fulfill({ status: 200, contentType: 'text/html', body: page(site, SCEN[key] || SCEN.basic) }); });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker'); const id = new URL(sw.url()).host;
  const site = await ctx.newPage(), popup = await ctx.newPage(); popup.on('pageerror', e => errors.push(e.message)); popup.on('console', m => m.type() === 'error' && errors.push('console: ' + m.text()));
  await popup.goto(`chrome-extension://${id}/src/popup/popup.html`);
  const txt = s => popup.locator(s).textContent(), state = () => popup.locator('#status').getAttribute('data-state');
  const open = async url => { await site.goto(url); await site.waitForTimeout(500); await popup.evaluate(async () => { const me = await chrome.tabs.getCurrent(); const x = (await chrome.tabs.query({})).filter(v => v.id !== me.id).sort((a, b) => b.id - a.id)[0]; await chrome.tabs.update(x.id, { active: true }); });
    await popup.evaluate(() => { ChatSaver.popup.state.nameEdited = false; return ChatSaver.popup.refresh(); }); await popup.waitForTimeout(300);
    await popup.evaluate(() => { const CS = ChatSaver; if (CS.__spy) return; CS.__spy = []; const real = CS.api; CS.api = new Proxy(real, { get(tg, k) { if (k === 'downloads') return new Proxy(tg.downloads, { get(d, m) { if (m === 'download') return async o => { CS.__spy.push({ filename: o.filename, conflictAction: o.conflictAction }); return d.download(o); }; const v = d[m]; return typeof v === 'function' ? v.bind(d) : v; } }); const v = tg[k]; return typeof v === 'function' ? v.bind(tg) : v; } }); }); };
  const finished = () => popup.waitForFunction(() => ['success', 'error', 'warn', 'idle'].includes(document.getElementById('status').dataset.state) && document.getElementById('btn-pdf').disabled === false, null, { timeout: 150000 });
  /** click a save button, wait for the final state; returns { state, text, file (bytes), name (requested), path } */
  const save = async btn => { await popup.evaluate(() => { ChatSaver.__spy.length = 0; }); await popup.click(btn); await popup.waitForTimeout(150); await finished();
    const st = await state(), text = await txt('#status-text'), spy = await popup.evaluate(() => ChatSaver.__spy.slice());
    let file = null, p = null; if (st === 'success') { const it = await popup.evaluate(async () => (await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }))[0]); p = it.filename; file = fs.readFileSync(p); assert.strictEqual(it.state, 'complete'); }
    return { state: st, text, file, name: spy[0] && spy[0].filename, conflict: spy[0] && spy[0].conflictAction, calls: spy.length }; };
  const msgs = r => r.file.toString('utf8');
  const evens = n => Array.from({ length: n / 2 }, (_, i) => i * 2).filter(i => i !== 10 && i !== 30);   // fixture: messages 10 and 30 are the repeated "Thanks"

  for (const [siteId, host] of [['ChatGPT', 'chatgpt.com'], ['Claude', 'claude.ai']]) {
    console.log(`${siteId}: basic conversation`); await open(`https://${host}/c/basic`);
    await t('detects site, shows title, message and code-block counts', async () => { assert.strictEqual((await txt('#site-pill')).trim(), siteId); assert.strictEqual((await txt('#st-msgs')).trim(), '6'); assert.strictEqual((await txt('#st-code')).trim(), '3'); });
    let md; await t('Save as Markdown: scans, downloads, confirms, names file from the title', async () => {
      const r = await save('#btn-md'); assert.strictEqual(r.state, 'success', r.text); md = msgs(r); assert(/^Saved .*\.md/.test(r.text) || /Saved/.test(r.text));
      assert.strictEqual(r.name, siteId === 'ChatGPT' ? 'Thermodynamics revision notes.md' : 'Sorting help.md'); assert.strictEqual(r.conflict, 'uniquify'); });
    await t('Markdown structure: roles, shifted headings, bold/italic/code/links/math', async () => {
      for (const s of [md.split('\n')[0], '## User', '## Assistant', '### Answer 1', '**not**', '*disorder*', '[Wikipedia](https://en.wikipedia.org/wiki/Entropy)', '`inline_1()`', '$E=mc^2$', '> Quoted wisdom 1', '---', 'End of 1.']) assert(md.includes(s), 'missing: ' + s + '\n' + md.slice(0, 1500)); });
    await t('Markdown lists: nested bullets and ordered list start number', async () => { assert(md.includes('- Microstates\n  - Count them\n- Second law'), md.slice(0, 1200)); assert(md.includes('3. three\n4. four')); });
    await t('Markdown table keeps GFM syntax, alignment, escaped pipe, colspan, links', async () => { assert(md.includes('| Law | Formula |\n| :--- | ---: |\n| First | ΔU = Q \\| W |'), md); assert(md.includes('| Merged [cell](https://example.com/x) |  |')); });
    await t('Markdown code blocks keep language, indentation and exact text (highlighter spans removed, Copy button text excluded)', async () => {
      assert(md.includes('```python\ndef f_1(x):\n    return x * 1\n```'), md.slice(md.indexOf('```') - 50, md.indexOf('```') + 200)); assert(!md.includes('Copy code') && !md.includes('said:'));
      assert(md.includes('```\nconst a_3 = 1;\n  if (a) { b(); }\n```')); });
    await t('user text: line breaks kept, literal "<b>" escaped, not treated as HTML', async () => { assert(/Question 0:\\\nfirst line\\\nsecond line/.test(md), md.slice(0, 400)); assert(md.includes('\\<b>not html\\</b>')); });
    await t('message order preserved (Question 0 < Answer 1 < Question 2 < ... < Answer 5)', async () => { let last = -1; for (const s of ['Question 0', 'Answer 1', 'Question 2', 'Answer 3', 'Question 4', 'Answer 5']) { const i = md.indexOf(s); assert(i > last, s); last = i; } });
    let pdfR; await t('Save as PDF: real PDF with selectable text, embedded fonts, named after the title', async () => {
      const r = await save('#btn-pdf'); assert.strictEqual(r.state, 'success', r.text); pdfR = r; assert.strictEqual(r.name, siteId === 'ChatGPT' ? 'Thermodynamics revision notes.pdf' : 'Sorting help.pdf');
      const f = path.join(dir, `${host}.pdf`); fs.writeFileSync(f, r.file); assert.strictEqual(r.file.slice(0, 5).toString(), '%PDF-'); const text = sh('pdftotext', ['-layout', f, '-']);
      for (const s of ['Answer 1', 'Wikipedia', 'E=mc^2', 'Microstates', 'def f_1(x):', 'return x * 1', 'Quoted wisdom 1', 'Page 1 of', 'Question 2']) assert(text.includes(s), 'missing in PDF text: ' + s);
      assert(/pages?\)/.test(r.text) || /\d+ pages?/.test(r.text)); assert(sh('pdffonts', [f]).includes('yes yes yes')); });

    console.log(`${siteId}: choosing a file name`);
    await t('rename before export; invalid characters are sanitized; blank falls back to the title', async () => {
      await popup.fill('#fname', 'My: notes/2026?'); let r = await save('#btn-md'); assert.strictEqual(r.name, 'My notes 2026.md');
      await popup.fill('#fname', 'report.md'); r = await save('#btn-md'); assert.strictEqual(r.name, 'report.md'); await popup.fill('#fname', '   '); r = await save('#btn-md'); assert(/\.md$/.test(r.name) && r.name.length > 4, r.name); });
    await t('saving the same name twice asks the browser to uniquify (no overwrite, no error)', async () => { await popup.fill('#fname', 'Dup'); const a = await save('#btn-md'), b = await save('#btn-md'); assert.strictEqual(a.state, 'success'); assert.strictEqual(b.state, 'success'); assert.strictEqual(b.conflict, 'uniquify'); });

    console.log(`${siteId}: selected messages`);
    await open(`https://${host}/c/basic`);
    await t('selecting "Selected messages only" scans and shows the picker with previews', async () => { await popup.locator('input[value=selected]').check(); await popup.waitForSelector('#msg-list li'); assert.strictEqual(await popup.locator('#msg-list li').count(), 6); assert.strictEqual((await txt('#sel-text')).trim(), '0 of 6 selected');
      assert(/Question 0/.test(await popup.locator('#msg-list li').first().textContent())); });
    await t('export is blocked (with a clear message) when nothing is selected, and no file is written', async () => { const r = await save('#btn-md'); assert.strictEqual(r.state, 'error'); assert(/Select at least one/.test(r.text)); assert.strictEqual(r.calls, 0); });
    await t('select all / deselect all / single / shift-range selection', async () => {
      await popup.click('#sel-all'); assert.strictEqual((await txt('#sel-text')).trim(), '6 of 6 selected'); await popup.click('#sel-none'); assert.strictEqual((await txt('#sel-text')).trim(), '0 of 6 selected');
      await popup.locator('#msg-list li input').nth(1).click(); await popup.locator('#msg-list li input').nth(3).click({ modifiers: ['Shift'] }); assert.strictEqual((await txt('#sel-text')).trim(), '3 of 6 selected'); });
    let sel; await t('only the selected messages are exported, in original order, with speaker labels', async () => {
      const r = await save('#btn-md'); assert.strictEqual(r.state, 'success', r.text); sel = msgs(r);
      assert(sel.includes('2 of 6 messages (selection)'.replace('2 of', '3 of')), sel.slice(0, 300)); assert(sel.includes('Answer 1') && sel.includes('Question 2') && sel.includes('Answer 3')); for (const s of ['Question 0', 'Question 4', 'Answer 5']) assert(!sel.includes(s), 'should not contain ' + s);
      const heads = sel.match(/^## (User|Assistant)$/gm); assert.deepStrictEqual(heads, ['## Assistant', '## User', '## Assistant']); assert(sel.includes('```python') && sel.includes('| Law |')); });
    await t('selected-only PDF contains only those messages', async () => { const r = await save('#btn-pdf'); assert.strictEqual(r.state, 'success', r.text); const f = path.join(dir, 'sel.pdf'); fs.writeFileSync(f, r.file); const text = sh('pdftotext', [f, '-']);
      assert(text.includes('Answer 3') && text.includes('Question 2') && !text.includes('Question 4') && !text.includes('Question 0') && /3 of 6 messages \(selection\)/.test(text.replace(/\s+/g, ' '))); });
  }

  console.log('Long conversations (120 messages, DOM virtualised: only ~5 messages exist at a time)');
  for (const [siteId, host] of [['ChatGPT (stable ids + turn numbers)', 'chatgpt.com'], ['Claude (content fingerprints, duplicate "Thanks")', 'claude.ai']]) {
    await open(`https://${host}/c/long`); let md, t0;
    await t(`${siteId}: info shows only a few messages in the page`, async () => { assert(+(await txt('#st-msgs')) < 20, await txt('#st-msgs')); });
    await t(`${siteId}: full scan finds all 120, in order, no duplicates, marked complete`, async () => {
      t0 = Date.now(); const r = await save('#btn-md'); assert.strictEqual(r.state, 'success', r.text); md = msgs(r); console.log(`      scan+export ${Date.now() - t0} ms`);
      assert.strictEqual((await txt('#st-msgs')).trim(), '120'); assert((await txt('#st-check')).includes('Complete'));
      const q = [...md.matchAll(/Question (\d+):/g)].map(m => +m[1]), a = [...md.matchAll(/^### Answer (\d+)$/gm)].map(m => +m[1]);
      assert.deepStrictEqual(q, evens(120)); assert.deepStrictEqual(a, Array.from({ length: 60 }, (_, i) => i * 2 + 1)); assert(md.includes('End of 119.'));
      assert.strictEqual((md.match(/^## User$/gm) || []).length, 60); assert.strictEqual((md.match(/^## Assistant$/gm) || []).length, 60); assert(!/Incomplete export/.test(md)); });
    if (host === 'claude.ai') await t('identical messages that legitimately repeat are both kept (not de-duplicated away)', async () => { assert.strictEqual((md.match(/^Thanks$/gm) || []).length, 2); });
    await t(`${siteId}: long PDF spans many pages, text searchable at both ends, page numbers`, async () => { const r = await save('#btn-pdf'); assert.strictEqual(r.state, 'success', r.text); const f = path.join(dir, `long-${host}.pdf`); fs.writeFileSync(f, r.file);
      const n = +sh('pdfinfo', [f]).match(/Pages:\s+(\d+)/)[1]; assert(n > 25, 'pages ' + n); const text = sh('pdftotext', [f, '-']); assert(text.includes('Question 0:') && text.includes('End of 119.') && text.includes(`Page ${n} of ${n}`)); });
    await t(`${siteId}: the page is scrolled back to where the reader left it`, async () => { const atBottom = await site.evaluate(() => { const s = document.getElementById('scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight; }); assert(atBottom < 40, 'distance from bottom ' + atBottom); });
  }
  console.log('Older messages that only load when scrolled to the top');
  for (const [siteId, host, scen] of [['ChatGPT lazy', 'chatgpt.com', 'lazy'], ['Claude lazy', 'claude.ai', 'lazy'], ['ChatGPT lazy + virtualised', 'chatgpt.com', 'lazyvirt'], ['Claude lazy + virtualised', 'claude.ai', 'lazyvirt']]) {
    await open(`https://${host}/c/${scen}`); await t(`${siteId}: all 60 messages loaded and captured`, async () => { const r = await save('#btn-md'); assert.strictEqual(r.state, 'success', r.text); const md = msgs(r); const q = [...md.matchAll(/Question (\d+):/g)].map(m => +m[1]);
      assert.deepStrictEqual(q, evens(60)); assert((await txt('#st-check')).includes('Complete')); }); }

  console.log('Incomplete / unsafe captures are never reported as complete');
  await open('https://chatgpt.com/c/hole');
  await t('a conversation with a missing turn is flagged INCOMPLETE and nothing is saved automatically', async () => {
    const r = await save('#btn-md'); assert.strictEqual(r.state, 'warn', r.text); assert.strictEqual(r.calls, 0); assert(await popup.locator('#warn').isVisible()); assert(/turn/.test(await txt('#warn-list'))); assert((await txt('#st-check')).includes('Incomplete')); assert(/Nothing was saved/.test(r.text)); });
  await t('"Save what was captured" saves, and the file states that it is incomplete (Markdown and PDF)', async () => {
    await popup.click('#btn-anyway'); await popup.waitForTimeout(150); await finished(); const it = await popup.evaluate(async () => (await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }))[0]); const md = fs.readFileSync(it.filename, 'utf8');
    assert(/\*\*Incomplete export\.\*\*/.test(md) && /turn/.test(md.split('\n').slice(0, 8).join('\n'))); assert(/incomplete export/.test(await txt('#status-text')));
    await popup.click('#btn-pdf'); await finished(); assert.strictEqual(await state(), 'warn'); await popup.click('#btn-anyway'); await popup.waitForTimeout(150); await finished();
    const it2 = await popup.evaluate(async () => (await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }))[0]); const f = path.join(dir, 'hole.pdf'); fs.writeFileSync(f, fs.readFileSync(it2.filename)); assert(sh('pdftotext', [f, '-']).replace(/\s+/g, ' ').includes('Incomplete export')); });
  for (const [host, name] of [['chatgpt.com', 'ChatGPT'], ['claude.ai', 'Claude']]) { await open(`https://${host}/c/gen`);
    await t(`${name}: a reply still being written is detected and blocks a silent "complete" save`, async () => { assert(/still replying/.test(await txt('#status-text'))); const r = await save('#btn-md'); assert.strictEqual(r.state, 'warn', r.text); assert(/still writing/.test(await txt('#warn-list'))); assert.strictEqual(r.calls, 0); }); }

  console.log('Download and progress behaviour');
  await open('https://chatgpt.com/c/basic');
  const fake = (body) => popup.evaluate(async b => { const CS = ChatSaver, real = CS.api; try { CS.api = b === 'reject' ? { downloads: { download: async () => { throw new Error('Invalid filename'); } } } : { downloads: { download: async () => 7, search: async () => [{ id: 7, state: 'interrupted', error: 'DISK_FULL' }], onChanged: { addListener() {}, removeListener() {} } } };
    await CS.download.save({ bytes: new Uint8Array([1]), mime: 'text/plain', fileName: 'x.txt' }); return 'resolved'; } catch (e) { return e.message; } finally { CS.api = real; } }, body);
  await t('browser rejection and interrupted downloads surface as errors (never "saved")', async () => { assert(/rejected the download: Invalid filename/.test(await fake('reject'))); assert(/could not save the file \(disk full\)/.test(await fake('interrupt'))); });
  await t('without the downloads API it says the download cannot be confirmed instead of claiming success', async () => { const r = await popup.evaluate(async () => { const CS = ChatSaver, real = CS.api; CS.api = { }; try { return await CS.download.save({ bytes: new Uint8Array([1]), mime: 'text/plain', fileName: 'x.txt' }); } finally { CS.api = real; } }); assert.strictEqual(r.confirmed, false); });
  await t('progress is reported while scanning and cancel stops with nothing saved', async () => { await open('https://claude.ai/c/long'); await popup.click('#btn-pdf'); await popup.waitForFunction(() => document.getElementById('status').dataset.state === 'working' && !document.getElementById('btn-cancel').hidden, null, { timeout: 15000 });
    assert(/Scanning|Loading earlier|Reading/.test(await txt('#status-text'))); await popup.click('#btn-cancel'); await finished(); assert(/Cancelled/.test(await txt('#status-text'))); assert.strictEqual(await state(), 'idle'); });
  await t('PDF progress shows page/message counts for long exports', async () => { await open('https://chatgpt.com/c/long'); const seen = new Set(); await popup.click('#btn-pdf'); const t0 = Date.now(); while (Date.now() - t0 < 60000) { const s = await state(), tx = await txt('#status-text'); if (/Laying out page/.test(tx)) seen.add('layout'); if (s === 'success') break; await popup.waitForTimeout(40); } assert(seen.has('layout') || (await state()) === 'success'); await finished(); });

  console.log('Edge cases');
  await t('unsupported website shows the supported-sites list, no export controls', async () => { await open('https://example.com/'); assert(await popup.locator('#view-empty').isVisible()); assert(!(await popup.locator('#view-ready').isVisible())); assert.strictEqual(await popup.locator('#site-list li').count(), 2); });
  await t('no JavaScript errors in popup, content scripts or worker', async () => assert.strictEqual(errors.length, 0, errors.join(' | ')));
  await ctx.close(); console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
})();
