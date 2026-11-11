/* 真机联调：经 MCP 桥调用本机公子视频屋，走 catalog → validate → prepare → status。
   只在独立测试数据目录上操作，不启动导出。 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';

const BRIDGE = fileURLToPath(new URL('../agent-bridge/bridge.mjs', import.meta.url));
const CONNECTION = process.argv[2];
if (!CONNECTION) { console.error('需要连接文件绝对路径'); process.exit(2); }

const child = spawn(process.execPath, [BRIDGE, '--connection', CONNECTION], { stdio: ['pipe', 'pipe', 'inherit'] });
child.stdout.setEncoding('utf8');
let buffer = '';
const waiters = [];
child.stdout.on('data', chunk => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
    if (!line.trim()) continue;
    const parsed = JSON.parse(line);
    const waiter = waiters.shift();
    if (waiter) waiter(parsed);
  }
});
let seq = 0;
function rpc(method, params) {
  const id = ++seq;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' 超时')), 180000);
    waiters.push(value => { clearTimeout(timer); resolve(value); });
  });
}
const result = {};
try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'luma-verify', version: '1' } });
  result.server = init.result?.serverInfo;
  const list = await rpc('tools/list', {});
  result.tools = list.result?.tools?.map(t => t.name);
  const catalog = await rpc('tools/call', { name: 'catalog', arguments: {} });
  const catalogData = JSON.parse(catalog.result.content[0].text);
  result.catalogCount = Array.isArray(catalogData.resources) ? catalogData.resources.length : null;
  result.catalogError = catalog.result.isError || false;

  const dir = path.dirname(CONNECTION);
  const kitFile = path.join(dir, 'kit-for-verify.json');
  const base = JSON.parse(await fs.readFile(CONNECTION, 'utf8'));
  const kitRes = await fetch(base.baseUrl + '/api/agent/kit', { headers: { 'X-Gongzi-Agent-Token': base.token } });
  const kit = await kitRes.json();
  result.kitOk = kitRes.ok && !!kit.example;
  if (kit.example) {
    const validate = await rpc('tools/call', { name: 'validate', arguments: { project: kit.example } });
    const v = JSON.parse(validate.result.content[0].text);
    result.validateOk = v.ok === true; result.frames = v.frames;
    const prepare = await rpc('tools/call', { name: 'prepare', arguments: { project: kit.example } });
    const p = JSON.parse(prepare.result.content[0].text);
    result.prepareOk = p.ok === true;
    const url = p.previews?.[0]?.previewUrl;
    result.previewUrl = url ? url.replace(base.baseUrl, '[本机]') : null;
    if (url) { const r = await fetch(url); result.previewHttp = r.status; }
  }
  await fs.writeFile(kitFile, JSON.stringify({ sample: 'kept on purpose' })).catch(() => {});
} catch (error) {
  result.error = String(error.message || error);
} finally {
  child.stdin.end(); child.kill();
  console.log(JSON.stringify(result, null, 2));
}
