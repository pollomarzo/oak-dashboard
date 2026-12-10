import { JOURNAL_RE, CHECKS_TEXT, FetchError, ghStats, loadJournal, loadPapers, rate, setToken, waitingOnEditors } from './data.js';

const TOKEN_KEY = 'oak.token';
const OAUTH_KEY = 'oak.oauth';
const SNAPSHOT_KEY = 'oak.snapshot';
const FILTER_KEY = 'oak.filter';

const store = {
  get(k) {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      sessionStorage.setItem(k, v);
    } catch {}
  },
  del(k) {
    try {
      sessionStorage.removeItem(k);
    } catch {}
  },
};

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}
const link = (href, text, cls) => h('a', { href, class: cls, rel: 'noopener' }, text);
const hhmm = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const journal = params.get('journal');
let config = { clientId: null, defaultJournal: null };
let viewer = null;
let busy = false;
let paperCount = 0;

/* Login */

function b64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function login() {
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  store.set(OAUTH_KEY, JSON.stringify({ state, verifier, journal: journal && JOURNAL_RE.test(journal) ? journal : null }));
  const q = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: `${location.origin}/auth/callback`,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    allow_signup: 'false',
  });
  location.assign(`https://github.com/login/oauth/authorize?${q}`);
}

function logout() {
  store.del(TOKEN_KEY);
  setToken(null);
  viewer = null;
  renderAccount();
}

function renderAccount() {
  const box = $('account');
  box.replaceChildren();
  if (viewer) {
    box.append(h('span', { class: 'muted' }, `@${viewer}`), ' ', h('button', { type: 'button', onclick: logout }, 'Log out'));
  } else if (config.clientId) {
    box.append(h('button', { type: 'button', class: 'primary', onclick: login }, 'Log in with GitHub'));
  } else {
    box.append(h('span', { class: 'muted', title: 'This deployment has no GitHub OAuth App set. See the README.' }, 'Login not configured'));
  }
  renderHint();
}

function renderHint() {
  const box = $('hint');
  if (viewer || !config.clientId || !JOURNAL_RE.test(journal ?? '')) return box.replaceChildren();
  const many = paperCount > 10;
  box.replaceChildren(
    h(
      'p',
      { class: `hint${many ? ' hint-strong' : ''}` },
      `Not logged in: GitHub allows 60 calls an hour, enough for about ten papers${many ? `; this journal has ${paperCount}` : ''}. `,
      h('button', { type: 'button', class: 'link-button', onclick: login }, 'Log in'),
      ' to raise it to 5000.',
    ),
  );
}

/* Rendering */

function cmdBlock(cmd) {
  const code = h('code', { class: 'cmd' }, cmd);
  const button = h('button', { type: 'button', class: 'copy', 'aria-label': `Copy ${cmd}` }, 'Copy');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      button.textContent = 'Copied';
    } catch {
      // No clipboard access: select the text for Ctrl+C.
      getSelection().selectAllChildren(code);
      button.textContent = 'Selected';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1500);
  });
  return h('div', { class: 'cmd-row' }, code, button);
}

function stateBadge(p) {
  if (p.error) return h('span', { class: 'badge bad' }, 'error');
  const cls = p.state.bad ? 'bad' : p.state.ok ? 'ok' : ['approve', 'draft', 'terminal', 'doipr'].includes(p.state.key) ? 'warn' : '';
  return h('span', { class: `badge ${cls}` }, p.state.key === 'published' ? 'published' : labelFor(p.state.key));
}
function labelFor(key) {
  return {
    unlinked: 'unlinked',
    setup: 'setup',
    failed: 'deposit failed',
    approve: 'approval',
    running: 'depositing',
    draft: 'Zenodo draft',
    terminal: 'deposit in terminal',
    doipr: 'DOI PR',
    tag: 'ready to tag',
    nodoi: 'no DOI yet',
    unknown: 'unknown',
    nodeposit: 'tagged',
  }[key] ?? key;
}

const CHECKS_CLASS = { passing: 'ok', failing: 'bad', held: 'warn', incomplete: 'warn', queued: 'wait', running: 'wait' };

function author(login) {
  return login.endsWith('[bot]') || login === 'unknown' ? login : link(`https://github.com/${login}`, `@${login}`);
}

