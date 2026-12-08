// Step 3 audit: verifies customers stay on the pavement, never in a lane or inside
// a building/stall footprint, keep 0.6 m spacing, and that vendors stand behind the
// counter. Reports counts. Usage: node tools/step3audit.cjs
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citys3a-'));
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
  for (let i = 0; i < 80; i++) { if (await ev('!!window.__city && !!window.__city.customers')) break; await sleep(500); }
  await sleep(2000);

  const out = await ev(`(async () => {
    const c = window.__city, S = c.STATE, g = c.customers;
    S.hour = 12; S.day = 3; S.rain = 0; S.weather = 'clear'; S.peopleDensity = 0.9; S.temperature = 18;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(12000);
    const fps = c.buildings.userData.footprints;
    const roads = [];
    for (let k = 0; k <= 8; k++) roads.push(-384 + 96 * k);
    // driving lanes span +/-5 m around a road centreline; 5..8 m is pavement
    const nearRoad = (v) => { for (const r of roads) if (Math.abs(r - v) < 5) return true; return false; };
    const inBuilding = (x, z) => {
      for (const f of fps) if (Math.abs(x - f[0]) <= f[2] + 0.3 && Math.abs(z - f[1]) <= f[2] + 0.3) return true;
      return false;
    };
    const stalls = (c.stalls && c.stalls.userData.stalls) || [];
    // oriented test: stall local half width 1.3 (along face), half depth 0.7 (across)
    const inStall = (x, z) => {
      for (const s of stalls) {
        const dx = x - s[0], dz = z - s[1];
        const along = dx * -s[3] + dz * s[2];   // tangent = (-fz, fx)
        const across = dx * s[2] + dz * s[3];
        if (Math.abs(along) <= 1.3 && Math.abs(across) <= 0.7) return true;
      }
      return false;
    };
    let onRoad = 0, inBld = 0, inSt = 0, inWater = 0, closePairs = 0, active = 0, vendorsBehind = 0, vendorsBad = 0;
    const bads = [];
    const ps = g.userData.people.filter((p) => p.active);
    active = ps.length;
    for (const p of ps) {
      const r = nearRoad(p.x) || nearRoad(p.z);
      const b = inBuilding(p.x, p.z);
      const s = inStall(p.x, p.z);
      const w = p.z > 8 && p.z < 88 && Math.abs(p.x) < 392;
      if (r) onRoad++;
      if (b) inBld++;
      if (s) inSt++;
      if (w) inWater++;
      if (r || b || s) bads.push({ x: +p.x.toFixed(1), z: +p.z.toFixed(1), road: r, bld: b, stall: s, state: p.state, kind: p.site && p.site.kind });
    }
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      if (Math.hypot(ps[i].x - ps[j].x, ps[i].z - ps[j].z) < 0.59) closePairs++;
    }
    for (const v of g.userData.vendors) {
      if (!v.active) continue;
      const s = v.site;
      const dot = (v.x - s.x) * s.nx + (v.z - s.z) * s.nz;
      if (dot < 0) vendorsBehind++; else vendorsBad++;
    }
    const st = g.userData.getStats();
    return { active, onRoad, inBuilding: inBld, inStall: inSt, inRiverBand: inWater, closePairs, vendorsBehind, vendorsBad, stats: st, stallsListed: stalls.length, footprints: fps.length, bads: bads.slice(0, 12) };
  })()`);

  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  console.log(JSON.stringify(out, null, 1));
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
