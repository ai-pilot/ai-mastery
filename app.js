{
// ---------- Content. To add a module: write content/<name>-*.md in the same format and list it here. ----------
const LEVELS = ['basic', 'intermediate', 'advanced'];
const LEVEL_NAME = { basic: 'Basic', intermediate: 'Intermediate', advanced: 'Advanced' };
const FILES = LEVELS.map(l => `content/python-${l}.md`);
const NEXT = [
  ['AI agents', 'Tool use, planning, memory, multi-agent design and human approval.'],
  ['MCP servers', 'Building, securing and versioning tools that agents connect to.'],
  ['Agent catalogue', 'Registering agents with owners, risk levels and approved tools.'],
  ['Monitoring', 'Traces, cost, quality evaluation, drift and alerts.'],
  ['AI governance', 'Model risk, audit evidence, privacy and regulation in finance.'],
  ['Applications and deployment', 'APIs, containers, release strategy, scaling and rollback.'],
];
let QS = [], CH = [], OUT = {};
const app = document.getElementById('app'), $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const local = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('aim-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('aim-' + k, JSON.stringify(v)); } catch {} },
};

function parse(text) {
  const items = []; let cur, key;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('%%% ')) {
      const [id, level, topic] = line.slice(4).split('|').map(x => x.trim());
      items.push(cur = { id, level, topic }); key = null;
    } else if (/^%% \w+$/.test(line)) cur[key = line.slice(3)] = '';
    else if (key) cur[key] += line + '\n';
  }
  for (const q of items) for (const k in q) q[k] = q[k].trimEnd();
  return items;
}

// ---------- Progress: kept in this browser, and synced to the viewer's private store when signed in ----------
const DAY = 864e5, GAPS = [0, 1, 3, 7, 14, 30];
let prog = local.get('progress', {}), doc = null, ready = false, busy = false, remote = {}, timer;
const known = id => (prog[id]?.b || 0) >= 2;
function rate(id, mark) {
  const b = prog[id]?.b || 0, nb = mark === 'again' ? 0 : mark === 'nearly' ? 1 : Math.min(5, Math.max(2, b + 1));
  prog[id] = { b: nb, d: Date.now() + GAPS[nb] * DAY, t: Date.now() };
  local.set('progress', prog); queueSave();
}
function queueSave() { clearTimeout(timer); timer = setTimeout(save, 1200); }
async function save() {
  if (!doc || !ready || busy) return;
  if (!Object.keys(prog).some(k => prog[k].t > (remote[k]?.t || 0))) return;
  busy = true;
  const items = { ...prog };
  try {
    await doc.set({ items }); remote = items;
    $('saved').textContent = 'Progress is synced to your account, so it follows you between devices.';
  } catch { ready = false; $('saved').textContent = 'Progress is saved in this browser only. Sync is not available right now.'; }
  busy = false;
  if (ready) queueSave();
}
async function connect() {
  try {
    const [db, user] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
    if (!db || !user) return;
    const id = await user.id(); if (!id) return;
    doc = db.doc(`data/users/${id}/progress`);
    doc.onSnapshot(snap => {
      const theirs = (snap.exists && snap.data().items) || {}; let changed = false;
      for (const k in theirs) if ((theirs[k]?.t || 0) > (prog[k]?.t || 0)) { prog[k] = { ...theirs[k] }; changed = true; }
      if (changed) { local.set('progress', prog); if (['', '#home'].includes(location.hash)) route(); }
      if (snap.metadata?.fromCache) return;
      remote = theirs; ready = true;
      $('saved').textContent = 'Progress is synced to your account, so it follows you between devices.';
      queueSave();
    }, () => { ready = false; });
  } catch {}
}

