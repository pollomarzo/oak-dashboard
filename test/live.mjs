// Prints the dashboard model for a journal: node test/live.mjs owner/repo
// GITHUB_TOKEN raises the rate limit; without it the run uses the anonymous 60 per hour.
// TWICE=1 loads twice and prints the API calls each load used to stderr.
import { loadJournal, loadPapers, waitingOnEditors, setToken, rate, ghStats, cacheBytes } from '../public/data.js';

setToken(process.env.GITHUB_TOKEN);
const headers = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
const used = async () => (await (await fetch('https://api.github.com/rate_limit', { headers })).json()).resources.core.used;

async function load() {
  const j = await loadJournal(process.argv[2]);
  return { j, papers: await loadPapers(j) };
}

let out;
for (let i = 1; i <= (process.env.TWICE ? 2 : 1); i++) {
  const before = await used();
  const stats = { ...ghStats };
  out = await load();
  const after = await used();
  if (process.env.TWICE) {
    console.error(`load ${i}: ${ghStats.calls - stats.calls} requests, ${ghStats.notModified - stats.notModified} answered 304, ${after - before} counted against the limit, cache ${cacheBytes()} bytes`);
  }
}
const { j, papers } = out;
const { meta, ...journal } = j;
console.log(JSON.stringify({ journal: { ...journal, papers: undefined }, papers, waiting: waitingOnEditors(j, papers), rate }, null, 2));
