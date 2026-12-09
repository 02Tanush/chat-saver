// Mock chatgpt.com / claude.ai pages used by the end-to-end test. They imitate the real markup patterns the adapters rely on, plus the hard cases:
//  - virtualised lists (only the messages near the viewport exist in the DOM, nodes are recycled while scrolling)
//  - older messages that load only when you reach the top
//  - a page that never renders some messages (must be reported as INCOMPLETE)
//  - a page where the AI is still generating
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---- content generators (same logical conversation for both sites) ---------------------------------------------------------------
function userText(i) { return i % 7 === 0 ? `Question ${i}:\nfirst line\nsecond line   with spaces` : (i === 10 || i === 30) ? 'Thanks' : `Question ${i}: explain entropy & show a Python example <b>not html</b>.`; }
function botBody(i, site) {
  const code = i % 4 === 1
    ? (site === 'chatgpt'
      ? `<pre class="overflow-visible"><div class="contain-inline-size rounded-md"><div class="flex items-center">python<span><button>Copy code</button></span></div><div class="overflow-y-auto p-4"><code class="whitespace-pre! language-python"><span class="hljs-keyword">def</span> f_${i}(x):\n    <span class="hljs-keyword">return</span> x * ${i}\n</code></div></div></pre>`
      : `<div class="relative group/copy"><div class="text-text-300 text-xs">python</div><button>Copy</button><pre class="code-block__code"><code><span class="token">def</span> f_${i}(x):\n    return x * ${i}\n</code></pre></div>`)
    : i % 4 === 3 ? `<pre><div><div class="cm-content"><div class="cm-line">const a_${i} = 1;</div><div class="cm-line">  if (a) { b(); }</div></div></div></pre>` : '';
  const table = i % 4 === 1 ? `<div class="overflow-x-auto"><table><thead><tr><th style="text-align:left">Law</th><th align="right">Formula</th></tr></thead><tbody><tr><td>First</td><td>ΔU = Q | W</td></tr><tr><td colspan="2">Merged <a href="https://example.com/x">cell</a></td></tr></tbody></table></div>` : '';
  return `<h2>Answer ${i}</h2><p>Entropy is <strong>not</strong> <em>disorder</em>; see <a href="https://en.wikipedia.org/wiki/Entropy">Wikipedia</a> and <code>inline_${i}()</code>. Math: <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E=mc2</span></span>.</p>`
    + `<ul><li>Microstates<ul><li>Count them</li></ul></li><li>Second law</li></ul><ol start="3"><li>three</li><li>four</li></ol><blockquote><p>Quoted wisdom ${i}</p></blockquote>${table}${code}<hr><p>End of ${i}.</p>`;
}
function msgHTML(i, site) {
  const user = i % 2 === 0, id = `msg-${i}`;
  if (site === 'chatgpt') {
    const inner = user ? `<div data-message-author-role="user" data-message-id="${id}"><div class="whitespace-pre-wrap">${esc(userText(i))}</div></div>`
      : `<div data-message-author-role="assistant" data-message-id="${id}"><div class="markdown prose">${botBody(i, site)}</div></div>`;
    return `<article data-testid="conversation-turn-${i + 1}"><h5 class="sr-only">${user ? 'You said:' : 'ChatGPT said:'}</h5>${inner}</article>`;
  }
  return `<div data-test-render-count="1">${user ? `<div data-testid="user-message"><p class="whitespace-pre-wrap break-words">${esc(userText(i))}</p></div>`
    : `<div class="font-claude-response"><div>${botBody(i, site)}</div></div>`}</div>`;
}

// ---- pages -----------------------------------------------------------------------------------------------------------------------
// opts: n messages, virtual (recycle DOM), lazyTop (older messages appear only when top is reached), hole (index never rendered), generating
function page(site, opts = {}) {
  const { n = 6, virtual = false, lazyTop = 0, hole = -1, generating = false, title } = opts;
  const t = title || (site === 'chatgpt' ? 'Thermodynamics: revision/notes?' : 'Sorting help - Claude');
  const data = JSON.stringify(Array.from({ length: n }, (_, i) => ({ i, html: i === hole ? null : msgHTML(i, site) })));
  const stop = generating ? (site === 'chatgpt' ? '<button data-testid="stop-button">Stop</button>' : '<button aria-label="Stop response">Stop</button>') : '';
  return `<!doctype html><meta charset="utf-8"><title>${esc(t)}</title><style>.whitespace-pre-wrap{white-space:pre-wrap}html,body{margin:0;height:100%}#scroller{height:100vh;overflow-y:auto;position:relative}#list{position:relative}.row{position:absolute;left:0;right:0;height:150px;overflow:hidden;box-sizing:border-box;padding:4px 12px}
article,[data-test-render-count]{padding:4px 12px}</style>${stop}<div id="scroller"><div id="list"></div></div><script>
const ALL=${data}; const VIRTUAL=${virtual}, LAZY=${lazyTop}; const ROW=150; let first=LAZY?${n}-LAZY:0; const list=document.getElementById('list'), sc=document.getElementById('scroller');
function visible(){return ALL.slice(first).filter(m=>m.html)}
function render(){
  if(!VIRTUAL){ list.style.height='auto'; list.innerHTML=ALL.slice(first).filter(m=>m.html).map(m=>m.html).join(''); return }
  const items=ALL.slice(first); list.style.height=(items.length*ROW)+'px'; const top=sc.scrollTop, a=Math.max(0,Math.floor(top/ROW)-1), b=Math.min(items.length,Math.ceil((top+sc.clientHeight)/ROW)+1);
  const want=new Set(); for(let k=a;k<b;k++) if(items[k].html) want.add(items[k].i);
  [...list.children].forEach(c=>{ if(!want.has(+c.dataset.i)) c.remove() });
  const have=new Set([...list.children].map(c=>+c.dataset.i));
  for(let k=a;k<b;k++){ const m=items[k]; if(!m.html||have.has(m.i)) continue; const d=document.createElement('div'); d.className='row'; d.dataset.i=m.i; d.style.top=(k*ROW)+'px'; d.innerHTML=m.html; 
    const nodes=[...list.children]; const next=nodes.find(c=>+c.dataset.i>m.i); list.insertBefore(d,next||null) } }
sc.addEventListener('scroll',()=>{ if(LAZY&&first>0&&sc.scrollTop<5){ setTimeout(()=>{const add=Math.min(first,Math.max(1,Math.ceil(LAZY/3))); first-=add; const before=sc.scrollHeight; render(); sc.scrollTop=sc.scrollHeight-before+sc.scrollTop; if(!VIRTUAL){} },30) } render() });
render(); sc.scrollTop=sc.scrollHeight;
</script>`;
}
module.exports = { page, msgHTML, userText };
