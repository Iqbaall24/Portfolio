import page from '../index.html';
import chart from '../lib/chart-4.4.1.umd.js';
import favicon from '../icons/favicon.ico';
import touchIcon from '../icons/apple-touch-icon.png';

// Cloudflare Access asks for the owner's email before a request gets here and
// then sets ctx.access. Who may sign in is set in the Cloudflare dashboard, not
// in this public file. Without a sign-in nothing is served, so switching Access
// off closes the site instead of opening it.
const KEEP = 100;          // older versions of the trades that stay restorable
const MAX_BYTES = 1000000;

const HEADERS = {
  'Cache-Control': 'private, no-cache',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};
const send = (body, type, status = 200) => new Response(body, {status, headers: {...HEADERS, 'Content-Type': type}});
const icon = (body, type) => new Response(body, {headers: {...HEADERS, 'Cache-Control': 'private, max-age=86400', 'Content-Type': type}});
const json = (data, status = 200) => new Response(JSON.stringify(data),
  {status, headers: {...HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json'}});

export default {
  async fetch(request, env, ctx) {
    if (!ctx.access) return send('Sign-in is not set up for this site yet.', 'text/plain', 403);
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/portfolio') return await portfolio(request, env, url);
      if (url.pathname === '/api/idx' && request.method === 'GET') return json(await idxPrices());
      if (url.pathname === '/api/news' && request.method === 'GET') return json(await news(env, url.searchParams.get('id')));
    } catch (e) {
      console.error(JSON.stringify({message: 'request failed', path: url.pathname, method: request.method, error: String(e)}));
      return json({error: 'Server error'}, 500);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return send('Not allowed', 'text/plain', 405);
    if (url.pathname === '/') return send(page, 'text/html; charset=utf-8');
    if (url.pathname === '/lib/chart-4.4.1.umd.js') return send(chart, 'text/javascript; charset=utf-8');
    // Browsers also ask for these two addresses at the root, whatever the page links to
    if (/^\/(icons\/)?favicon\.ico$/.test(url.pathname)) return icon(favicon, 'image/x-icon');
    if (/^\/(icons\/)?apple-touch-icon(-precomposed)?\.png$/.test(url.pathname)) return icon(touchIcon, 'image/png');
    return send('Not found', 'text/plain', 404);
  },
};

// Latest IDX prices. Browsers may not ask Yahoo themselves (CORS), so the Worker does,
// at most once a minute per stock. Yahoo itself runs 10 minutes behind the exchange.
// The tickers come from the page, so there is one list to keep; USD/IDR is for News.
const TICKERS = [...page.match(/const IDX_TICKERS = \{([^}]*)\}/)[1].matchAll(/(\w+):\s*'([^']+)'/g), ['', 'USDIDR', 'IDR%3DX']];
async function idxPrices() {
  const symbols = {};
  await Promise.allSettled(TICKERS.map(async ([, sym, yahoo]) => {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${yahoo}?interval=1d&range=5d`, {
      headers: {'User-Agent': 'Mozilla/5.0'}, signal: AbortSignal.timeout(8000),
      cf: {cacheEverything: true, cacheTtlByStatus: {'200-299': 55, '300-599': 0}},
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const res = (await r.json()).chart.result[0], close = res.indicators.quote[0].close ?? [];
    const bars = (res.timestamp ?? []).map((t, i) => [t, close[i]]).filter(b => b[1] > 0);
    if (res.meta.regularMarketPrice > 0 && bars.length) symbols[sym] = {price: res.meta.regularMarketPrice, time: res.meta.regularMarketTime, bars};
  })).then(all => {
    const failed = all.filter(x => x.status === 'rejected');
    if (failed.length) console.warn(JSON.stringify({message: 'IDX prices missing', count: failed.length, error: String(failed[0].reason)}));
  });
  return {updated: Date.now(), symbols};
}

// News entries are written straight to the database, so a new one needs no deploy.
// Without an id: the list, plus the newest research brief and IHSG & MSCI entry in full. With an id: that entry.
async function news(env, id) {
  const full = row => {
    if (!row) return null;
    let body = null;
    try { body = JSON.parse(row.body); } catch { console.warn(JSON.stringify({message: 'news entry is not JSON', id: row.id})); }
    return {...row, body};
  };
  if (id) return {entry: full(await env.DB.prepare('SELECT * FROM news WHERE id = ?').bind(id).first())};
  const [list, brief, msci] = await env.DB.batch([
    env.DB.prepare(`SELECT id, kind, published_at, topic, title, CASE WHEN json_valid(body) THEN json_extract(body, '$.summary') END AS summary
      FROM news ORDER BY published_at DESC, id DESC LIMIT 500`),
    env.DB.prepare("SELECT * FROM news WHERE kind = 'brief' ORDER BY published_at DESC, id DESC LIMIT 1"),
    env.DB.prepare("SELECT * FROM news WHERE kind = 'idx' ORDER BY published_at DESC, id DESC LIMIT 1"),
  ]);
  return {items: list.results, brief: full(brief.results[0]), msci: full(msci.results[0])};
}

const latest = env => env.DB.prepare('SELECT version, state FROM saves ORDER BY version DESC LIMIT 1').first();

async function portfolio(request, env, url) {
  // A page from before v9.2 left open would drop the newer trade fields and types when it saves.
  // It shows "Sign in again" on a 401, and its button loads the current page.
  if (request.headers.get('X-App-Format') !== '2') return json({error: 'Reload the page'}, 401);
  if (request.method === 'GET') {
    const row = await latest(env);
    return json({version: row?.version ?? 0, state: row ? JSON.parse(row.state) : null});
  }
  if (request.method !== 'PUT') return json({error: 'Not allowed'}, 405);
  // Only this page may save, not another site the owner happens to have open
  if (request.headers.get('Origin') !== url.origin) return json({error: 'Not allowed'}, 403);
  if (!(Number(request.headers.get('Content-Length')) <= MAX_BYTES)) return json({error: 'Too large'}, 413);
  let body;
  try { body = await request.json(); } catch { return json({error: 'Not JSON'}, 400); }
  const {base, state} = body ?? {};
  const list = v => Array.isArray(v) && v.every(a => a && typeof a.symbol === 'string' && Array.isArray(a.trades));
  if (!Number.isInteger(base) || base < 0 || state?.v !== 2 || !list(state.crypto) || !list(state.idx)) return json({error: 'Not a portfolio'}, 400);

  // Saves only on top of the version the page last saw, in one statement, so two
  // devices can never overwrite each other unnoticed.
  const version = base + 1;
  const done = await env.DB.prepare(
    'INSERT INTO saves (version, saved_at, state) SELECT ?1, ?2, ?3 WHERE (SELECT COALESCE(MAX(version), 0) FROM saves) = ?4')
    .bind(version, new Date().toISOString(), JSON.stringify(state), base).run();
  if (!done.meta.changes) return json({error: 'Changed on another device'}, 409);
  await env.DB.prepare('DELETE FROM saves WHERE version <= ?').bind(version - KEEP).run();
  return json({version});
}
