// Step 4 verification: night glow. Sets hour 3 and hour 21, checks that the
// glow group is on, how many fake light instances exist, that no PointLight or
// SpotLight was added, and saves screenshots at night and at noon for a visual
// check. Usage: node tools/step4test.cjs
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4187, CDP = 9450;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citys4-'));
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
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      errors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  for (let i = 0; i < 80; i++) { if (await ev('!!window.__city && !!window.__city.renderer')) break; await sleep(500); }
  await sleep(2500);

  // Put the camera above a main road at night, auto camera off so the view holds.
  const setup = async (hour) => ev(`(async () => {
    const c = window.__city, S = c.STATE, T = c.controls;
    c.autoCamera.enabled = false;
    S.hour = ${hour}; S.day = 3; S.season = 'spring'; S.temperature = 12;
    S.rain = 0; S.weather = 'clear'; S.trafficDensity = 1;
    T.target.set(0, 0, -60); c.camera.position.set(0, 26, -18);
    T.update();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(6000);
    const glow = c.scene.getObjectByName('nightGlow');
    let pl = 0, sl = 0;
    c.scene.traverse((o) => { if (o.isPointLight) pl++; if (o.isSpotLight) sl++; });
    const parts = glow ? glow.children.map((m) => ({ n: m.name || m.type, im: m.isInstancedMesh ? m.count : 1, op: +(+m.material.opacity).toFixed(3), vis: m.visible })) : [];
    return { hour: S.hour, glowVisible: glow ? glow.visible : null, pointLights: pl, spotLights: sl, drawCalls: c.renderer.info.render.calls, tris: c.renderer.info.render.triangles, parts };
  })()`);

  const night = await setup(3);
  await shot(path.resolve(__dirname, 'step4-night3.png'));
  const dusk = await setup(21);
  await shot(path.resolve(__dirname, 'step4-night21.png'));
  const noon = await setup(12);
  await shot(path.resolve(__dirname, 'step4-noon.png'));

  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log('hour 3 :', JSON.stringify(night));
  console.log('hour 21:', JSON.stringify(dusk));
  console.log('hour 12:', JSON.stringify(noon));
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
