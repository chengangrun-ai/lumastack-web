/* 本机 Agent 桥的离线测试：用临时 mock loopback 服务，不接触真实软件。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

// 用 fileURLToPath 解码，否则 Windows 上路径里的空格会保留成 %20 而打不开。
const BRIDGE = fileURLToPath(new URL('./bridge.mjs', import.meta.url));

function mockServer(handler) {
  return new Promise(resolve => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

class Bridge {
  constructor(connectionFile) {
    // 传字符串时按连接文件走桌面那条；传数组时按参数原样启动，用于测 --native。
    const argv = Array.isArray(connectionFile) ? connectionFile : ['--connection', connectionFile];
    this.child = spawn(process.execPath, [BRIDGE, ...argv], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.lines = [];
    this.waiters = [];
    this.child.stdout.setEncoding('utf8');
    let buf = '';
    this.child.stdout.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const parsed = JSON.parse(line);
        const waiter = this.waiters.shift();
        if (waiter) waiter(parsed); else this.lines.push(parsed);
      }
    });
  }
  send(msg) { this.child.stdin.write(JSON.stringify(msg) + '\n'); }
  next(timeoutMs = 15000) {
    if (this.lines.length) return Promise.resolve(this.lines.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待桥响应超时')), timeoutMs);
      this.waiters.push(value => { clearTimeout(timer); resolve(value); });
    });
  }
  async call(msg) { this.send(msg); return this.next(); }
  async close() { this.child.stdin.end(); this.child.kill(); }
}

async function makeConnection(port, token = 'a'.repeat(64)) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-bridge-'));
  const file = path.join(dir, 'agent-connection.json');
  await fs.writeFile(file, JSON.stringify({ format: 'gongzi-agent-connection', version: 1, baseUrl: `http://127.0.0.1:${port}`, token, pid: 1 }));
  return file;
}
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };

test('tools/list 返回六个工具，且 initialize 必须先行', async t => {
  const server = await mockServer((req, res) => reply(res, 200, { ok: true }));
  t.after(() => server.close());
  const file = await makeConnection(server.address().port);
  const bridge = new Bridge(file);
  t.after(() => bridge.close());

  const before = await bridge.call({ jsonrpc: '2.0', id: 0, method: 'tools/list' });
  assert.match(before.error.message, /not initialized|未初始化/i, '未初始化时应拒绝');

  const init = await bridge.call(INIT);
  assert.equal(init.result.serverInfo.name, 'gongzi-agent-bridge');

  const list = await bridge.call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = list.result.tools.map(x => x.name);
  // 两条后端：native- 前缀走开源出片服务（不需要桌面软件），其余走桌面软件。
  assert.deepEqual(names, [
    'native-health', 'native-scenes', 'native-check', 'native-render', 'native-status',
    'catalog', 'resolve', 'validate', 'prepare', 'render', 'status',
  ]);
});

test('携带令牌访问目录，缺失令牌被真实拒绝', async t => {
  const seen = [];
  const server = await mockServer((req, res) => {
    seen.push({ url: req.url, token: req.headers['x-gongzi-agent-token'] });
    if (req.headers['x-gongzi-agent-token'] !== 'b'.repeat(64)) return reply(res, 403, { ok: false, error: '请读取本机连接文件中的 Agent 令牌' });
    return reply(res, 200, { ok: true, resources: [{ id: 'B1' }] });
  });
  t.after(() => server.close());
  const goodFile = await makeConnection(server.address().port, 'b'.repeat(64));
  const bridge = new Bridge(goodFile);
  t.after(() => bridge.close());
  await bridge.call(INIT);

  const ok = await bridge.call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'catalog', arguments: {} } });
  assert.equal(ok.result.isError, undefined);
  assert.match(ok.result.content[0].text, /resources/);
  assert.equal(seen.at(-1).url, '/api/agent/catalog');

  const badFile = await makeConnection(server.address().port, 'c'.repeat(64));
  const bad = new Bridge(badFile);
  t.after(() => bad.close());
  await bad.call(INIT);
  const denied = await bad.call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'catalog', arguments: {} } });
  assert.equal(denied.result.isError, true);
  assert.match(denied.result.content[0].text, /403|令牌/);
});

test('validate 转发完整工程且不改内容', async t => {
  let received = null;
  const server = await mockServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    received = JSON.parse(raw);
    reply(res, 200, { ok: true, frames: 480 });
  });
  t.after(() => server.close());
  const file = await makeConnection(server.address().port);
  const bridge = new Bridge(file);
  t.after(() => bridge.close());
  await bridge.call(INIT);

  const project = { format: 'gongzi-merged', version: 1, name: '测试', settings: { width: 1920, height: 1080, fps: 60 }, scenes: [], overlays: [], assets: [] };
  const result = await bridge.call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'validate', arguments: { project } } });
  assert.equal(result.result.isError, undefined);
  assert.deepEqual(received, { project });
  assert.match(result.result.content[0].text, /480/);
  assert.equal(JSON.stringify(result).includes('a'.repeat(64)), false, '响应中不能出现令牌');
});

test('错误分支：未知工具、未知字段、非法任务编号、未知方法', async t => {
  const server = await mockServer((req, res) => reply(res, 200, { ok: true }));
  t.after(() => server.close());
  const file = await makeConnection(server.address().port);
  const bridge = new Bridge(file);
  t.after(() => bridge.close());
  await bridge.call(INIT);

  const unknownTool = await bridge.call({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'rm-rf', arguments: {} } });
  assert.equal(unknownTool.result.isError, true);
  assert.match(unknownTool.result.content[0].text, /未知工具/);

  const extraField = await bridge.call({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'catalog', arguments: { evil: 1 } } });
  assert.equal(extraField.result.isError, true);
  assert.match(extraField.result.content[0].text, /未知字段/);

  const badId = await bridge.call({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'status', arguments: { id: '../../etc/passwd' } } });
  assert.equal(badId.result.isError, true);
  assert.match(badId.result.content[0].text, /编号无效/);

  const unknownMethod = await bridge.call({ jsonrpc: '2.0', id: 13, method: 'resources/list' });
  assert.equal(unknownMethod.error.code, -32601);
});

test('连接文件指向外部地址时拒绝启动', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-bridge-bad-'));
  const file = path.join(dir, 'agent-connection.json');
  await fs.writeFile(file, JSON.stringify({ format: 'gongzi-agent-connection', version: 1, baseUrl: 'http://example.com:80', token: 'a'.repeat(64) }));
  const child = spawn(process.execPath, [BRIDGE, '--connection', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1, '非本机地址必须退出');
});

/* ── 开源出片服务这一条：不配桌面连接文件也要能用 ── */