function prLine(pr) {
  const tags = [];
  tags.push(
    pr.noJournalChecks
      ? h('span', { class: 'badge bad' }, 'no checks ran: close and reopen it')
      : h('span', { class: `badge ${CHECKS_CLASS[pr.checks] ?? ''}` }, `checks ${CHECKS_TEXT[pr.checks]}`),
  );
  if (pr.heldRun) tags.push(link(pr.heldRun, 'approve runs'));
  if (pr.gated.length) tags.push(pr.approved ? h('span', { class: 'badge ok' }, 'code owner approved') : h('span', { class: 'badge warn' }, `needs code-owner review (${pr.gated.length === 1 ? pr.gated[0] : `${pr.gated.length} gated files`})`));
  if (pr.draft) tags.push(h('span', { class: 'tag' }, 'draft'));
  if (pr.kind === 'doi') tags.push(h('span', { class: 'tag' }, 'DOI PR'));
  if (pr.kind === 'upgrade') tags.push(h('span', { class: 'tag' }, 'engine upgrade'));
  return h('li', {}, h('div', {}, link(pr.url, `#${pr.number}`), ` ${pr.title}`), h('div', { class: 'pr-meta' }, h('span', { class: 'muted' }, 'by ', author(pr.author)), tags));
}

const GROUPS = [
  ['fix', 'Failed or blocked'],
  ['queued', 'Checks waiting to run'],
  ['approve', 'Approve, publish or deposit'],
  ['merge', 'Review and merge'],
  ['other', 'Upgrades and registry'],
];

function todoItem(w) {
  return h('li', {}, h('span', { class: 'where' }, w.where), ' ', link(w.href, w.text), w.pr ? [' ', link(w.pr, 'PR')] : null, w.run ? [' ', link(w.run, 'run')] : null, w.cmd ? cmdBlock(w.cmd) : null);
}

function todoGroups(waiting) {
  return GROUPS.map(([key, label]) => {
    // A snapshot cached before groups existed has none.
    const items = waiting.filter((w) => (w.group ?? 'other') === key);
    if (!items.length) return null;
    return h('div', { class: `todo-group todo-${key}` }, h('h3', {}, label, ' ', h('span', { class: 'count' }, String(items.length))), h('ul', { class: 'todo' }, items.map(todoItem)));
  });
}

// Which paper cards the editor opened or closed by hand, kept across refreshes.
const toggled = new Map();

function paperRow(p, todo) {
  const name = p.repo.split('/')[1];
  const head = h(
    'summary',
    { class: 'paper-head' },
    h('span', { class: 'paper-name' }, name, p.registered ? null : h('span', { class: 'tag' }, 'not in registry')),
    h(
      'span',
      { class: 'paper-badges' },
      todo ? h('span', { class: 'badge warn' }, `${todo} to do`) : null,
      (p.prs ?? []).map((pr) => h('span', { class: `badge ${pr.noJournalChecks ? 'bad' : (CHECKS_CLASS[pr.checks] ?? '')}` }, `#${pr.number} ${pr.noJournalChecks ? 'no checks' : CHECKS_TEXT[pr.checks]}`)),
      stateBadge(p),
    ),
  );
  const body = [];
  if (p.error) {
    body.push(h('p', { class: 'state bad-text' }, p.error));
  } else {
    body.push(
      h(
        'p',
        { class: 'state' },
        p.state.href ? link(p.state.href, p.state.text) : p.state.text,
        p.state.run ? [' ', link(p.state.run, 'failed run')] : null,
        p.state.newVersion ? [' ', link(p.state.newVersion, 'click New version on Zenodo first')] : null,
      ),
    );
    for (const c of p.state.commands ?? []) body.push(h('p', { class: 'muted small' }, c.note), cmdBlock(c.cmd));
    const facts = [];
    facts.push(p.doi ? h('span', {}, 'DOI ', p.publishedOnZenodo ? link(p.zenodo.recordUrl, p.doi) : p.doi) : h('span', {}, 'no DOI'));
    if (p.sandbox) facts.push(h('span', { class: 'tag warn-tag', title: 'Zenodo sandbox DOI; run Reserve DOI with the sandbox off, or oak release reserve-doi, for a real one' }, 'sandbox'));
    if (p.latestTag) facts.push(h('span', {}, `latest tag ${p.latestTag}`));
    if (p.pin) facts.push(p.oldPin ? h('span', { class: 'tag warn-tag', title: 'Too old for oak release; run oak upgrade' }, `oak ${p.pin}`) : h('span', {}, `oak ${p.pin}`));
    facts.push(link(p.links.reserveDoi, 'Reserve DOI'));
    facts.push(link(p.url, 'repo'));
    body.push(h('p', { class: 'facts muted' }, facts.flatMap((f, i) => (i ? [' · ', f] : [f]))));
    if (p.prs.length) body.push(h('ul', { class: 'prs' }, p.prs.map(prLine)));
  }
  const open = toggled.get(p.repo) ?? (todo > 0 || !!p.error || !!p.state?.bad);
  const details = h('details', { open }, head, h('div', { class: 'paper-body' }, body));
  details.addEventListener('toggle', () => toggled.set(p.repo, details.open));
  return h('li', { class: 'paper' }, details);
}