// ---------- Running Python ----------
let worker = null, current = null, noWorker = false;
const STATUS = { loading: 'Starting Python. The first time downloads several MB, so give it a moment…', packages: 'Getting packages…', running: 'Running…' };
function stopRun(msg) {
  worker?.terminate(); worker = null;
  if (current) { clearTimeout(current.limit); current.finish({ ok: false, text: msg }); }
}
function execute(code, onStatus) {
  if (current) stopRun('Stopped because another example was started.');
  return new Promise(resolve => {
    const job = current = { finish(r) { clearTimeout(job.limit); if (current === job) current = null; resolve(r); } };
    const status = s => { onStatus(STATUS[s]); if (s === 'running' && !noWorker) job.limit = setTimeout(() => stopRun('Stopped after 20 seconds. Is there an endless loop?'), 20000); };
    const onPage = () => {
      noWorker = true;
      const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not download Python')); document.head.append(s); });
      runPython(code, load, status).then(job.finish, e => job.finish({ ok: false, text: `Python could not start: ${e.message || e}\nCheck your connection and try again.` }));
    };
    if (noWorker) return onPage();
    try {
      worker ??= new Worker('runner.js');
      worker.onerror = e => { e.preventDefault(); worker?.terminate(); worker = null; onPage(); };
      worker.onmessage = ({ data }) => {
        if (data.status) status(data.status);
        else if (data.done) job.finish(data);
        else { worker?.terminate(); worker = null; job.finish({ ok: false, text: `Python could not start: ${data.failed}\nCheck your connection and try again.` }); }
      };
      worker.postMessage({ code });
    } catch { worker = null; onPage(); }
  });
}

