// Step 0 baseline: serves dist/, launches headless Chrome, prints renderer stats
// (FPS, draw calls, triangles, pixel ratio, shadow info) and a per-group table.
// Groups are matched by name; unnamed children are labelled by type + mesh count.
// Read-only: changes no app code. Usage: node tools/baseline.cjs
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4181, CDP = 9444;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citybase-'));
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu-sandbox',
    '--window-size=1280,800', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });

  let tabs = null;
  for (let i = 0; i < 80; i++) {
    try { tabs = await getJson('/json/list'); if (tabs && tabs.length) break; } catch (e) {}
    await sleep(250);
  }
  const target = (tabs || []).find((t) => t.type === 'page') || tabs[0];
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });

  for (let i = 0; i < 80; i++) { if (await evalJs('!!window.__city')) break; await sleep(500); }
  await sleep(4000);

  const out = await evalJs(`(async () => {
    const c = window.__city, r = c.renderer, sc = c.scene, cam = c.camera;
    const shoot = () => { r.info.reset(); r.render(sc, cam); return { calls: r.info.render.calls, tris: r.info.render.triangles }; };
    const frame = () => new Promise((res) => requestAnimationFrame(res));
    let frames = 0; const t0 = performance.now();
    while (performance.now() - t0 < 3000) { await new Promise((res) => requestAnimationFrame(res)); frames++; }
    const fps = frames / ((performance.now() - t0) / 1000);
    await frame();
    r.info.autoReset = false;
    const live = shoot();
    // Shadow pass cost: total with shadows minus total without.
    const shadowOn = shoot();
    r.shadowMap.enabled = false;
    const shadowOff = shoot();
    const rows = [];
    const named = [];
    sc.children.forEach((o, i) => {
      let meshes = 0, inst = 0; o.traverse((n) => { if (n.isMesh) { meshes++; if (n.isInstancedMesh) inst++; } });
      if (!o.name && !(o.isMesh && meshes === 1 && !o.isGroup)) named.push(i);
      rows.push({ i, name: o.name || (o.type + '#' + i), meshes, inst, obj: o });
    });
    const table = [];
    for (const row of rows) {
      row.obj.visible = false; const w = shoot(); row.obj.visible = true;
      table.push({ i: row.i, name: row.name, meshes: row.meshes, inst: row.inst, calls: shadowOff.calls - w.calls, tris: shadowOff.tris - w.tris });
    }
    r.shadowMap.enabled = true;
    r.info.autoReset = true;
    let casters = 0; sc.traverse((n) => { if (n.isMesh && n.castShadow) casters++; });
    const dl = sc.children.find((o) => o.isDirectionalLight && o.castShadow);
    return {
      fps: +fps.toFixed(1), pr: r.getPixelRatio(), w: r.domElement.width, h: r.domElement.height,
      far: cam.far, fog: sc.fog ? (sc.fog.isFogExp2 ? ['exp2', +sc.fog.density.toFixed(6)] : ['linear', sc.fog.near, sc.fog.far]) : null,
      live, shadowOn, shadowOff, rows: table, casters,
      shadow: dl ? { size: dl.shadow.mapSize.x, radius: +dl.shadow.radius.toFixed(2) } : null,
    };
  })()`);

  console.log('CONSOLE ERRORS:', errors.length ? errors.join('\n') : 'none');
  if (!out) { console.log('no data'); ws.close(); chrome.kill(); server.close(); return; }
  console.log('FPS', out.fps, '| pixelRatio', out.pr, '| buffer', out.w + 'x' + out.h, '| camera.far', out.far, '| fog', JSON.stringify(out.fog));
  console.log('shadow map', out.shadow && out.shadow.size, 'radius', out.shadow && out.shadow.radius, '| casting meshes', out.casters);
  console.log('with shadows: calls', out.shadowOn.calls, 'tris', out.shadowOn.tris, '| without shadows: calls', out.shadowOff.calls, 'tris', out.shadowOff.tris);
  console.log('\nidx  name                  meshes  inst  calls  triangles');
  for (const r of out.rows) console.log(String(r.i).padEnd(4), String(r.name).slice(0, 21).padEnd(21), String(r.meshes).padEnd(7), String(r.inst).padEnd(5), String(r.calls).padEnd(6), r.tris);

  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