async function mockNative(handler) {
  const server = await mockServer(handler);
  const port = server.address().port;
  return { server, url: `http://127.0.0.1:${port}` };
}

test('只给 --native 也能启动，且不需要连接文件', async t => {
  const { server, url } = await mockNative((req, res) => {
    if (req.url === '/api/health') return reply(res, 200, { ok: true, checks: { template: true, pythonAudio: true, chrome: true } });
    reply(res, 404, { ok: false });
  });
  const bridge = new Bridge(['--native', url]);
  t.after(async () => { await bridge.close(); server.close(); });
  const init = await bridge.call(INIT);
  assert.equal(init.result.serverInfo.name, 'gongzi-agent-bridge');
  const health = await bridge.call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'native-health', arguments: {} } });
  const data = JSON.parse(health.result.content[0].text);
  assert.equal(data.ok, true);
  assert.equal(health.result.isError, undefined, '成功调用不应标记为错误');
});

test('native-render 会把 useDemoMedia 原样传给服务', async t => {
  let seen = null;
  const { server, url } = await mockNative(async (req, res) => {
    if (req.url === '/api/render' && req.method === 'POST') {
      let body = '';
      for await (const ch of req) body += ch;
      seen = JSON.parse(body);
      return reply(res, 200, { ok: true, id: 'job-1234' });
    }
    reply(res, 404, { ok: false });
  });
  const bridge = new Bridge(['--native', url]);
  t.after(async () => { await bridge.close(); server.close(); });
  await bridge.call(INIT);
  const r = await bridge.call({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'native-render', arguments: { project: { name: 'p', scenes: [] }, useDemoMedia: true } },
  });
  assert.equal(seen.useDemoMedia, true);
  assert.equal(seen.project.name, 'p');
  assert.equal(JSON.parse(r.result.content[0].text).id, 'job-1234');
});

