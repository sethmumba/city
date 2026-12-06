// Robust CDP reader: captures console, errors, and polls document title / __MEASURE_RESULT.
const { WebSocket } = require('ws');
const http = require('http');

const CDP_HOST = 'localhost';
const CDP_PORT = 9222;

function httpReq(path, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const u = new URL(path, `http://${CDP_HOST}:${CDP_PORT}`);
    const opts = { hostname: u.hostname, port: u.port, path: u.pathname, method, headers: {} };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.headers['Content-Length'] = Buffer.byteLength(body); }
    const r = http.request(opts, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

async function main() {
  const targets = JSON.parse((await httpReq('/json/list')).body);
  const target = targets.find(t => t.url && t.url.includes('localhost:5180'));
  if (!target) throw new Error('no target at localhost:5180');
  console.log('target url:', target.url);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  console.log('connected ws');

  const pending = new Map();
  let nextId = 10;
  const consoleMsgs = [];
  const errors = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString('utf8'));
    if (msg.method === 'Runtime.consoleAPICalled') {
      consoleMsgs.push((msg.params.args || []).map(a => a.value || a.description || JSON.stringify(a)).join(' | '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const ed = msg.params.exceptionDetails;
      let detail = (ed.text || '') + '\n  column:' + ed.columnNumber + ' line:' + ed.lineNumber + ' url:' + (ed.url||'');
      if (ed.exception) {
        try { detail += '\nEXC:' + JSON.stringify(ed.exception).slice(0, 500); } catch {}
      }
      if (ed.stackTrace) {
        detail += '\nSTACK:' + JSON.stringify(ed.stackTrace.callFrames.map(f => f.url + ':' + f.lineNumber + ':' + f.functionName));
      }
      errors.push(detail);
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  function cdp(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  await cdp('Runtime.enable');
  await cdp('Page.enable');

  let value = null;
  for (let i = 0; i < 120; i++) {
    const r = await cdp('Runtime.evaluate', {
      expression: `
(() => {
  try {
    const g = window.__MEASURE_RESULT;
    if (g && typeof g === 'string' && (g.includes('===') || g.includes('MEASURE'))) return g;
  } catch {}
  try {
    const el = document.getElementById('city-measure');
    if (el && el.textContent) return el.textContent;
  } catch {}
  try {
    const ls = localStorage.getItem('city-measure');
    if (ls) return ls;
  } catch {}
  return null;
})()
`,
      returnByValue: true,
    });
    value = r.result && r.result.value;
    if (value) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  console.log('CONSOLE msgs:');
  consoleMsgs.forEach((m, i) => console.log(`  [${i}] ${m.slice(0, 300)}`));
  console.log('ERRORS:');
  errors.forEach((e, i) => console.log(`  [${i}] ${e.slice(0, 500)}`));

  if (value) {
    console.log('\n=== MEASUREMENT OUTPUT ===');
    console.log(value);
  } else {
    console.log('\nmeasurement not found after polling');
    process.exit(1);
  }

  ws.close();
}

main().then(() => process.exit(0)).catch((e) => { console.error('ERROR:', e); process.exit(1); });
