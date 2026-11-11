#!/usr/bin/env node
/* 一条命令启动叠光需要的本机服务。
   用法：
     node start.mjs --template <模板包目录> [--chrome <浏览器路径>] [--site 18765] [--render 18770]
   会启动：静态网站 + 开源出片服务，并做一次依赖自检。Ctrl+C 一起关。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };

const SITE_PORT = Number(opt('site') || 18765);
const RENDER_PORT = Number(opt('render') || 18770);
const TEMPLATE = opt('template');
const CHROME = opt('chrome') || process.env.CHROME || '';

// 找模板包：给了就用给的，没给就在常见位置找 adapter.py。
function findTemplate() {
  if (TEMPLATE) return path.resolve(TEMPLATE);
  const guesses = [
    path.join(HERE, 'vendor', 'motion-385712', 'template'),
    path.join(HERE, '..', 'motion-extracted'),
    path.join(os.homedir(), 'motion-extracted'),
  ];
  for (const g of guesses) if (fs.existsSync(path.join(g, 'adapter.py'))) return g;
  return null;
}
// 找浏览器：参数优先，其次环境变量，最后常见安装位置。
function findChrome() {
  if (CHROME && fs.existsSync(CHROME)) return CHROME;
  const guesses = [
    'C:\\Program Files\\Citro Labs\\ego lite\\Application\\ego.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const g of guesses) if (fs.existsSync(g)) return g;
  return '';
}

const template = findTemplate();
if (!template) {
  console.error('找不到模板包（需要含 adapter.py 的 .motion 解包目录）。');
  console.error('用法：node start.mjs --template <模板包目录>');
  process.exit(1);
}
const chrome = findChrome();

const children = [];
function start(name, file, argv) {
  const p = spawn(process.execPath, [file, ...argv], { cwd: HERE, stdio: ['ignore', 'inherit', 'inherit'] });
  p.on('exit', code => {
    if (!shuttingDown) {
      console.error('[' + name + '] 退出了，退出码 ' + code);
      shutdown(code || 1);
    }
  });
  children.push({ name, p });
  return p;
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const { p } of children) { try { p.kill(); } catch { /* 已退出 */ } }
  setTimeout(() => process.exit(code), 200);
}
process.on('SIGINT', () => { console.log('\n正在关闭…'); shutdown(0); });
process.on('SIGTERM', () => shutdown(0));

console.log('叠光本机服务启动中');
console.log('  模板包：' + template);
console.log('  浏览器：' + (chrome || '未自动找到，出片可能失败，可用 --chrome 指定'));
console.log('  网站：  http://127.0.0.1:' + SITE_PORT + '/');
console.log('  出片：  http://127.0.0.1:' + RENDER_PORT + '/');
console.log('按 Ctrl+C 一起关闭\n');

start('网站', path.join(HERE, 'serve.mjs'), [String(SITE_PORT)]);
const renderArgs = ['--template', template, '--port', String(RENDER_PORT), '--origin', 'http://127.0.0.1:' + SITE_PORT + ',http://localhost:' + SITE_PORT];
if (chrome) renderArgs.push('--chrome', chrome);
// 默认允许双击 index.html 直接打开（file:// 的 Origin 是 null）。
// 想关掉就加 --no-file，代价是那种打开方式下不能出片。
if (args.includes('--no-file') || args.includes('--allow-file') && args[args.indexOf('--allow-file') + 1] === '0') {
  renderArgs.push('--allow-file', '0');
  console.log('  注意：已关闭 file:// 直开调用（--no-file）');
}
start('出片', path.join(HERE, 'assets', 'native-render.mjs'), renderArgs);

// 等出片服务起来后做一次自检，把结果直接告诉使用者。
setTimeout(async () => {
  try {
    const r = await fetch('http://127.0.0.1:' + RENDER_PORT + '/api/health');
    const h = await r.json();
    const c = h.checks || {};
    console.log('\n自检：模板包 ' + (c.template ? '正常' : '异常') +
      '｜python 音频库 ' + (c.pythonAudio ? '正常' : '缺失，出片会没有声音') +
      '｜浏览器 ' + (c.chrome === null ? '未指定' : (c.chrome ? '正常' : '路径不对')));
    if (!c.pythonAudio) console.log('  补一句：pip install numpy pyloudnorm');
    if (h.ok) console.log('可以开始用了。');
  } catch {
    console.log('\n出片服务还没就绪，稍等几秒再试。');
  }
}, 2500);
