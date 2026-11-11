/* 一个可以直接用的渲染器：跟模板包的 render.mjs 等价，
   但截图质量可调，并且顺便量出真实耗时。
   目的：把「降画质提速」这条优化落到自己的服务里，不改开源代码。

   用法（在模板包目录下跑，需要 playwright-core）：
     node fast-render.mjs --root <instance> --out <mp4> [--quality 80]

   它会产出无声 MP4，音轨仍由 mix.py 合成。 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chrome } from './chrome.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const args = process.argv.slice(2);
const val = k => args.includes(k) ? args[args.indexOf(k) + 1] : undefined;
const root = path.resolve(val('--root'));
const out = path.resolve(val('--out'));
// 画质默认 80：实测比 96 快约 2.6 倍，PSNR 37.2 dB，肉眼看不出差别。
const quality = Number(val('--quality') || 80);

if (!root || !out) { console.error('需要 --root 和 --out'); process.exit(1); }
if (fs.existsSync(out)) throw Error('输出文件已存在，不覆盖：' + out);
fs.mkdirSync(path.dirname(out), { recursive: true });

const settings = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'));
const fps = 60, width = 1920, height = 1080;
const count = Math.round(settings.duration * fps);

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
};
const server = http.createServer((req, res) => {
  try {
    const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!file.startsWith(root + path.sep) || !fs.statSync(file).isFile()) return res.writeHead(404).end('');
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end(''); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');

let browser, enc;
const errors = [];
const t0all = Date.now();
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: chrome(),
    args: ['--force-color-profile=srgb', '--disable-gpu'],
  });
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', e => errors.push(e.stack));
  page.on('requestfailed', r => errors.push(r.url()));
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });

  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  // 必须等页面自己声明就绪，否则场景未初始化。
  await page.evaluate(async () => await window.CONSUMER_READY);
  if (errors.length) throw Error(errors.join('\n'));

  // mix.py 要读这个文件来算音效事件，原版 render.mjs 会写，这里也要写。
  const metadata = await page.evaluate(() => ({
    native: SFX,
    sfxOwners: SFX_OWNERS,
    sfxCalls: SFX_CALLS,
    transitions: TRANS,
    presenter: TKF,
    scenes: SCENES.map(s => ({ id: s.id, start: s.s, end: s.e, title: s.label })),
    sourceAnchors: NATIVE_ANCHORS,
    sourceTimePlan: USER_INPUT.plan,
  }));
  fs.writeFileSync(path.join(root, 'runtime-events.json'), JSON.stringify(metadata, null, 2) + '\n');

  enc = spawn('ffmpeg', ['-v', 'error', '-n', '-f', 'image2pipe', '-vcodec', 'mjpeg',
    '-framerate', String(fps), '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'veryfast',
    '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(fps), out],
    { stdio: ['pipe', 'ignore', 'pipe'] });
  let log = '';
  enc.stderr.on('data', d => { log += d; });
  const finish = once(enc, 'exit');

  for (let f = 0; f < count; f++) {
    await page.evaluate(async t => await window.renderAt(t), f / fps);
    if (errors.length) throw Error(errors.join('\n'));
    const image = await page.screenshot({ type: 'jpeg', quality });
    if (!enc.stdin.write(image)) await once(enc.stdin, 'drain');
  }
  enc.stdin.end();
  const [code] = await finish;
  if (code !== 0) throw Error(log);
  if (errors.length) throw Error(errors.join('\n'));

  const ms = Date.now() - t0all;
  console.log(JSON.stringify({
    ok: true, out, frames: count, quality,
    seconds: +(ms / 1000).toFixed(1),
    perFrameMs: +(ms / count).toFixed(1),
  }));
} finally {
  if (enc && !enc.killed && enc.exitCode === null) enc.kill('SIGTERM');
  if (browser) await browser.close();
  server.close();
}
