/* 真机出片验证：经 MCP 桥 render 一次，然后用 status 轮询到 done，最后检查产物。
   只在独立测试数据目录上操作。不重复启动任务。 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';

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
    const waiter = waiters.shift();
    if (waiter) waiter(JSON.parse(line));
  }
});
let seq = 0;
function rpc(method, params) {
  const id = ++seq;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' 超时')), 900000);
    waiters.push(v => { clearTimeout(timer); resolve(v); });
  });
}
const out = {};
try {
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'render-verify', version: '1' } });
  const base = JSON.parse(await fs.readFile(CONNECTION, 'utf8'));
  const kitRes = await fetch(base.baseUrl + '/api/agent/kit', { headers: { 'X-Gongzi-Agent-Token': base.token } });
  const kit = await kitRes.json();

  // 先用协作包自带示例原样出片，不改任何时长，避免触发原版的时长一致性规则。
  const project = structuredClone(kit.example);
  project.name = 'luma-render-verify';

  const validate = await rpc('tools/call', { name: 'validate', arguments: { project } });
  const v = JSON.parse(validate.result.content[0].text);
  out.validateOk = v.ok === true; out.frames = v.frames;
  if (!out.validateOk) throw new Error('校验未通过：' + validate.result.content[0].text.slice(0, 400));

  const render = await rpc('tools/call', { name: 'render', arguments: { project } });
  const r = JSON.parse(render.result.content[0].text);
  out.renderOk = r.ok === true; out.jobId = r.id; out.statusUrl = r.statusUrl ? '[本机]' : null;
  if (!out.jobId) throw new Error('没拿到任务号：' + render.result.content[0].text.slice(0, 400));

  const deadline = Date.now() + 12 * 60 * 1000;
  let last = '';
  while (Date.now() < deadline) {
    await new Promise(res => setTimeout(res, 3000));
    const st = await rpc('tools/call', { name: 'status', arguments: { id: out.jobId } });
    const s = JSON.parse(st.result.content[0].text);
    const label = `${s.status} ${s.progress ?? ''} ${s.message ?? ''}`.trim();
    if (label !== last) { console.log('状态：' + label); last = label; }
    if (s.status === 'done') { out.finalStatus = 'done'; out.url = s.url || s.previewUrl || null; out.result = s; break; }
    if (s.status === 'error') { out.finalStatus = 'error'; out.error = s.error || s.message; break; }
  }
  if (out.finalStatus !== 'done') out.finalStatus = out.finalStatus || 'timeout';
} catch (error) {
  out.error = String(error.message || error);
} finally {
  child.stdin.end(); child.kill();
  console.log(JSON.stringify(out, null, 2));
}
