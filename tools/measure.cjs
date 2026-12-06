// Per-group draw call / triangle measurement via Chrome DevTools Protocol.
// Usage: node tools/measure.cjs [port]
//
// Navigates to http://localhost:PORT/?debug, waits for the city to load,
// then hides each group in turn, renders a frame and reads renderer.info.
//
// Prints a table: total, per-group saving (draw calls / triangles).
//
// The measure function runs INSIDE the page so renderer.info reflects the
// actual GL calls. Results are returned via Runtime.evaluate (returnByValue).

const http = require('http');
const net = require('net');
const crypto = require('crypto');

const PORT = process.argv[2] || 5180;
const CDP_HOST = 'localhost';
const CDP_PORT = 9222;

function httpReq(path, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const u = new URL(path, `http://${CDP_HOST}:${CDP_PORT}`);
    const opts = {
      hostname: u.hostname, port: u.port, path: u.pathname, method,
      headers: {},
    };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.headers['Content-Length'] = Buffer.byteLength(body);
    }
    const r = http.request(opts, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

// ---- Minimal WebSocket client for CDP ---------------------------------------
function connectWS(path) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(CDP_PORT, CDP_HOST);
    let got101 = false;
    let buffered = Buffer.alloc(0);
    const pending = []; // {resolve, reject, id}
    let nextSeq = 0;

    const req =
      'GET ' + path + ' HTTP/1.1\r\n' +
      'Host: ' + CDP_HOST + ':' + CDP_PORT + '\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Key: ' + key + '\r\n' +
      'Sec-WebSocket-Version: 13\r\n' +
      '\r\n';
    sock.write(req);

    sock.on('error', (err) => {
      if (!got101) reject(err);
      else {
        // kill pending
        pending.forEach((p) => p.reject(new Error('socket closed')));
        pending.length = 0;
      }
    });
    sock.on('close', () => {
      pending.forEach((p) => p.reject(new Error('socket closed')));
      pending.length = 0;
    });

    sock.on('data', (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      drain();
    });

    function drain() {
      while (true) {
        if (!got101) {
          const idx = buffered.indexOf('\r\n\r\n');
          if (idx === -1) return;
          const head = buffered.slice(0, idx).toString('latin1');
          buffered = buffered.slice(idx + 4);
          if (!/Sec-WebSocket-Accept:/i.test(head)) {
            sock.destroy();
            return reject(new Error('No WS upgrade: ' + head.slice(0, 200)));
          }
          got101 = true;
          continue;
        }
        if (buffered.length < 2) return;
        const b1 = buffered[0];
        const b2 = buffered[1];
        const fin = !!(b1 & 0x80);
        const opcode = b1 & 0x0f;
        const masked = !!(b2 & 0x80);
        const len = b2 & 0x7f;
        let hdrLen = 2;
        let payloadLen = len;
        let off = 2;
        if (payloadLen === 126) { hdrLen = 4; payloadLen = buffered.readUInt16BE(2); off = 4; }
        else if (payloadLen === 127) { hdrLen = 10; payloadLen = Number(buffered.readBigUInt64BE(2)); off = 10; }
        if (masked) hdrLen += 4;
        if (buffered.length < hdrLen + payloadLen) return;
        const payload = buffered.slice(hdrLen, hdrLen + payloadLen);
        buffered = buffered.slice(hdrLen + payloadLen);
        if (opcode === 0x8) { sock.destroy(); return; } // close frame
        if (opcode === 0x1 || opcode === 0x2) {
          let msg;
          try { msg = JSON.parse(payload.toString('utf8')); } catch { msg = { raw: payload.toString('utf8') }; }
          const p = pending.shift();
          if (p) {
            if (msg.id !== undefined && msg.error) p.reject(new Error(JSON.stringify(msg.error)));
            else p.resolve(msg);
          }
        }
      }
    }

    function send(obj) {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      const len = payload.length;
      const hdr = Buffer.alloc(2 + (len < 126 ? 0 : len < 65536 ? 2 : 8));
      hdr[0] = 0x80 | 0x1;
      if (len < 126) hdr[1] = len;
      else if (len < 65536) { hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
      else { hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
      sock.write(Buffer.concat([hdr, payload]));
      const id = ++nextSeq;
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject, id });
        setTimeout(() => reject(new Error('timeout waiting for id ' + id)), 30000);
      });
    }

    setTimeout(() => resolve({ send, close: () => sock.destroy() }), 0);
  });
}

