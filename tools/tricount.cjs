// Prints triangles per geometry for every InstancedMesh in the scene, sorted.
// Usage: node tools/tricount.cjs
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4188, CDP = 9451;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citytri-'));
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' });
  let tabs = null;
  for (let i = 0; i < 80; i++) { try { tabs = await getJson('/json/list'); if (tabs && tabs.length) break; } catch (e) {} await sleep(250); }
  const t = (tabs || []).find((x) => x.type === 'page') || tabs[0];
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?debug` });
  for (let i = 0; i < 80; i++) { if (await ev('!!window.__city')) break; await sleep(500); }
  await sleep(3000);
  const out = await ev(`(() => {
    const rows = [];
    let root;
    window.__city.scene.traverse((o) => { if (!o.parent || o.parent === window.__city.scene) root = root || o; });
    const walk = (o, top) => {
      if (o.isMesh || o.isInstancedMesh) {
        const g = o.geometry;
        const tri = (g.index ? g.index.count : g.attributes.position.count) / 3;
        const inst = o.isInstancedMesh ? o.count : 1;
        rows.push({ group: top, tris: Math.round(tri * inst), per: Math.round(tri), inst });
      }
      for (const c of o.children) walk(c, top || o.name || o.type);
    };
    walk(window.__city.scene, '');
    const by = {};
    for (const r of rows) { by[r.group] = by[r.group] || { tris: 0, meshes: 0 }; by[r.group].tris += r.tris; by[r.group].meshes++; }
    const list = Object.entries(by).map(([k, v]) => [k, v.tris, v.meshes]).sort((a, b) => b[1] - a[1]);
    const heavy = rows.sort((a, b) => b.tris - a.tris).slice(0, 24);
    return { groups: list, heavy };
  })()`);
  console.log(JSON.stringify(out, null, 1));
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
