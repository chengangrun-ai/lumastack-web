#!/usr/bin/env node
/* 把动效卡叠到场景成片上 —— 让「完整成片」里也有字幕卡。
   独立模块，不塞进 native-render.mjs，方便单独测。

   做法：
     1. 起一个本地静态服务，指向网页目录
     2. 用浏览器打开 assets/overlay-frame.html（背景透明）
     3. 把工程里的动效卡交给它，逐帧画、逐帧截透明 PNG
     4. 用 ffmpeg 把 PNG 序列叠到场景成片上，保留音轨

   实测速度：1920×1080 透明 PNG 约 107 毫秒/帧。
   18 秒的片子 1080 帧约 115 秒。完全没卡的帧会复用同一张透明图，能省一截。

   依赖：模板包里的 playwright-core、系统 ffmpeg。 */
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

/* 起一个只服务网页目录的小服务器。只用回环地址。 */
async function serveRoot(root) {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    let file = path.join(root, u);
    // 不让人跳出目录
    if (!file.startsWith(path.resolve(root))) { res.writeHead(403); return res.end(); }
    let data;
    try { data = readFileSync(file); }
    catch { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
}

function run(cmd, argv, cwd) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, argv, { cwd, shell: false });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => rej(new Error(cmd + ' 起不来：' + e.message)));
    p.on('exit', code => code === 0 ? res({ err }) : rej(new Error(cmd + ' 失败：' + (err.slice(-300) || '退出码 ' + code))));
  });
}

/* 主函数。
   opts: { project, videoPath, outPath, webRoot, templateDir, chromePath, fps, onProgress } */
export async function mixOverlays(opts) {
  const { project, videoPath, outPath, webRoot, templateDir } = opts;
  const fps = Number(opts.fps) || 60;
  const onProgress = opts.onProgress || (() => {});
  const cards = (project && project.overlays) || [];

  // 没有卡就没什么好叠的，原样返回。
  if (!cards.length) return { mixed: false, path: videoPath, reason: '工程里没有动效卡' };

  const require2 = createRequire(path.join(templateDir, 'package.json'));
  let chromium;
  try { ({ chromium } = require2('playwright-core')); }
  catch (e) { throw new Error('拿不到 playwright-core，它应该在模板包里：' + e.message); }

  const framesDir = path.join(path.dirname(outPath), 'ov-frames');
  await fs.rm(framesDir, { recursive: true, force: true });
  await fs.mkdir(framesDir, { recursive: true });

  /* 卡全在片子时长之外时，没有一帧需要叠。
     长片子逐帧空跑也要时间（3600 帧约 11 秒），提前判断能省掉。 */
  const dur = Number(opts.duration) || 0;
  const anyActive = cards.some(c => Number(c.end) > 0 && Number(c.start) < dur);
  if (dur > 0 && !anyActive) {
    await fs.rm(framesDir, { recursive: true, force: true });
    return { mixed: false, path: videoPath, reason: '动效卡都在片子时长之外（卡 ' + Math.min(...cards.map(c => Number(c.start))) + ' 秒起，片子只有 ' + dur + ' 秒）' };
  }

  const { server, port } = await serveRoot(webRoot);
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: opts.chromePath || undefined,
      // 这两个是透明能生效的关键：浏览器默认底色设成全透明。
      args: ['--force-color-profile=srgb', '--default-background-color=00000000'],
    });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e.message).slice(0, 100)));

    await page.goto(`http://127.0.0.1:${port}/assets/overlay-frame.html`);
    await page.evaluate(async () => await window.CONSUMER_READY);

    // 先把全局样式传过去（文字色、动画速度），保证叠出来的画面和网页预览一致
    await page.evaluate(
      st => window.setStyle(st),
      {
        ink: (opts.project && opts.project.inkColor) || null,
        animSpeed: (opts.project && opts.project.animSpeed) || 1,
        fxScale: (opts.project && opts.project.fxScale) || 1,
        font: (opts.project && opts.project.font) || null,
      },
    );

    const setRes = await page.evaluate(list => window.setCards(list),
      cards.map(c => ({ kind: c.kind, start: c.start, end: c.end, params: c.params || {} })));
    // 一张都认不出来时不要抛错——没什么可叠而已，原样返回让上层照常用原片。
    // 抛错会让用户看到「叠卡失败」的警告，但其实不是错误。
    if (!setRes || !setRes.count) {
      return { mixed: false, path: videoPath, reason: '工程里的动效卡这个版本都不认识（' + cards.length + ' 张）' };
    }

    const total = Math.max(1, Math.round((opts.duration || 0) * fps));
    let blankReuse = 0, written = 0;
    let blankPath = null;                       // 一张全透明的图，空白帧复用它
    const t0 = Date.now();

    for (let i = 0; i < total; i++) {
      const t = i / fps;
      await page.evaluate(tt => window.drawAt(tt), t);
      const blank = await page.evaluate(() => window.isBlank());
      const dest = path.join(framesDir, 'f' + String(i).padStart(5, '0') + '.png');
      if (blank && blankPath) {
        await fs.copyFile(blankPath, dest);      // 没内容就复用，省一次截图
        blankReuse++;
      } else {
        const buf = await page.screenshot({ omitBackground: true, type: 'png' });
        await fs.writeFile(dest, buf);
        if (blank) blankPath = dest;
        written++;
      }
      if (i % 30 === 0 || i === total - 1) {
        const pct = Math.round(((i + 1) / total) * 100);
        const cost = (Date.now() - t0) / 1000;
        onProgress(6 + Math.round(pct * 0.84), '正在叠动效卡 ' + pct + '%（已用 ' + cost.toFixed(0) + ' 秒）');
      }
    }

    const pageErr = await page.evaluate(() => window.getErrors());
    if (pageErrors.length || pageErr.length) {
      // 记下来但不中断：部分卡画失败时，其余卡仍然应该能叠上去。
      onProgress(90, '有卡片绘制报错：' + JSON.stringify((pageErr.length ? pageErr : pageErrors).slice(0, 3)));
    }

    await browser.close();
    browser = null;

    onProgress(92, '正在把卡和画面合到一起');
    // 卡在中间，底片在下。format=auto 让 ffmpeg 自己处理透明通道。
    // -map 0:a? 把原音轨带上；问号表示没有音轨也不报错。
    await run('ffmpeg', [
      '-v', 'error', '-y',
      '-i', videoPath,
      '-framerate', String(fps), '-i', path.join(framesDir, 'f%05d.png'),
      '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]',
      '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
      '-c:a', 'copy', '-shortest',
      outPath,
    ], path.dirname(outPath));

    const st = await fs.stat(outPath);
    if (!st.size) throw new Error('合成出来的文件是空的');

    await fs.rm(framesDir, { recursive: true, force: true });
    return {
      mixed: true,
      path: outPath,
      cards: setRes.count,
      frames: total,
      screenshots: written,
      reusedBlank: blankReuse,
      seconds: Math.round((Date.now() - t0) / 1000),
    };
  } finally {
    if (browser) { try { await browser.close(); } catch { /* 已经关了 */ } }
    server.close();
    // 失败时也别把一堆帧留在磁盘上
    try { await fs.rm(framesDir, { recursive: true, force: true }); } catch { /* 无所谓 */ }
  }
}
