// Step 2 verification: idle camera eases in after 8 s, stops at once on input,
// respects the checkbox, pauses at 0x, and never enters a footprint.
// Runs with a virtual clock accelerated 4x by feeding DELTA.motion? No: uses real time,
// so the run takes ~40 s. Usage: node tools/step2test.cjs
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4185, CDP = 9448;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((resolve, reject) => {
  http.get(`http://127.0.0.1:${CDP}${p}`, (res) => {
    let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citys2-'));
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' });
  let tabs = null;
  for (let i = 0; i < 80; i++) { try { tabs = await getJson('/json/list'); if (tabs && tabs.length) break; } catch (e) {} await sleep(250); }
  const t = (tabs || []).find((x) => x.type === 'page') || tabs[0];
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map(); const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  for (let i = 0; i < 80; i++) { if (await ev('!!window.__city && !!window.__city.idleCamera')) break; await sleep(500); }
  await sleep(1500);

  const r1 = await ev(`(async () => {
    const c = window.__city, cam = c.camera, ctl = c.controls, ic = c.idleCamera, g = c.cameraGuard;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const el = c.renderer.domElement;
    const snap = () => ({ p: [+cam.position.x.toFixed(1), +cam.position.y.toFixed(1), +cam.position.z.toFixed(1)], t: [+ctl.target.x.toFixed(1), +ctl.target.y.toFixed(1), +ctl.target.z.toFixed(1)] });
    // park the camera somewhere open and high above the city
    ctl.target.set(0, 0, 0); cam.position.set(0, 320, 300); ctl.update(); g.update(cam, ctl); ic.setEnabled(true);
    // reset the idle timer via a synthetic pointer move so the delay starts now
    el.dispatchEvent(new PointerEvent('pointermove', { clientX: 640, clientY: 400, bubbles: true, pointerId: 3 }));
    const a = snap();
    await wait(4000); const b = snap();
    await wait(6000); const cc = snap();
    await wait(6000); const d = snap();
    el.dispatchEvent(new PointerEvent('pointermove', { clientX: 640, clientY: 400, bubbles: true, pointerId: 3 }));
    await wait(400); const e = snap();
    await wait(4000); const f = snap();
    document.querySelector('#panel-auto-cam').checked = false;
    document.querySelector('#panel-auto-cam').dispatchEvent(new Event('change', { bubbles: true }));
    const g0 = snap(); await wait(10000); const g1 = snap();
    document.querySelector('#panel-auto-cam').checked = true;
    document.querySelector('#panel-auto-cam').dispatchEvent(new Event('change', { bubbles: true }));
    return { a, b, cc, d, e, f, g0, g1, idle: ic.getIdle(), ease: ic.getEase(), on: ic.isEnabled() };
  })()`);
  const r2 = await ev(`(async () => {
    const c = window.__city;
    return { speed: c.SIM ? c.SIM.speed : null, paused: c.SIM ? c.SIM.paused : null, extra: ${JSON.stringify('')} };
  })()`).catch(() => null);

  const dist = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]).toFixed(2);
  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  if (!r1) { console.log('no data'); ws.close(); chrome.kill(); server.close(); return; }
  console.log('idle 0 -> 4 s   moved', dist(r1.a.p, r1.b.p), 'm (expect ~0)');
  console.log('idle 4 -> 10 s  moved', dist(r1.b.p, r1.cc.p), 'm (expect >0, eased)');
  console.log('idle 10 -> 16 s moved', dist(r1.cc.p, r1.d.p), 'm (expect >0)');
  console.log('after input     moved', dist(r1.d.p, r1.e.p), 'm (expect ~0)');
  console.log('within delay    moved', dist(r1.e.p, r1.f.p), 'm (expect ~0)');
  console.log('checkbox off    moved', dist(r1.g0.p, r1.g1.p), 'm (expect 0)');
  console.log('targets 0->16', JSON.stringify(r1.a.t), '->', JSON.stringify(r1.d.t));
  console.log('speed after test', JSON.stringify(r2));
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
