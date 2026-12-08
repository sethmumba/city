// Step 1 verification: zoom toward towers from 8 sides and check the camera never
// enters a footprint. Drives real wheel events through OrbitControls (zoomToCursor).
// Usage: node tools/step1test.cjs
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4183, CDP = 9446;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citys1-'));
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
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  for (let i = 0; i < 80; i++) { if (await ev('!!window.__city && !!window.__city.cameraGuard')) break; await sleep(500); }
  await sleep(2500);

  const report = await ev(`(async () => {
    const c = window.__city, cam = c.camera, ctl = c.controls, guard = c.cameraGuard;
    const fps = c.buildings.userData.footprints;
    // tallest tower
    let tower = fps[0];
    for (const f of fps) if (f[3] > tower[3]) tower = f;
    const el = c.renderer.domElement;
    const wait = () => new Promise((r) => requestAnimationFrame(r));
    const screen = (x, y, z) => {
      const v = { x, y, z };
      const p = new (c.scene.constructor === Object ? Object : Object)();
      const vec = cam.position.clone().set(x, y, z).project(cam);
      return { px: (vec.x * 0.5 + 0.5) * el.clientWidth, py: (-vec.y * 0.5 + 0.5) * el.clientHeight, behind: vec.z > 1 };
    };
    const results = [];
    const insideAt = (p) => guard.pointInside(p.x, p.y, p.z);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const dist = 150;
      ctl.target.set(tower[0], Math.min(20, tower[3] * 0.5), tower[1]);
      cam.position.set(tower[0] + Math.cos(a) * dist, 45, tower[1] + Math.sin(a) * dist);
      ctl.update(); guard.update(cam, ctl);
      // aim the wheel at the tower top centre on screen
      const s = screen(tower[0], tower[3] * 0.7, tower[1]);
      const px = el.clientWidth / 2, py = el.clientHeight / 2;
      let worst = 0, hitFrames = 0;
      for (let i = 0; i < 60; i++) {
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -220, clientX: px, clientY: py, bubbles: true, cancelable: true }));
        await wait(); await wait();
        if (insideAt(cam.position)) hitFrames++;
        if (Math.hypot(cam.position.x - tower[0], cam.position.z - tower[1]) < 6) break;
      }
      const d = Math.hypot(cam.position.x - tower[0], cam.position.z - tower[1]);
      results.push({ dir: Math.round(a * 180 / Math.PI), endDist: +d.toFixed(1), camY: +cam.position.y.toFixed(1), insideFrames: hitFrames, pos: [+cam.position.x.toFixed(1), +cam.position.y.toFixed(1), +cam.position.z.toFixed(1)], tgt: [+ctl.target.x.toFixed(1), +ctl.target.z.toFixed(1)] });
    }
    return { tower, results, minDistance: ctl.minDistance, zoomToCursor: ctl.zoomToCursor, maxPolar: +ctl.maxPolarAngle.toFixed(3) };
  })()`);

  console.log('CONSOLE ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(JSON.stringify(report, null, 1));
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
