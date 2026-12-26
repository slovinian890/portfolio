// Collects live stats for the hero panel and serves them at /api/stats.
// API keys stay in this process; the browser only ever sees the numbers below.
// Local preview (also serves the site): node --env-file-if-exists=docker/.env server/stats.mjs --dev
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const env = process.env;
const PORT = Number(env.PORT || 8081);
const DEV = process.argv.includes('--dev');
const HOST = DEV ? '127.0.0.1' : '0.0.0.0';
const GITHUB_USER = env.GITHUB_USER || 'slovinian890';
const LEETCODE_USER = env.LEETCODE_USER || 'filip890';

const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 60_000;
const MAX_STALE_MS = 24 * 60 * 60_000;
const HEATMAP_WEEKS = 26;

async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { 'User-Agent': 'portfolio-stats', ...options.headers },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`);
  return res;
}
const bearer = (key) => ({ headers: { Authorization: `Bearer ${key}` } });

async function github() {
  const [html, repos] = await Promise.all([
    request(`https://github.com/users/${GITHUB_USER}/contributions`).then((r) => r.text()),
    request(`https://api.github.com/users/${GITHUB_USER}/repos?sort=pushed&per_page=1`).then((r) => r.json()),
  ]);

  // The public calendar has no JSON version: counts live in tooltips keyed by cell id.
  const counts = new Map();
  for (const [, id, text] of html.matchAll(/<tool-tip[^>]*\bfor="([^"]+)"[^>]*>([^<]*)/g)) {
    counts.set(id, Number(text.match(/^([\d,]+) contribution/)?.[1].replace(/,/g, '') || 0));
  }
  const days = [];
  for (const [tag] of html.matchAll(/<td[^>]*\bdata-date=[^>]*>/g)) {
    const attr = (name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
    days.push({ date: attr('data-date'), level: Number(attr('data-level')), count: counts.get(attr('id')) ?? 0 });
  }
  const total = html.match(/([\d,]+)\s+contributions?\s+in the last year/)?.[1];
  if (!days.length || !total) throw new Error('GitHub calendar format changed');

  days.sort((a, b) => a.date.localeCompare(b.date));
  const daysThisWeek = new Date(days.at(-1).date).getUTCDay() + 1;
  return {
    user: GITHUB_USER,
    total: Number(total.replace(/,/g, '')),
    days: days.slice(-((HEATMAP_WEEKS - 1) * 7 + daysThisWeek)),
    latest: repos[0] ? { name: repos[0].name, url: repos[0].html_url, at: repos[0].pushed_at } : null,
  };
}

// LeetCode only lists active days (UTC midnight, in seconds), so fill in the quiet ones.
function leetcodeDays(calendar) {
  const DAY = 86_400;
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const daysThisWeek = new Date(today * 1000).getUTCDay() + 1;
  const length = (HEATMAP_WEEKS - 1) * 7 + daysThisWeek;
  return Array.from({ length }, (_, i) => {
    const time = today - (length - 1 - i) * DAY;
    const count = calendar[time] ?? 0;
    const level = [1, 3, 6, 11].filter((min) => count >= min).length;
    return { date: new Date(time * 1000).toISOString().slice(0, 10), level, count };
  });
}

async function leetcode() {
  const query = `query($u:String!){
    matchedUser(username:$u){submitStatsGlobal{acSubmissionNum{difficulty count}} userCalendar{submissionCalendar}}
    recentAcSubmissionList(username:$u,limit:1){title titleSlug timestamp}
  }`;
  const res = await request('https://leetcode.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: 'https://leetcode.com' },
    body: JSON.stringify({ query, variables: { u: LEETCODE_USER } }),
  });
  const { data } = await res.json();
  if (!data?.matchedUser) throw new Error('LeetCode user not found');
  const solved = Object.fromEntries(
    data.matchedUser.submitStatsGlobal.acSubmissionNum.map((d) => [d.difficulty.toLowerCase(), d.count])
  );
  const last = data.recentAcSubmissionList?.[0];
  return {
    user: LEETCODE_USER,
    solved,
    days: leetcodeDays(JSON.parse(data.matchedUser.userCalendar?.submissionCalendar || '{}')),
    latest: last
      ? { name: last.title, url: `https://leetcode.com/problems/${last.titleSlug}/`, at: new Date(last.timestamp * 1000).toISOString() }
      : null,
  };
}

async function faceit() {
  const api = 'https://open.faceit.com/data/v4/players';
  const auth = bearer(env.FACEIT_API_KEY);
  const player = await request(`${api}?nickname=${encodeURIComponent(env.FACEIT_NICKNAME)}`, auth).then((r) => r.json());
  const cs2 = player.games?.cs2;
  if (!cs2) throw new Error('FACEIT player has no CS2 profile');
  const { lifetime = {} } = await request(`${api}/${player.player_id}/stats/cs2`, auth).then((r) => r.json());
  return {
    user: player.nickname,
    elo: cs2.faceit_elo,
    level: cs2.skill_level,
    kd: lifetime['Average K/D Ratio'] ?? null,
    winRate: lifetime['Win Rate %'] ?? null,
  };
}

async function revenuecat() {
  // Only the metrics named in REVENUECAT_METRICS are ever made public.
  const allowed = (env.REVENUECAT_METRICS || 'mrr,active_subscriptions').split(',').map((s) => s.trim());
  const url = `https://api.revenuecat.com/v2/projects/${encodeURIComponent(env.REVENUECAT_PROJECT_ID)}/metrics/overview`;
  const { metrics = [] } = await request(url, bearer(env.REVENUECAT_API_KEY)).then((r) => r.json());
  const chosen = allowed.map((id) => metrics.find((m) => m.id === id)).filter(Boolean);
  if (!chosen.length) throw new Error('No matching RevenueCat metrics');
  return { metrics: chosen.map(({ id, name, unit, value }) => ({ id, name, unit, value })) };
}

const sources = { github, leetcode };
if (env.FACEIT_API_KEY && env.FACEIT_NICKNAME) sources.faceit = faceit;
if (env.REVENUECAT_API_KEY && env.REVENUECAT_PROJECT_ID) sources.revenuecat = revenuecat;

const cache = {};
async function read(name) {
  const entry = (cache[name] ??= { data: null, at: 0, nextTry: 0, pending: null });
  if (Date.now() >= entry.nextTry && !entry.pending) {
    entry.pending = sources[name]()
      .then((data) => {
        entry.data = data;
        entry.at = Date.now();
        entry.nextTry = entry.at + REFRESH_MS;
      })
      .catch((err) => {
        entry.nextTry = Date.now() + RETRY_MS;
        console.error(`[${name}] ${err.message}`);
      })
      .finally(() => { entry.pending = null; });
  }
  await entry.pending;
  const usable = entry.data && Date.now() - entry.at < MAX_STALE_MS;
  return usable ? { ...entry.data, updatedAt: new Date(entry.at).toISOString() } : null;
}

const DEV_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/script.js': ['script.js', 'text/javascript; charset=utf-8'],
};

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/stats') {
    const names = Object.keys(sources);
    const values = await Promise.all(names.map(read));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(Object.fromEntries(names.map((n, i) => [n, values[i]]))));
  }
  if (DEV && Object.hasOwn(DEV_FILES, pathname)) {
    const [file, type] = DEV_FILES[pathname];
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    return res.end(await readFile(new URL(`../${file}`, import.meta.url)));
  }
  res.writeHead(404).end();
}).listen(PORT, HOST, () => console.log(`stats on ${HOST}:${PORT} (${Object.keys(sources).join(', ')})`));
