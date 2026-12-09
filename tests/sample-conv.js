// A deliberately hostile conversation used by the Node tests: every block type, very long lines, wide tables, deep lists, symbols.
const T = (text, f = {}) => ({ text, ...f });
const P = (...runs) => ({ t: 'p', runs: runs.map(r => (typeof r === 'string' ? T(r) : r)) });
const longLine = 'result = compute_something_really_long(argument_number_one, argument_number_two, argument_number_three, argument_number_four, argument_number_five, argument_number_six)';
function codeBig(n) { return Array.from({ length: n }, (_, i) => `    value_${i} = process(item_${i}, option="${'x'.repeat(i % 7)}")  # line ${i}`).join('\n'); }
function assistantRich(i) {
  return [
    { t: 'h', level: 2, runs: [T(`Section ${i}: Entropy & ΔS ≥ 0`)] },
    P('Entropy is ', T('not', { b: true }), ' just ', T('disorder', { i: true }), '; see ', T('Wikipedia', { href: 'https://en.wikipedia.org/wiki/Entropy' }), ' and ', T('inline_code()', { code: true }), ' with symbols → ✓ ≤ ≈ ₹ € λ. Very long unbreakable token: ' + 'A'.repeat(140)),
    { t: 'list', ordered: false, start: 1, items: [
      { blocks: [P('Microstates'), { t: 'list', ordered: true, start: 1, items: [{ blocks: [P('Count them'), { t: 'list', ordered: false, start: 1, items: [{ blocks: [P('Deeply nested item with ', T('bold ', { b: true }), T('and italic', { b: true, i: true }))] }] }] }, { blocks: [P('Weigh them')] }] }] },
      { blocks: [P('Second law')] }] },
    { t: 'quote', blocks: [P('Entropy never decreases in an isolated system.'), { t: 'list', ordered: false, start: 1, items: [{ blocks: [P('quoted list item')] }] }] },
    { t: 'table', head: [{ runs: [T('Law')], align: null }, { runs: [T('Idea')], align: null }, { runs: [T('Formula')], align: 'right' }], rows: [
      [{ runs: [T('First')] }, { runs: [T('Energy | conserved')] }, { runs: [T('ΔU = Q − W', { code: true })], align: 'right' }],
      [{ runs: [T('Second')] }, { runs: [T('Entropy increases ' + 'because of many microstates '.repeat(6))] }, { runs: [T('ΔS ≥ 0', { code: true })], align: 'right' }]] },
    { t: 'code', lang: 'python', text: `def retrieve(query):\n    # ${longLine}\n    return query\n\n\tprint("tab indented")\n${codeBig(i % 3 === 0 ? 70 : 6)}` },
    { t: 'hr' },
    P('Done.')
  ];
}
function wideTable() {
  const cols = 12, head = Array.from({ length: cols }, (_, c) => ({ runs: [T(`Column ${c + 1}`)] }));
  const rows = Array.from({ length: 60 }, (_, r) => Array.from({ length: cols }, (_, c) => ({ runs: [T(c === 3 ? `https://example.com/very/long/path/segment/${r}/${c}/and/more` : `r${r}c${c} ${'word '.repeat(c % 4)}`)] })));
  return { t: 'table', head, rows };
}
function conversation(n = 120) {
  const messages = [];
  for (let i = 0; i < n; i++) {
    const user = i % 2 === 0;
    messages.push({ id: `m${i}`, index: i, role: user ? 'user' : 'assistant', key: 'k' + i,
      blocks: user ? [P(`Question ${i}: explain entropy & show a Python example.`), ...(i % 10 === 0 ? [{ t: 'code', lang: '', text: '    indented user paste\n    second line' }] : [])]
        : [...assistantRich(i), ...(i === 41 ? [wideTable()] : [])] });
  }
  return { site: { id: 'chatgpt', name: 'ChatGPT' }, title: 'Thermodynamics: a “very” long title for testing — ΔS ≥ 0 and more words to force wrapping onto two lines', url: 'https://chatgpt.com/c/abc', messages, messageCount: n, codeBlockCount: 1, integrity: { complete: true, issues: [] } };
}
module.exports = { conversation, assistantRich };
