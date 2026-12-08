// Diagnostic: repeat only one zoom direction and log the camera path plus which
// footprint contains it. Usage: node tools/s1diag.cjs [dirDeg] [iterations]
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4184, CDP = 9447;
const DIR = Number(process.argv[2] || 180);
const ITER = Number(process.argv[3] || 40);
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citys1d-'));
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
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  for (let i = 0; i < 80; i++) { if (await ev('!!window.__city && !!window.__city.cameraGuard')) break; await sleep(500); }
  await sleep(2000);

  const out = await ev(`(async () => {
    const c = window.__city, cam = c.camera, ctl = c.controls, guard = c.cameraGuard;
    const fps = c.buildings.userData.footprints;
    let tower = fps[0];
    for (const f of fps) if (f[3] > tower[3]) tower = f;
    const el = c.renderer.domElement;
    const wait = () => new Promise((r) => requestAnimationFrame(r));
    const a = ${DIR} * Math.PI / 180;
    ctl.target.set(tower[0], Math.min(20, tower[3] * 0.5), tower[1]);
    cam.position.set(tower[0] + Math.cos(a) * 150, 45, tower[1] + Math.sin(a) * 150);
    ctl.update(); guard.update(cam, ctl);
    const p = cam.position.clone().set(tower[0], tower[3] * 0.7, tower[1]).project(cam);
    const px = el.clientWidth / 2, py = el.clientHeight / 2;   // zoom at screen centre
    const who = (x, y, z) => {
      for (let i = 0; i < fps.length; i++) {
        const f = fps[i];
        if (y <= f[3] + 1.5 && Math.abs(x - f[0]) <= f[2] + 1.5 && Math.abs(z - f[1]) <= f[2] + 1.5) {
          return i + ':' + f[0] + ',' + f[1] + ' half ' + f[2] + ' top ' + f[3];
        }
      }
      return '';
    };
    const path = [];
    let inside = 0;
    path.push({ f: -1, pos: [+cam.position.x.toFixed(1), +cam.position.y.toFixed(1), +cam.position.z.toFixed(1)], tgt: [+ctl.target.x.toFixed(1), +ctl.target.y.toFixed(1), +ctl.target.z.toFixed(1)], inCam: who(cam.position.x, cam.position.y, cam.position.z), inTgt: who(ctl.target.x, ctl.target.y, ctl.target.z) });
    for (let i = 0; i < ${ITER}; i++) {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -220, clientX: px, clientY: py, bubbles: true, cancelable: true }));
      await wait(); await wait();
      const inc = who(cam.position.x, cam.position.y, cam.position.z);
      if (inc) inside++;
      path.push({ f: i, pos: [+cam.position.x.toFixed(1), +cam.position.y.toFixed(1), +cam.position.z.toFixed(1)], tgt: [+ctl.target.x.toFixed(1), +ctl.target.y.toFixed(1), +ctl.target.z.toFixed(1)], inCam: inc, inTgt: who(ctl.target.x, ctl.target.y, ctl.target.z) });
    }
    return { tower, px: +px.toFixed(0), py: +py.toFixed(0), inside, path };
  })()`);

  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log('tower', JSON.stringify(out.tower), 'screen', out.px, out.py, 'insideFrames', out.inside);
  for (const s of out.path) console.log(s.f, 'cam', s.pos.join(','), '| tgt', s.tgt.join(','), '| inCam', s.inCam, '| inTgt', s.inTgt);
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
