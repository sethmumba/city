// Headless verification via Chrome DevTools Protocol (no playwright dependency).
// Serves dist/, launches headless Chrome, collects console errors and live stats.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PORT = 4179, CDP = 9333;

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${CDP}${p}`, (res) => {
      let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citychrome-'));
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu-sandbox',
    '--window-size=1280,800', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });

  let tabs = null;
  for (let i = 0; i < 60; i++) { try { tabs = await getJson('/json/list'); if (tabs && tabs.length) break; } catch (e) {} await sleep(250); }
  if (!tabs || !tabs.length) throw new Error('chrome did not expose CDP');
  const target = tabs.find((t) => t.type === 'page') || tabs[0];
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0;
  const pending = new Map();
  const logs = [], errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      logs.push(`[${m.params.type}] ${txt}`);
      if (m.params.type === 'error') errors.push(txt);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  await sleep(6000);

  const snap = async () => evalJs(`(() => {
    const c = window.__city; if (!c) return { ready: false };
    const info = c.renderer.info.render;
    return {
      ready: true,
      fps: document.querySelector('#debug-stats')?.textContent || '',
      calls: info.calls, tris: info.triangles,
      hour: +c.STATE.hour.toFixed(2), density: c.STATE.trafficDensity,
      cars: c.cars.userData.getStats(),
      parked: c.parkedCars.userData.getStats(),
      people: c.people.userData.getStats(),
    };
  })()`);

  const a = await snap();
  await sleep(20000);
  const b = await snap();
  await sleep(12000);
  const c = await snap();

  console.log('--- CONSOLE ---');
  for (const l of logs) console.log(l);
  console.log('--- ERRORS ---');
  console.log(errors.length ? errors.join('\n') : 'none');
  console.log('--- SNAP 6s ---', JSON.stringify(a, null, 1));
  console.log('--- SNAP 26s ---', JSON.stringify(b, null, 1));
  console.log('--- SNAP 38s ---', JSON.stringify(c, null, 1));

  ws.close();
  chrome.kill();
  server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
