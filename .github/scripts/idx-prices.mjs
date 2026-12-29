// Writes IDX prices and USD/IDR history to a JSON file the site can read.
// The site is static and Yahoo blocks browsers (CORS), so this runs on GitHub.
// Only public market prices for the tickers listed in index.html: no portfolio data.
import {readFileSync, writeFileSync} from 'node:fs';

const [html, out] = process.argv.slice(2);
const list = readFileSync(html, 'utf8').match(/const IDX_TICKERS = \{([^}]*)\}/)[1];
const tickers = {'IDR=X': 'IDR%3DX'};
for(const [, sym, yahoo] of list.matchAll(/(\w+):\s*'([^']+)'/g)) tickers[sym] = yahoo;

async function daily(yahoo){
  const now = Math.floor(Date.now() / 1000);
  let error;
  for(const host of ['query1', 'query2', 'query1']){
    try{
      const r = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${yahoo}?interval=1d&period1=${now - 5*366*86400}&period2=${now}`,
        {headers: {'User-Agent': 'Mozilla/5.0'}, signal: AbortSignal.timeout(15000)});
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const res = (await r.json()).chart.result[0];
      const close = res.indicators.quote[0].close || [];
      const bars = (res.timestamp || []).map((t, i) => [t, close[i] && +close[i].toFixed(4)]).filter(b => b[1] > 0);
      if(!(res.meta.regularMarketPrice > 0) || !bars.length) throw new Error('no prices');
      return {price: res.meta.regularMarketPrice, time: res.meta.regularMarketTime, bars};
    }catch(e){ error = e; await new Promise(ok => setTimeout(ok, 2000)); }
  }
  throw error;
}

// Shares outstanding, so the page can show market cap = shares x latest price.
// A missing number is left out; the page then shows a dash.
const YAHOO = 'https://query1.finance.yahoo.com';
const UA = {'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'};
const get = (url, headers = {}) => fetch(url, {headers: {...UA, ...headers}, signal: AbortSignal.timeout(15000)});
async function sharesFromQuotes(list){ // one request for all, needs Yahoo's cookie and crumb
  const cookie = (await get('https://fc.yahoo.com/')).headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const crumb  = await (await get(YAHOO + '/v1/test/getcrumb', {cookie})).text();
  const r = await get(`${YAHOO}/v7/finance/quote?symbols=${list.join(',')}&crumb=${encodeURIComponent(crumb)}`, {cookie});
  if(!r.ok) throw new Error('quote HTTP ' + r.status);
  return Object.fromEntries((await r.json()).quoteResponse.result.map(q =>
    [q.symbol, {shares: q.sharesOutstanding, cap: q.marketCap, price: q.regularMarketPrice, delay: q.exchangeDataDelayedBy}]));
}
async function sharesFromReports(yahoo){ // latest company report
  const now = Math.floor(Date.now() / 1000);
  const r = await get(`${YAHOO}/ws/fundamentals-timeseries/v1/finance/timeseries/${yahoo}?symbol=${yahoo}&type=quarterlyOrdinarySharesNumber,annualOrdinarySharesNumber&period1=${now - 3*366*86400}&period2=${now}`);
  if(!r.ok) throw new Error('reports HTTP ' + r.status);
  return (await r.json()).timeseries.result.flatMap(x => x.quarterlyOrdinarySharesNumber || x.annualOrdinarySharesNumber || [])
    .filter(Boolean).sort((a, b) => a.asOfDate.localeCompare(b.asOfDate)).at(-1)?.reportedValue.raw;
}

const symbols = {}, failed = [];
for(const [sym, yahoo] of Object.entries(tickers)){
  try{
    symbols[sym] = await daily(yahoo);
    const s = symbols[sym];
    console.log(sym, s.price, new Date(s.time * 1000).toISOString(), s.bars.length + ' days');
  }catch(e){ failed.push(sym); console.log(sym, 'FAILED', e.message); }
}
const stocks = Object.entries(tickers).filter(([sym]) => sym !== 'IDR=X' && symbols[sym]);
const quotes = await sharesFromQuotes(stocks.map(([, y]) => y)).catch(e => (console.log('quotes FAILED', e.message), {}));
for(const [sym, yahoo] of stocks){
  const q = quotes[yahoo];
  const reported = await sharesFromReports(yahoo).catch(e => (console.log(sym, e.message), undefined));
  const shares = q?.shares || (q?.cap && q.price ? q.cap / q.price : 0) || reported;
  if(shares > 0) symbols[sym].shares = Math.round(shares);
  console.log(sym, 'shares', shares, '| quote', JSON.stringify(q), '| report', reported);
}
// Keep the last good file rather than publish a mostly empty one
if(failed.length > Object.keys(tickers).length / 2) throw new Error('too many failures: ' + failed.join(', '));
writeFileSync(out, JSON.stringify({updated: Date.now(), symbols}));