async function cdp(ws, method, params = {}) {
  const msg = await ws.send({ method, params });
  if (msg.error) throw new Error(JSON.stringify(msg.error));
  return msg.result;
}

async function main() {
  // 1. Get a tab / target.
  const targets = await httpReq('/json/list');
  const list = JSON.parse(targets.body);
  let target = list.find((t) => t.url && t.url.includes('localhost:' + PORT));
  if (!target) {
    console.log('No existing target; navigating a new page...');
    const created = await httpReq('/json/new', 'POST', { url: `http://localhost:${PORT}/?debug` });
    target = JSON.parse(created.body);
  }
  console.log('Target:', target.url);

  // 2. Connect websocket to the page's devtools endpoint.
  const ws = await connectWS(target.webSocketDebuggerUrl);
  console.log('CDP connected.');

  // 3. Enable domains (no events needed; we use returnByValue + awaitPromise).
  await cdp(ws, 'Runtime.enable');
  await cdp(ws, 'Page.enable');

  // 4. Wait for the page to load.
  const waitFor = async (predicateFn, timeoutMs, label) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const r = await cdp(ws, 'Runtime.evaluate', {
        expression: predicateFn(),
        returnByValue: true,
      });
      if (r && r.result && r.result.value) return r.result.value;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('timeout waiting for ' + label);
  };

  await waitFor(
    () => '!!window.__CITY_MEASURE && !!window.__CITY_MEASURE.renderer',
    120000,
    'city load',
  );
  console.log('City loaded.');

  // 5. Run the measurement inside the page.
  const measure = `
(() => {
  const { renderer, scene, camera, groups } = window.__CITY_MEASURE;
  const results = [];
  const read = () => ({
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
  });
  renderer.info.reset();
  renderer.render(scene, camera);
  const base = read();
  results.push({ name: 'TOTAL (all visible)', calls: base.calls, triangles: base.triangles });
  for (const [name, group] of Object.entries(groups)) {
    if (!group) continue;
    group.visible = false;
    renderer.info.reset();
    renderer.render(scene, camera);
    const without = read();
    group.visible = true;
    results.push({
      name,
      calls: base.calls - without.calls,
      triangles: base.triangles - without.triangles,
      callsWithout: without.calls,
      trianglesWithout: without.triangles,
    });
  }
  renderer.info.reset();
  renderer.render(scene, camera);
  return results;
})()
`;

  const r = await cdp(ws, 'Runtime.evaluate', {
    expression: measure,
    returnByValue: true,
    awaitPromise: true,
  });
  const results = r.result && r.result.value;
  if (!results) {
    console.error('No results returned. Response:', JSON.stringify(r).slice(0, 2000));
    ws.close();
    process.exit(1);
  }

  console.log('\n=== Per-group draw calls / triangles (from renderer.info) ===');
  console.log(`${'Group'.padEnd(26)} ${'drawCalls'.padEnd(10)} ${'triangles'.padEnd(12)}  ${'callsWithout'.padEnd(12)} ${'triWithout'.padEnd(12)}`);
  for (const row of results) {
    console.log(
      (row.name || 'TOTAL').padEnd(26) +
      String(row.calls ?? '').padEnd(10) +
      String(row.triangles ?? '').padEnd(12) +
      String(row.callsWithout ?? '').padEnd(12) +
      String(row.trianglesWithout ?? '').padEnd(12),
    );
  }
  ws.close();
}

main().then(() => process.exit(0)).catch((e) => { console.error('ERROR:', e); process.exit(1); });
