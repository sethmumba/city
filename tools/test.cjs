// Minimal CDP WebSocket client test
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const CDP_HOST = 'localhost';
const CDP_PORT = 9222;

function httpReq(path, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const u = new URL(path, `http://${CDP_HOST}:${CDP_PORT}`);
    const opts = { hostname: u.hostname, port: u.port, path: u.pathname, method, headers: {} };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.headers['Content-Length'] = Buffer.byteLength(body); }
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

function connectWS(path) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(CDP_PORT, CDP_HOST);
    let got101 = false;
    let buffered = Buffer.alloc(0);
    const pending = [];
    const req =
      'GET ' + path + ' HTTP/1.1\r\n' +
      'Host: ' + CDP_HOST + ':' + CDP_PORT + '\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Key: ' + key + '\r\n' +
      'Sec-WebSocket-Version: 13\r\n' +
      '\r\n';
    sock.write(req);
    sock.setNoDelay(true);

    sock.on('error', (err) => {
      console.log('SOCK ERROR:', err.message);
      if (!got101) reject(err);
      else pending.forEach(p => p.reject(new Error('socket error: ' + err.message)));
    });
    sock.on('close', () => {
      console.log('SOCK CLOSED');
      pending.forEach(p => p.reject(new Error('socket closed')));
    });

    sock.on('data', (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      drain();
    });

    function readFrame() {
      if (buffered.length < 2) return null;
      const b1 = buffered[0], b2 = buffered[1];
      const opcode = b1 & 0x0f;
      const masked = !!(b2 & 0x80);
      let len = b2 & 0x7f;
      let hdrLen = 2;
      if (len === 126) { if (buffered.length < 4) return null; len = buffered.readUInt16BE(2); hdrLen = 4; }
      else if (len === 127) { if (buffered.length < 10) return null; len = Number(buffered.readBigUInt64BE(2)); hdrLen = 10; }
      if (masked) hdrLen += 4;
      if (buffered.length < hdrLen + len) return null;
      let payload = buffered.slice(hdrLen, hdrLen + len);
      buffered = buffered.slice(hdrLen + len);
      return { opcode, payload };
    }

    function drain() {
      while (true) {
        if (!got101) {
          const idx = buffered.indexOf('\r\n\r\n');
          if (idx === -1) return;
          const head = buffered.slice(0, idx).toString('latin1');
          buffered = buffered.slice(idx + 4);
          if (!/Sec-WebSocket-Accept:/i.test(head)) {
            sock.destroy(); return reject(new Error('no upgrade: ' + head.slice(0, 200)));
          }
          got101 = true;
          continue;
        }
        const frame = readFrame();
        if (!frame) return;
        if (frame.opcode === 0x8) { sock.destroy(); return; }
        if (frame.opcode === 0x1 || frame.opcode === 0x2) {
          let msg;
          try { msg = JSON.parse(frame.payload.toString('utf8')); } catch { msg = { raw: frame.payload.toString('utf8') }; }
          const p = pending.shift();
          if (p) {
            if (msg.id !== undefined && msg.error) p.reject(new Error(JSON.stringify(msg.error)));
            else p.resolve(msg);
          }
        }
      }
    }

    let nextId = 0;
    function send(obj) {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      const len = payload.length;
      const hdr = Buffer.alloc(2 + (len < 126 ? 0 : len < 65536 ? 2 : 8));
      hdr[0] = 0x80 | 0x1;
      if (len < 126) hdr[1] = len;
      else if (len < 65536) { hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
      else { hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
      sock.write(Buffer.concat([hdr, payload]));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject, id });
        setTimeout(() => reject(new Error('timeout ' + id)), 15000);
      });
    }

    setTimeout(() => resolve({ send, close: () => sock.destroy() }), 0);
  });
}

async function main() {
  const targets = JSON.parse((await httpReq('/json/list')).body);
  const target = targets.find(t => t.url && t.url.includes('localhost:5180'));
  console.log('target url:', target.url);
  console.log('ws url:', target.webSocketDebuggerUrl);
  const ws = await connectWS(target.webSocketDebuggerUrl);
  console.log('connected ws');
  const r1 = await ws.send({ method: 'Runtime.enable' });
  console.log('runtime enabled:', JSON.stringify(r1).slice(0, 100));
  const r2 = await ws.send({ method: 'Page.enable' });
  console.log('page enabled:', JSON.stringify(r2).slice(0, 100));
  for (let i = 0; i < 5; i++) {
    const r = await ws.send({ method: 'Runtime.evaluate', params: { expression: 'window.__CITY_MEASURE ? "ok" : "notyet"', returnByValue: true } });
    console.log('eval', i, '=>', JSON.stringify(r));
    await new Promise(r => setTimeout(r, 500));
  }
  ws.close();
}

main().then(() => process.exit(0)).catch((e) => { console.error('ERROR:', e); process.exit(1); });