function stateKey(p) {
  return p.error ? 'error' : p.state.key;
}

function papersSection(j, papers, waiting) {
  const todo = (p) => waiting.filter((w) => w.where === p.repo.split('/')[1]).length;
  const needs = (p) => todo(p) > 0 || !!p.error;
  const order = (p) => (needs(p) ? 0 : 1) * 2 + (p.registered ? 0 : 1);
  const sorted = [...papers].sort((a, b) => order(a) - order(b) || a.repo.localeCompare(b.repo));

  const states = new Map();
  for (const p of sorted) states.set(stateKey(p), (states.get(stateKey(p)) ?? 0) + 1);
  const filters = [
    ['all', 'All', () => true],
    ['todo', 'Waiting on editors', needs],
    ['prs', 'Open PRs', (p) => !!p.prs?.length],
    ...[...states.keys()].map((k) => [`state:${k}`, k === 'error' ? 'error' : labelFor(k), (p) => stateKey(p) === k]),
  ].map(([key, label, test]) => ({ key, label, test, count: sorted.filter(test).length }));

  let saved = {};
  try {
    const s = JSON.parse(store.get(FILTER_KEY) || 'null');
    if (s?.journal === j.journal) saved = s;
  } catch {}
  let chosen = filters.find((f) => f.key === saved.filter && f.count) ?? filters[0];
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Find a paper', 'aria-label': 'Find a paper by name', value: saved.q ?? '', autocomplete: 'off', spellcheck: 'false' });
  const buttons = filters
    .filter((f) => f.count || f.key === 'all')
    .map((f) => {
      f.button = h('button', { type: 'button', class: 'chip', onclick: () => ((chosen = f), update()) }, f.label, ' ', h('span', { class: 'count' }, String(f.count)));
      return f.button;
    });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Show papers' }, buttons);
  const list = h('div', {});

  const update = () => {
    store.set(FILTER_KEY, JSON.stringify({ journal: j.journal, filter: chosen.key, q: search.value }));
    for (const f of filters) f.button?.setAttribute('aria-pressed', String(f === chosen));
    const q = search.value.trim().toLowerCase();
    const shown = sorted.filter((p) => chosen.test(p) && (!q || p.repo.toLowerCase().includes(q)));
    list.replaceChildren(shown.length ? h('ul', { class: 'papers' }, shown.map((p) => paperRow(p, todo(p)))) : h('p', { class: 'muted' }, 'No paper matches.'));
  };
  search.addEventListener('input', update);
  update();

  return h(
    'section',
    {},
    h('h2', {}, 'Papers'),
    sorted.length ? [h('div', { class: 'filters' }, search, chips), list] : h('p', { class: 'muted' }, 'No papers found in the registry or among the owner\'s repos.'),
    h('p', { class: 'muted small' }, `Papers come from registry/papers.yml and from the ${j.scanned} repos of ${j.journal.split('/')[0]} checked for a pins.yml that points at this journal.`),
  );
}

function render(model, { cached = false } = {}) {
  const { j, papers, waiting, at } = model;
  document.title = `${j.name} | oak dashboard`;
  paperCount = papers.length;
  renderHint();
  const main = $('main');
  main.replaceChildren();

  main.append(
    h(
      'section',
      { class: 'journal' },
      h('h1', {}, j.name),
      h('p', { class: 'muted' }, link(`https://github.com/${j.journal}`, j.journal), ` · ${papers.length} paper${papers.length === 1 ? '' : 's'} · ${waiting.length} waiting on editors`),
      h(
        'p',
        { class: 'facts' },
        'Site build: ',
        j.site ? link(j.site.url, j.site.status !== 'completed' ? 'running' : j.site.conclusion === 'success' ? 'ok' : j.site.conclusion) : h('span', { class: 'muted' }, 'no runs'),
        ' · ',
        link(`https://github.com/${j.journal}/blob/${j.branch}/registry/papers.yml`, 'registry'),
      ),
      j.problems.map((t) => h('p', { class: 'bad-text' }, t)),
    ),
  );

  main.append(h('section', {}, h('h2', {}, 'Waiting on editors'), waiting.length ? todoGroups(waiting) : h('p', { class: 'muted' }, 'Nothing right now.')));

  main.append(papersSection(j, papers, waiting));

  $('updated').textContent = `${cached ? 'Cached' : 'Updated'} ${hhmm(new Date(at))}`;
  renderRate();
}

let lastUsed = null;

