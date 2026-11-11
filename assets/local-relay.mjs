#!/usr/bin/env node
/* 叠光网页 → 本机公子视频屋 的中继。
   浏览器页面与原版软件不同源，原版不发跨域头，所以浏览器不能直接调用。
   这个中继只做三件事：限定来源、只转发到本机、绝不记录令牌。 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
function option(name) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; }
const ALLOWED_ORIGINS = new Set(
  (option('origin') || 'http://127.0.0.1:18765,http://localhost:18765').split(',').map(s => s.trim()).filter(Boolean)
);
const PORT = Number(option('port') || 18766);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) { console.error('端口不合法'); process.exit(1); }

let connection = null;
function loadConnection(raw) {
  if (!raw) throw new Error('请用 --connection 指定连接文件绝对路径');
  return raw;
}
const connectionFile = loadConnection(option('connection') || process.env.GONGZI_AGENT_CONNECTION);

async function readConnection() {
  let text;
  try {
    const stat = await fs.stat(connectionFile);
    if (!stat.isFile() || stat.size > 65536) throw new Error('size');
    text = (await fs.readFile(connectionFile, 'utf8')).replace(/^\uFEFF/, '');
  } catch { throw new Error('连接文件读不到或不是普通文件'); }
  let c;
  try { c = JSON.parse(text); } catch { throw new Error('连接文件不是有效 JSON'); }
  if (!c || c.format !== 'gongzi-agent-connection' || c.version !== 1) throw new Error('连接文件格式不正确');
  if (typeof c.token !== 'string' || !/^[a-f0-9]{64}$/.test(c.token)) throw new Error('令牌格式不正确');
  const m = /^http:\/\/(127\.0\.0\.1|localhost):([0-9]{1,5})$/.exec(String(c.baseUrl || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) throw new Error('连接地址不是本机地址');
  return { token: c.token, host: m[1], port: Number(m[2]) };
}

// 只允许这三类路径，杜绝借中继访问其它接口。
const ROUTES = [
  { method: 'GET', test: p => p === '/api/agent/manifest' },
  { method: 'GET', test: p => p === '/api/agent/catalog' },
  { method: 'POST', test: p => p === '/api/agent/validate' },
  { method: 'POST', test: p => p === '/api/agent/prepare' },
  { method: 'POST', test: p => p === '/api/agent/render' },
  { method: 'GET', test: p => /^\/api\/merged-export\/[a-f0-9-]{36}$/.test(p) },
];

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  return origin;
}
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}
function forward(cfg, method, route, body) {
  return new Promise((resolve, reject) => {
    const headers = { Host: `${cfg.host}:${cfg.port}`, 'X-Gongzi-Agent-Token': cfg.token };
    if (body) { headers['Content-Type'] = 'application/json; charset=utf-8'; headers['Content-Length'] = body.length; }
    const req = http.request({ hostname: '127.0.0.1', port: cfg.port, path: route, method, headers, timeout: 120000 }, res => {
      const chunks = []; let size = 0;
      res.on('data', ch => { size += ch.length; if (size > 16 * 1024 * 1024) { req.destroy(new Error('响应过大')); return; } chunks.push(ch); });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').split(cfg.token).join('[已隐藏]');
        let data; try { data = JSON.parse(text); } catch { return reject(new Error('原版返回非 JSON')); }
        resolve({ status: res.statusCode, data });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('原版接口超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const server = http.createServer(async (req, res) => {
  const origin = cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  // 有 Origin 时必须是我们允许的页面；无 Origin 的命令行调用放行。
  if (origin && !ALLOWED_ORIGINS.has(origin)) return send(res, 403, { ok: false, error: '来源不被允许' });
  const host = String(req.headers.host || '');
  if (!new RegExp('^(127\\.0\\.0\\.1|localhost):' + PORT + '$').test(host)) return send(res, 403, { ok: false, error: '只接受本机访问' });

  const pathname = (req.url || '/').split('?')[0];
  const allowed = ROUTES.some(r => r.method === req.method && r.test(pathname));
  if (!allowed) return send(res, 404, { ok: false, error: '这个中继不支持该接口' });

  let body = null;
  if (req.method === 'POST') {
    const chunks = []; let size = 0;
    for await (const ch of req) { size += ch.length; if (size > 16 * 1024 * 1024) return send(res, 413, { ok: false, error: '请求超过 16 MB' }); chunks.push(ch); }
    if (!size) return send(res, 400, { ok: false, error: '缺少请求内容' });
    body = Buffer.concat(chunks);
  }
  try {
    const cfg = await readConnection();
    const result = await forward(cfg, req.method, pathname, body);
    send(res, result.status, result.data);
  } catch (e) {
    send(res, 502, { ok: false, error: '中继失败：' + e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`叠光本机中继已启动 http://127.0.0.1:${PORT}`);
  console.log(`允许来源：${[...ALLOWED_ORIGINS].join(', ')}`);
  console.log(`转发目标：连接文件 ${connectionFile}`);
});
