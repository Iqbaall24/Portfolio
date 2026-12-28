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

const symbols = {}, failed = [];
for(const [sym, yahoo] of Object.entries(tickers)){
  try{
    symbols[sym] = await daily(yahoo);
    const s = symbols[sym];
    console.log(sym, s.price, new Date(s.time * 1000).toISOString(), s.bars.length + ' days');
  }catch(e){ failed.push(sym); console.log(sym, 'FAILED', e.message); }
}
// Keep the last good file rather than publish a mostly empty one
if(failed.length > Object.keys(tickers).length / 2) throw new Error('too many failures: ' + failed.join(', '));
writeFileSync(out, JSON.stringify({updated: Date.now(), symbols}));
