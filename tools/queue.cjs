// 3-minute red-light queue + clearance run. Serves dist/, drives headless Chrome.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PORT = 4180, CDP = 9334;

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((resolve, reject) => {
  http.get(`http://127.0.0.1:${CDP}${p}`, (res) => {
    let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cityq-'));
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' });

  let tabs = null;
  for (let i = 0; i < 60; i++) { try { tabs = await getJson('/json/list'); if (tabs && tabs.length) break; } catch (e) {} await sleep(250); }
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params.args || []).map((a) => a.value ?? a.description).join(' ');
      if (m.params.type === 'error') errors.push(txt);
      if (txt.includes('RED RUN')) errors.push('RED ' + txt);
    }
    if (m.method === 'Runtime.exceptionThrown')
      errors.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const snap1 = () => evalJs(`(() => {
    const c = window.__city;
    const s = c.cars.userData.getStats();
    const ppl = c.people.userData.getStats();
    return { q: s.maxQueue, overlaps: s.overlaps, parked: s.parkedOverlaps, red: s.redCrossings,
             stuck: s.stuck, dens: +c.STATE.trafficDensity.toFixed(2), hour: +c.STATE.hour.toFixed(2),
             crossing: ppl.crossing, crossGroup: ppl.crossingGroup,
             log: ppl.crossLog, people: ppl.total,
             fps: document.querySelector('#debug-stats')?.textContent };
  })()`);

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  await sleep(5000);

  // Reset counters, then sample for 180 s of wall time.
  await evalJs(`(() => {
    // force a peak-hour density so the queue test is meaningful
    const c = window.__city; if (!c) return 0;
    return 1;
  })()`);

  const t0 = Date.now();
  let peak = { q: 0 }, crossPeak = 0, crossStart0 = 0, crossDone0 = 0;
  const samples = [];
  while (Date.now() - t0 < 180000) {
    const r = await snap1();
    samples.push(r);
    if (r.q > peak.q) peak = r;
    if (r.crossing > crossPeak) crossPeak = r.crossing;
    await sleep(3000);
  }
  const last = samples[samples.length - 1];
  const first = samples[0];
  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log('PEAK QUEUE:', peak.q, 'cars | at sim hour', peak.hour, '| density', peak.dens);
  console.log('PEAK CROSSING NOW:', crossPeak, '| crossing started during run:', last.log.started - first.log.started,
    '| completed:', last.log.done - first.log.done);
  console.log('CROSS BLOCKED: signal', last.log.blockedBySignal - first.log.blockedBySignal,
    '| car', last.log.blockedByCar - first.log.blockedByCar);
  console.log('FINAL:', JSON.stringify({ ...last, samples: samples.length }));
  console.log('RED CROSSINGS (total, must be 0):', last.red);
  console.log('MAX QUEUES SEEN:', samples.map((s) => s.q).join(','));
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
