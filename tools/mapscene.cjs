// Helper (read-only): prints scene.children with names, types, instance counts and
// first-child material names, so tools/baseline.cjs rows can be labelled.
// Usage: node tools/mapscene.cjs
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', 'dist');
const PORT = 4182, CDP = 9445;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'citymap-'));
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' });
  let tabs = null;
  for (let i = 0; i < 80; i++) { try { tabs = await getJson('/json/list'); if (tabs && tabs.length) break; } catch (e) {} await sleep(250); }
  const t = tabs.find((x) => x.type === 'page') || tabs[0];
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
  const s = await ev(`JSON.stringify(window.__city.scene.children.map((o, i) => {
    const mats = [];
    o.traverse((n) => { if (n.isMesh && n.material && mats.length < 3) { const m = Array.isArray(n.material) ? n.material[0] : n.material; mats.push((m && m.name) || (m && m.type) || '?'); } });
    return { i, name: o.name || '', type: o.type, n: o.children.length, mats, verts: o.isMesh && o.geometry ? o.geometry.attributes.position.count : 0, inst: o.isInstancedMesh ? o.count : 0 };
  }), null, 0)`);
  for (const o of JSON.parse(s)) console.log(o.i, o.name, o.type, 'kids:', o.n, 'mats:', o.mats.join(','), o.inst ? 'inst=' + o.inst : '', o.verts ? 'verts=' + o.verts : '');
  ws.close(); chrome.kill(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