const TOKENS = /(#[^\n]*)|([rbfuRBFU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))|\b(def|class|return|yield|if|elif|else|for|while|in|not|and|or|is|None|True|False|import|from|as|with|try|except|finally|raise|async|await|lambda|pass|break|continue|global|nonlocal|assert|del)\b|(\b\d[\d_.]*\b)|(@[\w.]+|\b\w+(?=\())/g;
const paint = src => {
  let html = '', at = 0;
  for (const m of src.matchAll(TOKENS)) {
    const i = [1, 2, 3, 4, 5].find(n => m[n] !== undefined);
    html += esc(src.slice(at, m.index)) + `<span class="${['c', 's', 'k', 'n', 'f'][i - 1]}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return html + esc(src.slice(at)) + '\n';
};

// One editor. opts: id, code, output (saved result), local (cannot run here), tests
function editorHTML(o) {
  return `<div class="box" data-ed="${o.id}"><div class="scroller"><div class="ed"><pre aria-hidden="true"></pre>
  <textarea id="ed-${o.id}" aria-label="Python code" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" ${o.local ? 'readonly' : ''}></textarea></div></div>
  <div class="row">${o.local ? '<span class="soft">This one needs real threads, processes or a server, so run it on your laptop.</span>' : `<button class="main" data-a="run">${o.tests ? 'Run tests' : 'Run'}</button><button data-a="stop" hidden>Stop</button><button data-a="reset">Reset</button>`}
  <button data-a="copy">Copy</button>${o.output ? '<button data-a="show">Show output</button>' : ''}</div>
  <pre class="out" role="status" hidden></pre></div>`;
}
function wireEditor(o) {
  const box = app.querySelector(`[data-ed="${o.id}"]`), ta = box.querySelector('textarea'), pre = box.querySelector('.ed pre'), out = box.querySelector('.out');
  const b = n => box.querySelector(`[data-a=${n}]`), drafts = local.get('drafts', {});
  const show = (t, c = '') => { out.hidden = false; out.className = 'out ' + c; out.textContent = t; };
  const draw = () => { pre.innerHTML = paint(ta.value); };
  const keep = () => { const d = local.get('drafts', {}); if (ta.value === o.code) delete d[o.id]; else d[o.id] = ta.value; local.set('drafts', d); };
  ta.value = o.local ? o.code : drafts[o.id] ?? o.code; draw();
  let escaped = false;
  ta.addEventListener('input', () => { draw(); keep(); });
  const run = async () => {
    b('run').disabled = true; b('stop').hidden = false;
    const code = o.tests ? `${ta.value}\n\n${o.tests}\nprint("All tests passed.")` : ta.value;
    const r = await execute(code, s => show(s));
    b('run').disabled = false; b('stop').hidden = true;
    let text = r.text.trimEnd() || (r.ok ? 'Finished with no output. Add a print() to see something.' : 'Failed.');
    if (o.tests && !r.ok) { const m = text.match(/AssertionError: (.*)$/); if (m) text = `Not yet. This check failed: ${m[1]}`; }
    show(text, r.ok ? (o.tests ? 'ok' : '') : 'bad');
    if (o.tests && r.ok) { rate(o.id, 'got'); o.passed?.(); }
  };
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') { escaped = true; return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (b('run') && !b('run').disabled) run(); }
    else if (e.key === 'Tab' && !e.shiftKey && !escaped && !o.local) { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); draw(); keep(); }
    else if (e.key === 'Enter' && !o.local) {
      const line = ta.value.slice(0, ta.selectionStart).split('\n').pop();
      const pad = line.match(/^ */)[0] + (line.trimEnd().endsWith(':') ? '    ' : '');
      if (pad) { e.preventDefault(); ta.setRangeText('\n' + pad, ta.selectionStart, ta.selectionEnd, 'end'); draw(); keep(); }
    }
    escaped = false;
  });
  b('run')?.addEventListener('click', run);
  b('stop')?.addEventListener('click', () => stopRun('Stopped.'));
  b('reset')?.addEventListener('click', () => { ta.value = o.code; draw(); keep(); out.hidden = true; });
  b('show')?.addEventListener('click', () => show(o.output));
  b('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(ta.value); b('copy').textContent = 'Copied'; } catch { ta.select(); b('copy').textContent = 'Press Ctrl+C'; }
    setTimeout(() => { if (b('copy')) b('copy').textContent = 'Copy'; }, 1500);
  });
}
const edOf = q => ({ id: q.id, code: q.code, output: OUT[q.id], local: 'local' in q });

// ---------- Views ----------
const rateHTML = `<div class="three"><button data-r="again">Again</button><button data-r="nearly">Nearly</button><button data-r="got" class="main">Got it</button></div>`;
const followHTML = q => `<h3>Likely follow-up</h3><p><b>${md(q.follow)}</b></p><p>${md(q.answer)}</p>`;
const trapHTML = q => `<h3 class="trap"><b>Common mistake</b></h3><p>${md(q.trap)}</p>`;

function home() {
  const easy = QS.filter(x => x.level === 'basic'), today = easy[Math.floor(Date.now() / DAY) % easy.length];
  const due = QS.filter(x => prog[x.id] && prog[x.id].d <= Date.now()).length;
  app.innerHTML = `<section class="hero"><div class="wrap"><div>
    <h1>Answer any Python question with confidence</h1>
    <p>${QS.length} interview questions from basic to advanced, for AI engineers working in finance. Each has an answer you can say in 30 seconds and code you can change and run here.</p>
    <div class="row"><a class="btn" href="#cards">${due ? `Review ${due} due card${due > 1 ? 's' : ''}` : 'Start with cards'}</a><a class="btn alt" href="#mock">Take a mock interview</a></div></div>
    <div class="panel"><h3 style="margin-top:0">Today: ${md(today.q)}</h3>${editorHTML(edOf(today))}<a href="#q-${today.id}">Read the full answer</a></div></div></section>
  <section class="band"><div class="wrap"><h2>Your progress</h2><div class="levels">${LEVELS.map(l => {
    const all = QS.filter(x => x.level === l), n = all.filter(x => known(x.id)).length;
    return `<a href="#learn-${l}"><b>${LEVEL_NAME[l]}</b><span class="bar"><i style="width:${n / all.length * 100}%"></i></span><span>${n} of ${all.length}</span></a>`; }).join('')}
    <a href="#code"><b>Challenges</b><span class="bar"><i style="width:${CH.filter(c => known(c.id)).length / CH.length * 100}%"></i></span><span>${CH.filter(c => known(c.id)).length} of ${CH.length}</span></a></div></div></section>
  <section class="band tint"><div class="wrap"><h2>Modules coming next</h2><div class="next">${NEXT.map(([a, b]) => `<div><h3>${a}</h3><p>${b}</p></div>`).join('')}</div></div></section>`;
  wireEditor(edOf(today));
}

let filter = { text: '', level: '' };
function learn(id) {
  const q = QS.find(x => x.id === id);
  app.innerHTML = `<div class="wrap split ${q ? 'open' : ''}"><aside class="side"><div class="row"><input id="find" type="search" placeholder="Search questions" aria-label="Search questions" value="${esc(filter.text)}">
    <select id="level" aria-label="Level"><option value="">All levels</option>${LEVELS.map(l => `<option value="${l}" ${filter.level === l ? 'selected' : ''}>${LEVEL_NAME[l]}</option>`).join('')}</select></div><div class="list" id="list"></div></aside>
    <article class="detail" id="detail"></article></div>`;
  const list = () => {
    const t = filter.text.toLowerCase(), hit = QS.filter(x => (!filter.level || x.level === filter.level) && (!t || [x.q, x.topic, x.say, x.deep, x.code].join(' ').toLowerCase().includes(t)));
    $('list').innerHTML = LEVELS.map(l => { const g = hit.filter(x => x.level === l); return g.length ? `<h3>${LEVEL_NAME[l]}</h3>` + g.map(x => `<a href="#q-${x.id}" ${x.id === id ? 'aria-current="page"' : ''}><span>${md(x.q)}</span>${known(x.id) ? '<small>Known</small>' : ''}</a>`).join('') : ''; }).join('') || '<p style="padding:1em 0">No question matches. Try another word.</p>';
  };
  list();
  $('find').addEventListener('input', e => { filter.text = e.target.value; list(); });
  $('level').addEventListener('change', e => { filter.level = e.target.value; list(); });
  if (!q) { $('detail').innerHTML = `<h1>Pick a question</h1><p>Read the question, say your answer out loud, then compare it. Speaking is what you will have to do in the interview.</p>`; return; }
  const i = QS.indexOf(q), prev = QS[i - 1], next = QS[i + 1];
  $('detail').innerHTML = `<a class="btn back" href="#learn">All questions</a><p class="soft" style="margin-top:1em">${LEVEL_NAME[q.level]}, ${esc(q.topic)}</p><h1 style="font-size:clamp(1.6rem,4vw,2.2rem)">${md(q.q)}</h1>
    <div class="say"><b>Say this in 30 seconds</b><p>${md(q.say)}</p></div>
    <h3>Senior depth</h3><ul>${q.deep.split('\n').map(x => `<li>${md(x.replace(/^- /, ''))}</li>`).join('')}</ul>
    <h3>Example: predict the output, then run it</h3>${editorHTML(edOf(q))}
    ${trapHTML(q)}${followHTML(q)}
    <h3>How well did you know it?</h3><div id="rate">${rateHTML}</div><p id="rated" class="soft" role="status" style="margin-top:.6em"></p>
    <div class="row" style="justify-content:space-between">${prev ? `<a class="btn" href="#q-${prev.id}">Previous</a>` : '<span></span>'}${next ? `<a class="btn" href="#q-${next.id}">Next question</a>` : ''}</div>`;
  wireEditor(edOf(q));
  $('rate').addEventListener('click', e => { const m = e.target.closest('[data-r]')?.dataset.r; if (!m) return; rate(q.id, m); list();
    $('rated').textContent = { again: 'It will come up again in your cards today.', nearly: 'It will come back in your cards tomorrow.', got: `Marked as known. It will come back in ${GAPS[prog[q.id].b]} days.` }[m]; });
  const here = $('list').querySelector('[aria-current]'), side = app.querySelector('.side');
  if (here && side.scrollHeight > side.clientHeight) side.scrollTop = here.offsetTop - 200;
}

let deck = null;
function makeDeck(level) {
  const pool = QS.filter(q => !level || q.level === level), now = Date.now();
  const due = pool.filter(q => prog[q.id] && prog[q.id].d <= now).sort((a, b) => prog[a.id].d - prog[b.id].d);
  deck = { level, ids: [...due, ...pool.filter(q => !prog[q.id])].map(q => q.id), done: 0, open: false };
}
function cards() {
  if (!deck) makeDeck('');
  const q = QS.find(x => x.id === deck.ids[0]);
  app.innerHTML = `<div class="wrap card"><div class="row" style="flex-wrap:nowrap"><select id="deck" aria-label="Level"><option value="">All levels</option>${LEVELS.map(l => `<option value="${l}" ${deck.level === l ? 'selected' : ''}>${LEVEL_NAME[l]}</option>`).join('')}</select><span class="soft" style="white-space:nowrap;flex:none">${deck.done} done, ${deck.ids.length} left</span></div>
  ${!q ? `<div class="face"><h2>You are up to date</h2><p>Nothing is due at this level. Cards you marked come back when it is time to review them.</p><div class="row"><a class="btn main" href="#mock">Take a mock interview</a><a class="btn" href="#code">Try a challenge</a></div></div>` :
  !deck.open ? `<div class="face"><p class="soft">${LEVEL_NAME[q.level]}, ${esc(q.topic)}</p><h2>${md(q.q)}</h2><p>Say your answer first.</p></div><button class="main" id="flip" style="width:100%">Show answer</button>` :
  `<div class="face"><h2>${md(q.q)}</h2><p style="font-size:1.15rem">${md(q.say)}</p>${trapHTML(q)}${followHTML(q)}<p><a href="#q-${q.id}">See the code example</a></p></div><div class="dock">${rateHTML}</div>`}</div>`;
  $('deck').addEventListener('change', e => { makeDeck(e.target.value); cards(); });
  $('flip')?.addEventListener('click', () => { deck.open = true; cards(); scrollTo(0, 0); app.querySelector('[data-r=got]').focus({ preventScroll: true }); });
  app.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => {
    rate(q.id, b.dataset.r); deck.ids.shift(); deck.open = false;
    if (b.dataset.r === 'again') deck.ids.splice(3, 0, q.id); else deck.done++;
    cards(); scrollTo(0, 0); $('flip')?.focus({ preventScroll: true });
  }));
}

const PLAY = { id: 'playground', code: 'import pandas as pd\n\ndf = pd.DataFrame({"desk": ["FX", "FX", "Rates"], "pnl": [10, -4, 7]})\nprint(df.groupby("desk")["pnl"].sum())' };
function code(id) {
  const c = CH.find(x => x.id === id);
  app.innerHTML = `<div class="wrap split ${id ? 'open' : ''}"><aside class="side"><h2>Coding challenges</h2><div class="list"><a href="#playground" ${id === 'playground' ? 'aria-current="page"' : ''}><span>Free playground</span></a>${LEVELS.map(l => `<h3>${LEVEL_NAME[l]}</h3>` + CH.filter(x => x.level === l).map(x => `<a href="#${x.id}" ${x.id === id ? 'aria-current="page"' : ''}><span>${md(x.q)}</span><small>${known(x.id) ? 'Passed' : ''}</small></a>`).join('')).join('')}</div></aside>
  <article class="detail"><a class="btn back" href="#code">All challenges</a>${c ? `<h1 style="margin-top:.5em">${md(c.q)}</h1><p>${md(c.task)}</p>${editorHTML({ ...c, tests: 1 })}
    <details><summary class="btn">See the tests</summary><pre class="box scroller" style="padding:14px;margin-top:10px">${paint(c.tests)}</pre></details><br>
    <details><summary class="btn">See a solution</summary><pre class="box scroller" style="padding:14px;margin-top:10px">${paint(c.solution)}</pre><p><b>Say this too:</b> ${md(c.why)}</p></details>`
  : `<h1 style="margin-top:.5em">Playground</h1><p>Write any Python. pandas, NumPy and Pydantic work too. Press Ctrl+Enter to run. Threads and web servers do not work in a browser.</p>${editorHTML(PLAY)}`}</article></div>`;
  wireEditor(c ? { id: c.id, code: c.code, tests: c.tests, passed() { const s = app.querySelector(`.list a[href="#${c.id}"] small`); if (s) s.textContent = 'Passed'; } } : PLAY);
}

let mock = null, tick;
const MARKS = ['I gave the main idea clearly', 'I gave a real example', 'I could handle the follow-up'];
function startMock(level, n) {
  const pool = QS.filter(q => !level || q.level === level).map(q => [Math.random(), q.id]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  mock = { ids: pool.slice(0, n), at: 0, open: false, end: Date.now() + 120000, marks: [], checks: [] }; mockView();
}
function mockView() {
  clearInterval(tick);
  if (!mock) {
    app.innerHTML = `<div class="wrap card"><h1>Mock interview</h1><p>You get two minutes for each question. Answer out loud, then check yourself honestly against the model answer.</p>
      <p><label for="mlevel">Level</label><select id="mlevel"><option value="">Mixed</option>${LEVELS.map(l => `<option value="${l}">${LEVEL_NAME[l]}</option>`).join('')}</select></p>
      <p><label for="mcount">Questions</label><select id="mcount"><option value="5">5 questions, about 10 minutes</option><option value="10">10 questions, about 20 minutes</option></select></p><button class="main" id="go">Start the interview</button></div>`;
    $('go').addEventListener('click', () => startMock($('mlevel').value, +$('mcount').value)); return;
  }
  const q = QS.find(x => x.id === mock.ids[mock.at]);
  if (!q) {
    const got = mock.marks.reduce((a, b) => a + b, 0), max = mock.ids.length * 3, weak = mock.ids.filter((_, i) => mock.marks[i] < 3);
    app.innerHTML = `<div class="wrap card"><h1>You scored ${got} out of ${max}</h1><p>${weak.length ? 'Go over these before your next attempt. They have been added to your cards.' : 'Full marks. Try a harder level next.'}</p><div class="list">${weak.map(id => `<a href="#q-${id}"><span>${md(QS.find(x => x.id === id).q)}</span><span>${mock.marks[mock.ids.indexOf(id)]} of 3</span></a>`).join('')}</div><br><button class="main" id="again">New interview</button></div>`;
    $('again').addEventListener('click', () => { mock = null; mockView(); }); return;
  }
  app.innerHTML = `<div class="wrap card"><div class="row" style="justify-content:space-between"><span>Question ${mock.at + 1} of ${mock.ids.length}</span>${mock.open ? '' : '<span class="clock" id="clock"></span>'}</div>
    <div class="face"><h2>${md(q.q)}</h2>${mock.open ? `<p style="font-size:1.15rem">${md(q.say)}</p>${followHTML(q)}` : '<p>Answer out loud: main idea, a real example, then the trade-off.</p>'}</div>
    ${mock.open ? `${MARKS.map((m, i) => `<label class="check"><input type="checkbox" id="mark${i}" ${mock.checks[i] ? 'checked' : ''}>${m}</label>`).join('')}<button class="main" id="nextq" style="width:100%;margin-top:12px">${mock.at + 1 < mock.ids.length ? 'Next question' : 'See my score'}</button>` : '<button class="main" id="reveal" style="width:100%">I have answered, show the model answer</button>'}
    <p style="margin-top:14px"><button id="quit">End interview</button></p></div>`;
  const draw = () => { if (!$('clock')) return clearInterval(tick); const s = Math.ceil((mock.end - Date.now()) / 1000), a = Math.abs(s); $('clock').textContent = `${s < 0 ? '+' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`; $('clock').classList.toggle('late', s <= 20); };
  if (!mock.open) { draw(); tick = setInterval(draw, 500); }
  $('reveal')?.addEventListener('click', () => { mock.open = true; mockView(); scrollTo(0, 0); });
  MARKS.forEach((_, i) => $('mark' + i)?.addEventListener('change', e => { mock.checks[i] = e.target.checked; }));
  $('nextq')?.addEventListener('click', () => {
    const n = MARKS.filter((_, i) => mock.checks[i]).length;
    mock.marks.push(n); rate(q.id, n === 3 ? 'got' : n ? 'nearly' : 'again');
    if (n < 3) prog[q.id].d = Date.now(), local.set('progress', prog);
    Object.assign(mock, { at: mock.at + 1, open: false, checks: [], end: Date.now() + 120000 }); mockView(); scrollTo(0, 0);
  });
  $('quit').addEventListener('click', () => { mock = null; mockView(); });
}

function route() {
  clearInterval(tick);
  if (current) stopRun('Stopped.');
  const h = location.hash.slice(1), lv = LEVELS.find(l => h === 'learn-' + l);
  let tab = '';
  if (lv) { filter = { text: '', level: lv }; tab = 'learn'; learn(); }
  else if (h === 'learn' || h.startsWith('q-')) { tab = 'learn'; learn(h.slice(2)); }
  else if (h === 'cards') { tab = h; if (!deck || !deck.ids.length) makeDeck(deck?.level || ''); cards(); }
  else if (h === 'code' || h === 'playground' || h.startsWith('ch-')) { tab = 'code'; code(h === 'code' ? '' : h); }
  else if (h === 'mock') { tab = h; mockView(); }
  else home();
  document.querySelectorAll('nav a').forEach(a => a.getAttribute('href') === '#' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
}

// ---------- Settings and start ----------
const root = document.documentElement, darkQuery = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (root.dataset.mode || root.dataset.theme || (darkQuery.matches ? 'dark' : 'light')) === 'dark';
const label = () => { $('mode').textContent = isDark() ? 'Light' : 'Dark'; $('mode').setAttribute('aria-label', `Switch to ${isDark() ? 'light' : 'dark'} mode`); };
const raw = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
$('mode').addEventListener('click', () => { root.dataset.mode = isDark() ? 'light' : 'dark'; raw('aim-mode', root.dataset.mode); label(); });
$('size').addEventListener('click', () => { root.dataset.size = (+(root.dataset.size || 0) + 1) % 3; raw('aim-size', root.dataset.size); });
darkQuery.addEventListener('change', label);
const themeWatch = new MutationObserver(label); themeWatch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
label();

async function start(saved) {
  if (saved?.mock) mock = saved.mock;
  try {
    const text = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.text(); };
    const [out, ch, ...files] = await Promise.all(['content/python-outputs.json', 'content/python-challenges.md', ...FILES].map(text));
    OUT = JSON.parse(out); CH = parse(ch); QS = files.flatMap(parse);
  } catch { app.innerHTML = '<div class="wrap band"><h1>The questions did not load</h1><p>Check your connection, then reload the page.</p></div>'; return; }
  addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
  route(); connect();
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ mock }));
if (hot?.ready) hot.ready(start); else start(hot?.data);
}