function renderRate() {
  const el = $('limits');
  if (!JOURNAL_RE.test(journal ?? '')) return el.replaceChildren();
  const parts = [];
  if (rate.remaining != null) {
    const reset = rate.reset ? ` (resets ${hhmm(new Date(rate.reset * 1000))})` : '';
    parts.push(h('strong', {}, `GitHub calls left: ${rate.remaining} of ${rate.limit}${reset}.`));
    if (lastUsed != null) parts.push(` Last refresh used ${lastUsed}.`);
    parts.push(' ');
  }
  parts.push(
    viewer
      ? 'Every refresh, by hand or the automatic one every 3 minutes, uses GitHub API calls; answers that have not changed cost nothing.'
      : 'Every refresh, by hand or the automatic one every 15 minutes, uses GitHub API calls.',
  );
  el.replaceChildren(h('p', { class: 'wrap' }, parts));
}

function showError(text) {
  $('status').replaceChildren(h('p', { class: 'error' }, text));
}

async function refresh() {
  if (busy) return;
  busy = true;
  $('refresh').disabled = true;
  const progress = (text, value, max) => $('status').replaceChildren(h('p', { class: 'muted loading', role: 'status' }, text, max ? h('progress', { value, max }) : null));
  progress('Loading the journal...');
  const before = { ...ghStats };
  try {
    const j = await loadJournal(journal);
    const count = (n) => progress(`Loading papers: ${n} of ${j.papers.length}`, n, j.papers.length);
    count(0);
    const papers = await loadPapers(
      j,
      (p, e) => {
        if (e instanceof FetchError && e.status === 401) throw e;
        return { ...p, url: `https://github.com/${p.repo}`, error: e.message };
      },
      count,
    );
    const { meta, ...jj } = j;
    const model = { j: jj, papers, waiting: waitingOnEditors(j, papers), at: Date.now() };
    store.set(SNAPSHOT_KEY, JSON.stringify({ journal, model }));
    $('status').replaceChildren();
    render(model);
  } catch (e) {
    if (e instanceof FetchError && e.status === 401) logout();
    showError(e.message);
    renderRate();
  } finally {
    // Logged in, a 304 answer is free.
    lastUsed = ghStats.calls - before.calls - (viewer ? ghStats.notModified - before.notModified : 0);
    renderRate();
    busy = false;
    $('refresh').disabled = false;
  }
}

// Logged out, GitHub allows 60 calls an hour, so the page refreshes less often. A hidden tab
// skips its turn and catches up when shown again.
function autoRefresh() {
  const every = () => (viewer ? 3 : 15) * 60 * 1000;
  let last = Date.now();
  const tick = () => {
    if (document.hidden || busy || Date.now() - last < every()) return;
    last = Date.now();
    refresh();
  };
  setInterval(tick, 30 * 1000);
  document.addEventListener('visibilitychange', tick);
  $('refresh').addEventListener('click', () => (last = Date.now()));
}

function renderPicker() {
  $('controls').hidden = true;
  const examples = ['impact-scholars/impact-scholars.github.io'];
  $('main').replaceChildren(
    h(
      'section',
      { class: 'picker' },
      h('h1', {}, 'oak editor dashboard'),
      h('p', {}, 'What waits on a journal\'s editors, across the journal repo and every paper repo. It only reads; each item links to the GitHub or Zenodo page where you act, and prints the oak command when the terminal can do it.'),
      h(
        'form',
        { method: 'get', action: '/' },
        h('label', { for: 'journal' }, 'Journal repo'),
        h('div', { class: 'row' }, h('input', { id: 'journal', name: 'journal', placeholder: 'owner/name', required: true, autocomplete: 'off', spellcheck: 'false' }), h('button', { type: 'submit', class: 'primary' }, 'Open')),
      ),
      journal ? h('p', { class: 'error' }, 'That is not a GitHub repo name. Use owner/name.') : null,
      h('p', { class: 'muted' }, 'Examples: ', examples.flatMap((x, i) => [i ? ', ' : '', link(`/?journal=${x}`, x)])),
    ),
  );
}

async function main() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) config = await res.json();
  } catch {}
  const token = store.get(TOKEN_KEY);
  if (token) {
    setToken(token);
    try {
      const res = await fetch('https://api.github.com/user', { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } });
      if (res.ok) viewer = (await res.json()).login;
      else if (res.status === 401) logout();
    } catch {}
  }
  renderAccount();
  renderRate();

  if (!journal && config.defaultJournal) {
    location.replace(`/?journal=${config.defaultJournal}`);
    return;
  }
  if (!journal || !JOURNAL_RE.test(journal)) return renderPicker();

  $('refresh').addEventListener('click', refresh);
  autoRefresh();
  try {
    const snap = JSON.parse(store.get(SNAPSHOT_KEY) || 'null');
    if (snap?.journal === journal) render(snap.model, { cached: true });
  } catch {}
  refresh();
}

main();