test('没配连接文件时，桌面工具明确报错并指向 native 系列', async t => {
  const { server, url } = await mockNative((req, res) => reply(res, 200, { ok: true }));
  const bridge = new Bridge(['--native', url]);
  t.after(async () => { await bridge.close(); server.close(); });
  await bridge.call(INIT);
  const r = await bridge.call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'catalog', arguments: {} } });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /native-/);
});

test('出片服务没在跑时，native-scenes 回退读本地契约而不是报错', async t => {
  // 故意指到一个没人监听的端口，模拟服务没启动。
  const bridge = new Bridge(['--native', 'http://127.0.0.1:9']);
  t.after(async () => { await bridge.close(); });
  await bridge.call(INIT);
  const r = await bridge.call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'native-scenes', arguments: {} } });
  const data = JSON.parse(r.result.content[0].text);
  assert.ok(Array.isArray(data), '应是场景数组');
  assert.ok(data.length >= 27, '至少有 27 组场景');
  assert.ok(data.some(s => s.id === 'A' && s.needsMedia === true), 'A 场景应标为需要素材');
});

test('服务不可达时 native-check 给出可读提示而不是崩掉', async t => {
  const bridge = new Bridge(['--native', 'http://127.0.0.1:9']);
  t.after(async () => { await bridge.close(); });
  await bridge.call(INIT);
  const r = await bridge.call({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'native-check', arguments: { project: { name: 'p', scenes: [] } } },
  });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /出片服务/);
});

test('--native 指向外部地址时拒绝启动', async () => {
  const child = spawn(process.execPath, [BRIDGE, '--native', 'http://example.com:18770'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1, '非本机地址必须退出');
});

test('textPolicy=clip 写进 project，strict 默认值不添加', async t => {
  const seen = [];
  const { server, url } = await mockNative(async (req, res) => {
    if (req.url === '/api/check' && req.method === 'POST') {
      let body = '';
      for await (const ch of req) body += ch;
      seen.push(JSON.parse(body));
      return reply(res, 200, { ok: true });
    }
    reply(res, 404, { ok: false });
  });
  const bridge = new Bridge(['--native', url]);
  t.after(async () => { await bridge.close(); server.close(); });
  await bridge.call(INIT);
  const project = { name: 'p', scenes: [{ sceneId: 'B1', params: {} }] };
  await bridge.call({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'native-check', arguments: { project } },
  });
  assert.equal(seen[0].project.textPolicy, undefined, '默认不改文字策略');
  await bridge.call({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'native-check', arguments: { project, textPolicy: 'clip' } },
  });
  assert.equal(seen[1].project.textPolicy, 'clip');
  assert.equal(seen[1].project.name, 'p', '不应改动工程其他字段');
});

test('非法 textPolicy 被拒绝', async t => {
  const { server, url } = await mockNative((req, res) => reply(res, 200, { ok: true }));
  const bridge = new Bridge(['--native', url]);
  t.after(async () => { await bridge.close(); server.close(); });
  await bridge.call(INIT);
  const r = await bridge.call({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'native-check', arguments: { project: { name: 'p', scenes: [] }, textPolicy: 'magic' } },
  });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /textPolicy/);
});

test('既没给 --native 也没给 --connection 时拒绝启动并说明原因', async () => {
  const env = { ...process.env };
  delete env.LUMA_NATIVE_URL;
  delete env.GONGZI_AGENT_CONNECTION;
  const child = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'pipe', 'pipe'], env });
  let err = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', c => { err += c; });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1);
  assert.match(err, /至少提供/);
});
