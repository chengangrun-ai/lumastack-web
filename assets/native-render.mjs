#!/usr/bin/env node
/* 叠光本机出片服务：直接用开源模板包（motiontemplates/385712 的 .motion 包）出片。
   不需要启动公子视频屋桌面软件。依赖：node、python3、ffmpeg、任意 Chromium 内核浏览器。

   用法：
     node assets/native-render.mjs --template <模板包目录> --port 18770 [--chrome <浏览器路径>]

   接口（只监听 127.0.0.1，只接受白名单来源）：
     GET  /api/health          → 依赖自检
     POST /api/render          → { project } 返回 { id, statusUrl }
     GET  /api/job/<id>        → { status, progress, message, url? }
     GET  /api/file/<id>.mp4   → 成片
*/
import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { BASIC_LIMITS, createTextNormalizer } from './native-text.mjs';
import { mixOverlays } from './overlay-mix.mjs';

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
const TEMPLATE = path.resolve(opt('template') || '');
const PORT = Number(opt('port') || 18770);
const CHROME = opt('chrome') || process.env.CHROME || '';
const WORK = opt('work') || path.join(os.tmpdir(), 'luma-native-render');
const ALLOWED = new Set((opt('origin') || 'http://127.0.0.1:18765,http://localhost:18765').split(',').map(s => s.trim()));
// 直接双击 index.html 打开时（file:// 协议），浏览器发的 Origin 是字符串 "null"。
// 这种情况很常见，放行它，否则用户会看到「Failed to fetch」却不知道是本地文件的问题。
const ALLOW_OPAQUE = opt('allow-file') !== '0';

if (!existsSync(path.join(TEMPLATE, 'adapter.py'))) {
  console.error('模板包路径不对，需要包含 adapter.py 的 .motion 解包目录：' + TEMPLATE);
  process.exit(1);
}

const jobs = new Map();
const PY = process.platform === 'win32' ? (process.env.PYTHON || 'python') : (process.env.PYTHON || 'python3');
// 快速渲染路径要自己起 node 跑 render.mjs，用当前这个 node 就行。
const NODE = process.execPath;

function run(cmd, argv, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { cwd: opts.cwd || TEMPLATE, env: { ...process.env, ...(CHROME ? { CHROME } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; opts.onOut && opts.onOut(String(d)); });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('exit', code => code === 0 ? resolve({ out, err }) : reject(new Error(translateEngineError(err || out || ('exit ' + code)))));
  });
}

/* 模板包的报错常常把整个输入数据一起打出来（几十 KB 的 JSON），
   用户看到的是「is too long」加一堆看不懂的内容。这里挑出关键句并翻译。 */
function translateEngineError(raw) {
  const text = String(raw || '');
  const tail = text.slice(-800);
  const rules = [
    [/is too long/i, () => {
      const m = /\[(?:[^\[\]]*\{[^\]]*)\]/.exec(tail);
      const count = m ? (m[0].match(/\{/g) || []).length : null;
      return '场景数量超了' + (count ? '：你放了 ' + count + ' 个，最多 30 个' : '，最多 30 个') + '。删掉几个再加。';
    }],
    [/Candidate supports at most 10 minutes|exceeds 10 minutes/i, () => '总时长超过 10 分钟上限。删掉几个场景，或把它们拆成两条片子。'],
    [/needs-binding:\s*(\S+)/i, m => '这些字段还空着：' + m[1] + '。请在参数栏填上。'],
    [/Basic expression text exceeds capacity:\s*(\S+)/i, m => '「' + m[1] + '」文字太长，超出原版画面能放下的长度。'],
    [/Text exceeds provisional capacity:\s*(\S+)/i, m => '字段「' + m[1] + '」文字太长。'],
    [/Native actions keep their source duration/i, () => '场景时长被改过。原版场景长度固定，不能单独改。'],
    [/Unknown scene|Invalid input: \['scenes', [^\]]*'id'\]\s*'([^']+)' is not/i, m => '场景编号「' + (m[1] || '') + '」不存在。可用编号见 native-scenes，常见的有 B1–B4、S01–S17、END。'],
    [/Visual input has no video\/image stream/i, () => '素材里没有画面。请换一张图片或视频。'],
    [/Still media must be PNG\/JPEG\/WebP/i, () => '图片必须是 PNG、JPEG 或 WebP。'],
    [/(\w+) video is shorter than its required frame sequence/i, m => '「' + m[1] + '」的视频太短，覆盖不了它需要的帧数。'],
    [/Non-square pixels require explicit preprocessing/i, () => '素材像素比例不是方形，需要先转成方形像素。'],
    [/HDR input requires an explicit color-converted source/i, () => 'HDR 素材需要先转成普通色彩空间。'],
    [/Presenter video must cover the output clock continuously/i, () => '人物视频时长不够，覆盖不了整条片子。'],
  ];
  for (const [re, fn] of rules) {
    const m = re.exec(tail);
    if (m) return fn(m);
  }
  // 没匹配到规则时，只留最后一行有意义的报错，别把整段堆栈丢给用户。
  const lines = tail.split('\n').map(s => s.trim()).filter(Boolean);
  const last = lines.filter(l => /Error|错误|error:/.test(l)).pop() || lines.pop() || '出片失败';
  return String(last).slice(0, 300);
}

/* 契约：从源码离线生成的 27 场景 / 26 卡定义。跟网页同一份，不靠桌面软件。
   路径里有中文，必须用 fileURLToPath 解码，否则会变成 %E5%B7%A5 这种打不开的名字。 */
const ASSET_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.join(ASSET_DIR, '..', 'agent-bridge', 'original-contract.json');
let CONTRACT = null;
async function loadContract() {
  if (!CONTRACT) {
    const text = await fs.readFile(CONTRACT_PATH, 'utf8');
    CONTRACT = JSON.parse(text);
  }
  return CONTRACT;
}

/* 读取内容规范，用于按字段格式与长度生成占位文字。 */
let CONTENT_SCHEMA = null;
async function loadContentSchema() {
  if (!CONTENT_SCHEMA) {
    CONTENT_SCHEMA = JSON.parse(await fs.readFile(path.join(TEMPLATE, 'core', 'content.schema.json'), 'utf8'));
  }
  return CONTENT_SCHEMA;
}

/* 每个媒体位要几张。原版模板包是硬编码数量，少一张引擎就不认。 */
const PORT_COUNTS = { wall: 62, feedback: 10, banner: 1 };
const portCount = port => PORT_COUNTS[port] || 1;

/* 演示素材：仓库自带的品牌帧序列（132 + 132 张 PNG）。
   带媒体位的场景可以用它先把画面填满；用户换成自己的图就用自己的。
   绝不冒充用户素材：用了会在任务结果里写明。 */
let DEMO_FRAMES = null;
async function loadDemoFrames() {
  if (DEMO_FRAMES) return DEMO_FRAMES;
  const files = [];
  for (const d of ['frames-lighter', 'frames-path']) {
    try {
      const dir = path.join(TEMPLATE, 'core', 'brand', d);
      for (const n of (await fs.readdir(dir)).filter(x => /\.png$/i.test(x)).sort()) files.push(path.join(dir, n));
    } catch { /* 缺一组就少一份备选，不致命 */ }
  }
  DEMO_FRAMES = files;
  return files;
}

/* 把网页传来的用户素材（base64）落地成 brief 同目录下的真实文件。
   模板包的 media_path 只认输入目录下的相对路径，blob: 地址在 Node 里打不开，
   所以必须先把字节写出来。返回 {mode:'image'|'video', file:'user-media/...'}。
   严格校验：只收 data URL、只按实际字节数限制、文件名由服务生成，不接受外部路径。 */
const USER_MEDIA_MAX = 32 * 1024 * 1024;
const USER_MEDIA_MIME = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp',
  'video/mp4': '.mp4', 'video/webm': '.webm',
};
async function saveUserMedia(project, dir) {
  const out = new Map();
  const source = project.userMedia;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
  const folder = path.join(dir, 'user-media');
  let total = 0;
  for (const [key, value] of Object.entries(source)) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key)) throw new Error('素材的标识只能用字母、数字、下划线或短横线，长度 1 到 64。现在这个是：' + key);
    if (!value || typeof value.data !== 'string') throw new Error('这份素材没有内容。请重新选一次文件。');
    const m = /^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(value.data);
    if (!m) throw new Error('这份素材的格式不对，读不出来。请重新在素材页上传一次（支持 PNG、JPEG、WebP 图片和 MP4、WebM 视频）。');
    const mime = m[1].toLowerCase();
    const ext = USER_MEDIA_MIME[mime];
    if (!ext) {
      const shown = mime.replace('image/', '图片 ').replace('video/', '视频 ').replace('audio/', '音频 ');
      throw new Error('不支持这种格式：' + shown + '。目前能用的有 PNG、JPEG、WebP 图片，和 MP4、WebM 视频。');
    }
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) throw new Error('这份素材是空的（0 字节）。请重新选一次文件。');
    total += buf.length;
    if (total > USER_MEDIA_MAX) throw new Error('上传的素材加起来超过 32 MB 了。请少放几个，或先把图片压小一点。');
    // 简单魔数校验，避免把 HTML/JSON 当图片交给 ffmpeg。
    const bad = () => '这个文件的后缀写的是 ' + ext.replace('.', '').toUpperCase() + '，但里面的内容不是。可能是把别的文件改了个名字，请换成真正的图片。';
    if (ext === '.png' && !(buf[0] === 0x89 && buf[1] === 0x50)) throw new Error(bad());
    if (ext === '.jpg' && !(buf[0] === 0xff && buf[1] === 0xd8)) throw new Error(bad());
    if (ext === '.webp' && !(buf.slice(0, 4).toString('ascii') === 'RIFF')) throw new Error(bad());
    await fs.mkdir(folder, { recursive: true });
    const name = key.replace(/[^a-zA-Z0-9_-]/g, '_') + ext;
    await fs.writeFile(path.join(folder, name), buf);
    const mode = mime.startsWith('video/') ? 'video' : 'image';
    out.set(key, { mode, file: 'user-media/' + name });
  }
  return out;
}

/* 网页工程 → 开源模板包要的输入格式（params.schema.json 定义的 user-media 文档） */
async function projectToBrief(project, dir) {
  const contract = await loadContract();
  const schema = await loadContentSchema();
  const schemaById = new Map(schema.fields.map(f => [f.id, f]));
  const metaById = new Map(contract.scenes.map(s => [s.id, s]));

  const scenes = [];
  const content = {};
  const basic = {};
  const media = { presenter: { mode: 'none' }, voice: { mode: 'none' }, music: { mode: 'none' } };
  const missingMedia = [];
  const usedDemoMedia = [];
  const usedUserMedia = [];
  // 用户上传的素材字节落地成真实文件，后面按 key 取。
  const userFiles = await saveUserMedia(project, dir);
  const text = createTextNormalizer(project.textPolicy ?? 'strict');
  const projectTitle = text.text(project.name ?? '叠光工程', { field: 'title' }, { maxChars: 45 });
  // 用户明确开了「用演示素材跑通」才自动填，避免把示例图当用户内容。
  const autoMedia = project.useDemoMedia === true;
  const demoFiles = autoMedia ? await loadDemoFrames() : [];
  const demoDir = path.join(dir, 'demo-media');
  if (autoMedia && demoFiles.length) await fs.mkdir(demoDir, { recursive: true });
  let demoIndex = 0;
  async function pickDemo(role, count) {
    const picked = [];
    for (let i = 0; i < count; i++) {
      if (!demoFiles.length) return null;
      const src = demoFiles[demoIndex++ % demoFiles.length];
      const name = role.replace(/[^a-z0-9_-]/gi, '_') + '-' + i + '.png';
      await fs.copyFile(src, path.join(demoDir, name));
      picked.push({ mode: 'image', file: 'demo-media/' + name });
    }
    return picked;
  }
  let duration = 0;

  // B1–B4 用 basic 字段；其余场景用 content 字段。
  function fillField(id) {
    if (content[id] && String(content[id]).trim()) return;
    const spec = schemaById.get(id);
    const limit = spec ? spec.maxChars : 8;
    let v = '叠光';
    if (spec && /numeric/i.test(spec.format || '')) {
      // 数字字段按序号给不同的值，否则一堆 01 会叠在一起看不出是不同字段。
      const n = Number((/(\d+)\s*$/.exec(id) || [])[1] || 1);
      v = String(Math.min(99, n)).padStart(2, '0');
    } else if (limit >= 4) {
      // 文字字段带序号，避免 52 个字段全是同一句「叠光」挤成一团。
      const n = Number((/(\d+)\s*$/.exec(id) || [])[1] || 0);
      if (n) {
        const tag = '演示' + n;
        v = tag.length <= limit ? tag : tag.slice(0, Math.max(1, limit));
      }
    }
    content[id] = v.slice(0, Math.max(1, limit));
  }

  for (const [sceneIndex, clip] of (project.scenes || []).entries()) {
    const location = field => ({ sceneIndex, sceneId: clip.sceneId, field });
    const ms = (project.sceneMeta || {})[clip.sceneId] || metaById.get(clip.sceneId);
    const def = metaById.get(clip.sceneId);
    // 时长必须严格按源帧算，否则引擎报 Native actions keep their source duration。
    const dur = def ? def.duration : (Number(clip.duration) || (ms && ms.duration) || 8);
    scenes.push({ id: clip.sceneId, title: text.text(clip.name ?? clip.sceneId, location('title'), { maxChars: 45 }), duration: dur });
    duration += dur;

    const p = clip.params || {};
    if (/^B[1-4]$/.test(clip.sceneId)) {
      const map = {
        B1: { keyword: 'keyword', explanation: 'explanation' },
        B2: { heading: 'heading', points: 'points' },
        B3: { heading: 'heading', left: 'left', right: 'right', conclusion: 'conclusion' },
        B4: { summary: 'summary', action: 'action' },
      }[clip.sceneId];
      // 默认保留原文并报告超限；只有 textPolicy=clip 才采用缩短值。
      for (const [mine, theirs] of Object.entries(map)) {
        const v = p[mine];
        if (v === undefined) continue;
        basic[theirs] = theirs === 'points'
          ? text.points(v, location('basic/points'))
          : text.text(v, location('basic/' + theirs), { maxChars: BASIC_LIMITS[theirs], maxLines: 2 });
      }
      // 原版 B 场景也要求 basic 里的其余文案齐全，补齐默认值。
      const defaults = {
        keyword: '叠光', explanation: '把想法变成清晰的画面', heading: '演示标题',
        points: ['要点一', '要点二', '要点三'], left: '观点一', right: '观点二',
        conclusion: '选更顺手的那个', summary: '开始创作', action: '现在就试试', label: '演示 · 可编辑',
      };
      for (const [k, v] of Object.entries(defaults)) if (!basic[k]) basic[k] = v;
    }

    // 该场景及其时间窗重叠场景，全部文字字段都得填。用户填过的优先。
    const allFieldIds = def ? (def.requiredFieldsAll || def.fields.map(f => f.field)) : [];
    for (const fid of allFieldIds) {
      const spec = schemaById.get(fid);
      if (!spec) continue;
      const webKey = 'content/' + fid;
      const raw = p[webKey] !== undefined ? p[webKey] : p[fid];
      if (raw !== undefined) {
        content[fid] = text.text(raw, location(webKey), { maxChars: spec.maxChars });
      } else {
        fillField(fid);
      }
    }

    // 媒体位：用户自己的图优先，其次演示素材，都没有就明确报缺。
    const ports = (def && def.mediaPorts) || [];
    // 网页绑定的是一份素材（mediaUrl / mediaKey），铺到该场景所有媒体位。
    // 也可以用 params.media[位名] 精确指定；wall/feedback 需要数组，用一个文件时整组复用。
    const boundKey = p.mediaKey || (String(p.mediaUrl || '').startsWith('user-media:') ? p.mediaUrl.slice(11) : null);
    for (const port of ports) {
      const count = portCount(port);
      // 两种写法都收：params.media[位名]（按媒体位精确绑），或 params[位名]（简写）。
      const userValue = (p.media && p.media[port]) || p[port];
      // 可能是 {mode,file}，也可能是 {key} 引用 userMedia；数组则逐项解析。
      const resolve = v => (v && typeof v === 'object' && typeof v.key === 'string') ? userFiles.get(v.key) : v;
      const resolved = Array.isArray(userValue) ? userValue.map(resolve) : resolve(userValue);
      let picked = null;
      if (Array.isArray(resolved) ? resolved.length && resolved.every(Boolean) : resolved) {
        // 单个文件但端口要多个：整组复用（这是用户明确绑了一份素材时的合理默认）。
        picked = (count > 1 && !Array.isArray(resolved)) ? Array.from({ length: count }, () => resolved) : resolved;
      }
      if (picked) {
        media[port] = picked;
        usedUserMedia.push(clip.sceneId + '/' + port);
        continue;
      }
      if (boundKey && userFiles.has(boundKey)) {
        const one = userFiles.get(boundKey);
        picked = count > 1 ? Array.from({ length: count }, () => one) : one;
        // banner 还要焦点与高亮框，补齐必要的结构。
        if (port === 'banner') picked = { ...one, focus: { cx: 0.5, cy: 0.5, highlights: [{ x: 0.3, y: 0.3, w: 0.4, h: 0.4 }] } };
        media[port] = picked;
        usedUserMedia.push(clip.sceneId + '/' + port);
        continue;
      }
      if (autoMedia) {
        if (port === 'wall') {
          const arr = await pickDemo('wall', 62);
          if (arr) { media.wall = arr; usedDemoMedia.push(clip.sceneId + '/' + port); continue; }
        } else if (port === 'feedback') {
          const arr = await pickDemo('feedback', 10);
          if (arr) { media.feedback = arr; usedDemoMedia.push(clip.sceneId + '/' + port); continue; }
        } else if (port === 'banner') {
          const arr = await pickDemo('banner', 1);
          if (arr) {
            media.banner = { ...arr[0], focus: { cx: 0.5, cy: 0.5, highlights: [{ x: 0.3, y: 0.3, w: 0.4, h: 0.4 }] } };
            usedDemoMedia.push(clip.sceneId + '/' + port);
            continue;
          }
        } else {
          const arr = await pickDemo(port, 1);
          if (arr) { media[port] = arr[0]; usedDemoMedia.push(clip.sceneId + '/' + port); continue; }
        }
      }
      missingMedia.push(clip.sceneId + ' / ' + port);
    }
  }

  const { adjustments, clipped } = text.finish();
  if (!scenes.length) throw new Error('工程里没有场景');
  // 网页端要求每个场景有唯一 id；服务端不检查的话，Agent 能造出网页打不开的工程。
  // 提前拦住，提示要能让 Agent 自己改对。
  {
    const seen = new Set();
    for (const [i, s] of (project.scenes || []).entries()) {
      const id = s && s.id;
      if (typeof id !== 'string' || !id.trim()) {
        throw new Error('第 ' + (i + 1) + ' 个场景缺少 id。每个场景都要有一个唯一编号，比如 "s' + (i + 1) + '"，不能空。');
      }
      if (seen.has(id)) throw new Error('场景编号 "' + id + '" 重复了。每个场景的 id 必须不同，比如改成 "s' + (i + 1) + '"。');
      seen.add(id);
      // 场景类型也要提前拦，别让它落到 Python 里报英文。
      const known = metaById.has(s.sceneId) || ((project.sceneMeta || {})[s.sceneId]);
      if (!known) {
        const list = [...new Set([...metaById.keys()])];
        throw new Error('场景编号「' + s.sceneId + '」不存在。可用的有：' + list.slice(0, 12).join('、') + (list.length > 12 ? ' 等 ' + list.length + ' 个' : '') + '。完整清单见 native-scenes。');
      }
    }
  }
  if (scenes.length > 30) throw new Error('场景数量超了：你放了 ' + scenes.length + ' 个，最多 30 个。删掉几个再加。');
  if (duration > 600) throw new Error('总时长 ' + duration.toFixed(1) + ' 秒，超过 10 分钟上限。删掉几个场景，或把它们拆成两条片子。');
  if (missingMedia.length) {
    throw new Error('这些场景需要你提供图片或视频，网页不会伪造原版画面：' +
      missingMedia.slice(0, 12).join('、') + (missingMedia.length > 12 ? ' 等 ' + missingMedia.length + ' 个媒体位' : '') +
      '。请先在素材页绑定后重试，或打开「先用演示素材跑通」，也可以改用不需要媒体的场景。');
  }

  return {
    brief: {
      mode: 'user-media', language: 'zh', layout: 'landscape',
      duration: Number(duration.toFixed(6)),
      title: projectTitle,
      presenterLabel: '',
      scenes, content,
      basic: Object.keys(basic).length ? basic : undefined,
      media,
      soundEffects: 'native', captions: [],
    },
    usedDemoMedia,
    usedUserMedia,
    clipped,
    adjustments,
  };
}

/* 出片并发控制。
   实测：这台 6 核 16G 的机器上，同时跑 2 个最快（每片 57 秒，单个要 69 秒）；
   跑 4 个反而更慢（每片 74.5 秒）还会因内存不足崩掉。
   所以默认上限 2，可用 --concurrency 调整。 */
const MAX_CONCURRENT = Math.max(1, Math.min(8, Number(opt('concurrency') || process.env.LUMA_CONCURRENCY || 2)));
let activeRenders = 0;
const renderQueue = [];

// 排队等空位；拿到名额后必须调 releaseSlot 还回去。
function acquireSlot() {
  if (activeRenders < MAX_CONCURRENT) {
    activeRenders++;
    return Promise.resolve();
  }
  return new Promise(resolve => renderQueue.push(resolve));
}
function releaseSlot() {
  const next = renderQueue.shift();
  if (next) next();               // 名额直接转交，activeRenders 不变
  else activeRenders--;
}

async function renderJob(id, project) {
  const job = jobs.get(id);
  const dir = path.join(WORK, id);
  // 排队时要让用户看到状态，不能一直显示「已接受任务」。
  if (activeRenders >= MAX_CONCURRENT) {
    job.message = '排队中（前面还有 ' + (renderQueue.length + activeRenders - MAX_CONCURRENT + 1) + ' 个任务）';
    job.queued = true;
  }
  await acquireSlot();
  job.queued = false;
  try {
    job.progress = 2; job.message = '正在整理场景';
    await fs.mkdir(dir, { recursive: true });
    const brief = await projectToBrief(project, dir);
    if (brief.usedDemoMedia.length) {
      job.demoMedia = brief.usedDemoMedia;
      job.message = '已用演示素材补齐 ' + brief.usedDemoMedia.length + ' 个媒体位（可换成你自己的）';
    }
    // 用了用户自己上传的素材也明确记一笔，不冒充演示素材。
    if (brief.usedUserMedia && brief.usedUserMedia.length) {
      job.userMedia = brief.usedUserMedia;
      job.message = '已用你上传的素材填充 ' + brief.usedUserMedia.length + ' 个媒体位';
    }
    // 文字按限制缩短后要说清楚；原工程没动，只列出改了哪些字。
    if (brief.clipped && brief.clipped.length) job.clipped = brief.clipped;
    if (brief.adjustments && brief.adjustments.length) job.adjustments = brief.adjustments;
    const briefFile = path.join(dir, 'brief.json');
    await fs.writeFile(briefFile, JSON.stringify(brief.brief, null, 2), 'utf8');
    job.progress = 6; job.message = '正在准备原生场景（' + brief.brief.scenes.length + ' 个）';

    const inst = path.join(dir, 'instance');
    await run(PY, ['adapter.py', 'prepare', '--input', briefFile, '--out', inst]);
    job.progress = 12; job.message = '逐帧渲染 ' + brief.brief.duration + ' 秒';

    const silent = path.join(dir, 'silent.mp4');
    const started = Date.now();
    // 截图质量可调。实测 80 比原版 96 快约 18%、体积只有 56%，PSNR 37.5 dB 肉眼看不出差别。
    // 想用原版就传 quality:96；这条路径自己调 render.mjs，不改开源代码。
    const quality = Number.isFinite(Number(project.renderQuality)) ? Math.min(100, Math.max(50, Math.round(Number(project.renderQuality)))) : 80;
    if (quality === 96) {
      // 原版路径：交给 adapter 处理，含它自己的音轨合成。
      await run(PY, ['adapter.py', 'render', '--instance', inst, '--out', silent], {
        onOut: chunk => {
          const m = /"seconds":([0-9.]+)/.exec(chunk);
          if (m) {
            const s = Number(m[1]);
            job.progress = Math.min(88, 12 + Math.round((s / brief.brief.duration) * 76));
            job.message = '渲染中 ' + s.toFixed(1) + ' / ' + brief.brief.duration + ' 秒';
          }
        },
      });
    } else {
      // 快速路径：直接调 render.mjs 带上画质，音轨后面单独合。
      const fast = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fast-render.mjs');
      // fast-render.mjs 会 import 模板包里的 chrome.mjs 和 playwright-core，
      // 所以必须用模板包自己的副本，并从模板目录启动。
      const fastInTemplate = path.join(TEMPLATE, 'fast-render.mjs');
      if (!existsSync(fastInTemplate)) await fs.copyFile(fast, fastInTemplate);
      const argv = [fastInTemplate, '--root', inst, '--out', silent, '--quality', String(quality)];
      await run(NODE, argv, {
        cwd: TEMPLATE,
        onOut: chunk => {
          const m = /"perFrameMs":([0-9.]+)/.exec(chunk);
          if (m) { job.progress = 88; job.message = '画面已渲染完，正在编码'; }
        },
      });
    }
    job.progress = 92; job.message = '正在合成音轨';
    // mix.py 会把音轨写到 <同名>-with-audio.mp4，渲染阶段没有跑过它，这里补上。
    const withAudio = silent.replace(/\.mp4$/, '-with-audio.mp4');
    if (!existsSync(withAudio)) await run(PY, ['mix.py', '--instance', inst, '--silent-video', silent]);
    let produced = existsSync(withAudio) ? withAudio : silent;

    /* 工程里有动效卡、并且明确要求合成时，把卡叠到画面上。
       没要求就保持原样——原来的行为一个字节都不变。 */
    if (project.mixOverlays === true && (project.overlays || []).length) {
      const mixed = path.join(dir, 'mixed.mp4');
      job.progress = 94;
      job.message = '正在叠 ' + project.overlays.length + ' 张动效卡';
      try {
        const r = await mixOverlays({
          project,
          videoPath: produced,
          outPath: mixed,
          webRoot: path.dirname(fileURLToPath(import.meta.url)) + '/..',
          templateDir: TEMPLATE,
          chromePath: CHROME || undefined,
          fps: 60,
          duration: brief.brief.duration,
          onProgress: (p, m) => { job.progress = Math.min(96, p); job.message = m; },
        });
        if (r.mixed) {
          produced = mixed;
          job.overlaid = { cards: r.cards, frames: r.frames, screenshots: r.screenshots, seconds: r.seconds };
        } else {
          // 跳过了不是错误，但要说清为什么——用户会奇怪"我不是点了吗"。
          job.overlaySkipped = r.reason || '没有可叠的动效卡';
        }
      } catch (e) {
        // 叠卡失败不该让整条片子白出——保留已经渲好的成片，把原因写清楚。
        job.overlayError = String(e.message || e).slice(0, 300);
      }
    }

    const stat = await fs.stat(produced);
    if (!stat.size) throw new Error('成片是空的');
    // 中间物不再需要：instance 是逐帧渲染的临时产物，silent.mp4 在合出带音轨版本后也冗余。
    // 不删的话每次出片留两份成片大小，用久了会占满磁盘。
    await cleanupDir(dir, produced);
    job.status = 'done'; job.progress = 100;
    const secs = Math.round((Date.now() - started) / 1000);
    job.message = '已完成（' + secs + ' 秒）'
      + (job.overlaid ? '，已叠上 ' + job.overlaid.cards + ' 张动效卡' : '')
      + (job.overlaySkipped ? '；没叠卡：' + job.overlaySkipped : '')
      + (job.overlayError ? '；但动效卡没叠上：' + job.overlayError : '');
    job.url = '/api/file/' + id + '.mp4';
    job.file = produced;
  } catch (e) {
    job.status = 'error'; job.progress = job.progress || 0;
    job.error = String(e.message || e);
    if (e && e.code === 'TEXT_INPUT_INVALID') {
      job.errorCode = e.code;
      job.issues = e.issues;
      job.adjustments = e.adjustments;
      job.needsConfirmation = true;
      job.confirmHint = '确认按限制缩短后，把 project.textPolicy 设为 clip 再提交一次；原工程不会被改动。';
    }
    console.error('[任务失败] ' + job.id + ' ' + ((e && e.stack) || e));
    // 失败的任务没有可用产物，整个目录留着只会占磁盘。
    // 成片已经生成但后续步骤失败的情况在上面已 cleanupDir 过，这里兜底删干净。
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  } finally {
    // 无论成功失败都要还名额，否则队列会永久卡住。
    releaseSlot();
  }
}

/* 出片目录清理：只保留最终成片，其余中间物删掉。
   用户上传的素材和 instance 都是临时的；silent.mp4 在合出带音轨版后冗余。
   失败不抛出，清理失败不该让一个已经成功的任务变成失败。 */
async function cleanupDir(dir, keepFile) {
  const keep = keepFile ? path.resolve(keepFile) : null;
  let freed = 0;
  async function walk(p) {
    let entries;
    try { entries = await fs.readdir(p, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(p, ent.name);
      if (keep && path.resolve(full) === keep) continue;
      try {
        if (ent.isDirectory()) { await walk(full); await fs.rmdir(full).catch(() => {}); }
        else {
          // userMedia / instance / 无声版 / brief 都在可删之列，只留成片。
          const st = await fs.stat(full).catch(() => null);
          if (st) freed += st.size;
          await fs.rm(full, { force: true });
        }
      } catch { /* 单项失败不影响其他 */ }
    }
  }
  await walk(dir);
  return freed;
}

/* 历史清理：保留最近 N 个任务的目录，更早的整个删掉。
   服务启动后跑一次，之后每小时一次。 */
const KEEP_JOBS = Math.max(1, Math.min(100, Number(opt('keep') || process.env.LUMA_KEEP_JOBS || 10)));
async function sweepOldJobs() {
  let dirs;
  try { dirs = await fs.readdir(WORK, { withFileTypes: true }); } catch { return; }
  // 只处理「任务目录」：UUID 形状的名字；check-/probe- 是临时目录，另算。
  const jobsDirs = [];
  const temps = [];
  for (const ent of dirs) {
    if (!ent.isDirectory()) continue;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ent.name)) jobsDirs.push(ent.name);
    else if (/^(check-|probe-)/.test(ent.name)) temps.push(ent.name);
  }
  const jobs0 = jobs;
  const withTime = [];
  for (const name of jobsDirs) {
    const full = path.join(WORK, name);
    const st = await fs.stat(full).catch(() => null);
    if (!st) continue;
    // 正在跑的任务绝不删。
    const job = jobs0.get(name);
    if (job && job.status === 'running') continue;
    withTime.push({ name, full, mtime: st.mtimeMs });
  }
  withTime.sort((a, b) => b.mtime - a.mtime);
  let removed = 0;
  for (const item of withTime.slice(KEEP_JOBS)) {
    await fs.rm(item.full, { recursive: true, force: true }).catch(() => {});
    jobs0.delete(item.name);
    removed++;
  }
  // 预检/探针目录用完就该没了，残留的清掉。
  for (const name of temps) {
    await fs.rm(path.join(WORK, name), { recursive: true, force: true }).catch(() => {});
  }
  // 任务记录也要收口：jobs 是内存里的 Map，只 set 不 delete 会一直涨。
  // 只保留最近 KEEP_JOBS*3 条（给「刚出片想再查一次」留余量），正在跑的不动。
  let droppedJobs = 0;
  const alive = [];
  for (const [id, job] of jobs0) {
    if (job.status === 'running' || job.status === 'queued') continue;
    alive.push({ id, at: job.startedAt || 0 });
  }
  alive.sort((a, b) => b.at - a.at);
  for (const item of alive.slice(KEEP_JOBS * 3)) {
    jobs0.delete(item.id);
    droppedJobs++;
  }
  return { removed, kept: Math.min(withTime.length, KEEP_JOBS), temps: temps.length, droppedJobs };
}

/* 统计工作目录占用，健康检查里报出来。 */
async function workDiskUsage() {
  let bytes = 0, count = 0;
  async function walk(p) {
    let entries;
    try { entries = await fs.readdir(p, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(p, ent.name);
      try {
        if (ent.isDirectory()) await walk(full);
        else { const st = await fs.stat(full); bytes += st.size; count++; }
      } catch { /* 单项失败忽略 */ }
    }
  }
  await walk(WORK);
  return { jobs: jobs.size, files: count, mb: Math.round(bytes / 1048576) };
}

function cors(req, res) {
  const origin = req.headers.origin;
  // 直接双击 html 打开时 Origin 是字符串 "null"，放行它，否则用户只会看到连不上。
  const opaque = ALLOW_OPAQUE && (origin === 'null' || origin === undefined);
  if (opaque) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  } else if (origin && ALLOWED.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  return origin;
}
const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };

/* TextInputError 带逐项问题与「若选择缩短会变成什么」的预览。
   转成结构化响应，让网页和 Agent 可以展示给用户决定，而不是偷偷改字。 */
function textErrorPayload(e) {
  if (e && e.code === 'TEXT_INPUT_INVALID') {
    return {
      ok: false, code: e.code, error: e.message,
      issues: e.issues, adjustments: e.adjustments,
      needsConfirmation: true,
      confirmHint: '确认按限制缩短后，把 project.textPolicy 设为 clip 再提交一次；原工程不会被改动。',
    };
  }
  return { ok: false, error: String((e && e.message) || e) };
}

/* 从 STORE 格式的 ZIP 里取出所有 PNG。
   网页端打包用的是不压缩的 ZIP（method 0），所以这里只要顺序读 local header，
   数据段就是原始 PNG 字节，不需要解压库。 */
function unzipStore(buf) {
  const out = [];
  let p = 0;
  while (p + 30 <= buf.length) {
    if (buf.readUInt32LE(p) !== 0x04034b50) break;      // local file header 签名
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const size = buf.readUInt32LE(p + 18);              // 压缩后大小（STORE 模式下等于原始大小）
    const nameStart = p + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart + size > buf.length) break;
    const name = buf.slice(nameStart, nameStart + nameLen).toString('utf8');
    if (/\.png$/i.test(name)) out.push({ name, data: buf.slice(dataStart, dataStart + size) });
    p = dataStart + size;
  }
  return out;
}

/* PNG 序列 → ProRes 4444 透明 MOV。
   参数照原版踩过的坑来的，尤其是 premultiply：
   剪映按**预乘 alpha**合成 ProRes 4444（dst*(1-a) + c，而不是 dst*(1-a) + c*a）。
   不预乘的话，全透明区的 RGB 是近白垃圾值，会被直接加进画面，
   半透明羽化区在成片里会烧成一圈白边。 */
async function framesToProRes(pngs, outFile, fps = 60, onProgress) {
  const work = path.join(path.dirname(outFile), 'prores-src');
  await fs.rm(work, { recursive: true, force: true });
  await fs.mkdir(work, { recursive: true });
  // ffmpeg 的 %06d 从 1 开始，按名字里的帧号重排，保证顺序不乱
  const sorted = pngs.slice().sort((a, b) => a.name.localeCompare(b.name));
  for (let i = 0; i < sorted.length; i++) {
    await fs.writeFile(path.join(work, 'frame_' + String(i + 1).padStart(6, '0') + '.png'), sorted[i].data);
    if (onProgress && i % 50 === 0) onProgress(i + 1, sorted.length);
  }
  const fpsArg = Math.abs(fps - 29.97) < 0.01 ? '30000/1001' : String(fps);
  await run('ffmpeg', [
    '-y', '-framerate', fpsArg, '-i', 'frame_%06d.png',
    '-vf', 'premultiply=inplace=1',
    '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0',
    outFile,
  ], { cwd: work, template: false });
  await fs.rm(work, { recursive: true, force: true });
  return sorted.length;
}

const server = http.createServer(async (req, res) => {
  const origin = cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  // file:// 打开的页面 Origin 是字符串 "null"，和「没带 Origin」一样视为本机直开。
  const opaqueOrigin = origin === 'null' || origin === undefined;
  if (!opaqueOrigin && !ALLOWED.has(origin)) return json(res, 403, { ok: false, error: '来源不被允许' });
  if (opaqueOrigin && !ALLOW_OPAQUE) return json(res, 403, { ok: false, error: '不接受本地文件直接调用，请用 node start.mjs 打开网页' });
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(String(req.headers.host || ''))) return json(res, 403, { ok: false, error: '只接受本机访问' });
  const url = (req.url || '/').split('?')[0];

  if (url === '/api/health') {
    const checks = {};
    try { await run(PY, ['-c', 'import numpy, pyloudnorm; print("ok")']); checks.pythonAudio = true; } catch (e) { checks.pythonAudio = false; checks.pythonAudioError = String(e.message).slice(-200); }
    checks.template = existsSync(path.join(TEMPLATE, 'adapter.py'));
    checks.chrome = CHROME ? existsSync(CHROME) : null;
    return json(res, 200, {
      ok: checks.template && checks.pythonAudio, checks, template: TEMPLATE,
      // 并发情况让调用方看得见：正在跑几个、几个在排队。
      render: { maxConcurrent: MAX_CONCURRENT, active: activeRenders, queued: renderQueue.length },
      // 磁盘占用也报出来，避免用户莫名其妙发现磁盘满了。
      disk: await workDiskUsage(),
    });
  }

  if (url === '/api/scenes') {
    // 27 组场景的可用性，供 Agent 在提交前先看清楚要准备什么。
    try {
      const contract = await loadContract();
      return json(res, 200, {
        ok: true,
        scenes: contract.scenes.map(s => ({
          id: s.id, name: s.name, duration: s.duration,
          fieldCount: (s.fields || []).length,
          needsMedia: (s.mediaPorts || []).length > 0,
          mediaPorts: s.mediaPorts || [],
          // 每个位到底要几张，别让 Agent 猜。
          mediaCounts: Object.fromEntries((s.mediaPorts || []).map(p => [p, portCount(p)])),
          mediaTotal: (s.mediaPorts || []).reduce((n, p) => n + portCount(p), 0),
        })),
      });
    } catch (e) {
      return json(res, 500, { ok: false, error: '读不到场景契约：' + String((e && e.message) || e) });
    }
  }

  if (url === '/api/check' && req.method === 'POST') {
    // 只做 prepare，不渲染。用来在真正出片前先确认工程能不能被引擎接受。
    let body = '';
    for await (const ch of req) { body += ch; if (body.length > 32 * 1024 * 1024) return json(res, 413, { ok: false, error: '请求过大' }); }
    let payload;
    try { payload = JSON.parse(body); } catch { return json(res, 400, { ok: false, error: '请求不是合法 JSON' }); }
    if (!payload || !payload.project || !Array.isArray(payload.project.scenes)) return json(res, 400, { ok: false, error: '缺少 project.scenes' });
    const dir = path.join(WORK, 'check-' + crypto.randomUUID());
    try {
      await fs.mkdir(dir, { recursive: true });
      const { brief, usedDemoMedia, usedUserMedia, clipped, adjustments } = await projectToBrief(payload.project, dir);
      const briefFile = path.join(dir, 'brief.json');
      await fs.writeFile(briefFile, JSON.stringify(brief, null, 2), 'utf8');
      await run(PY, ['adapter.py', 'prepare', '--input', briefFile, '--out', path.join(dir, 'instance')]);
      return json(res, 200, { ok: true, duration: brief.duration, scenes: brief.scenes.length, usedDemoMedia, usedUserMedia, clipped, adjustments });
    } catch (e) {
      return json(res, 200, textErrorPayload(e));
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (url === '/api/render' && req.method === 'POST') {
    let body = '';
    for await (const ch of req) { body += ch; if (body.length > 32 * 1024 * 1024) return json(res, 413, { ok: false, error: '请求过大' }); }
    let payload;
    try { payload = JSON.parse(body); } catch { return json(res, 400, { ok: false, error: '请求不是合法 JSON' }); }
    if (!payload || !payload.project || !Array.isArray(payload.project.scenes)) return json(res, 400, { ok: false, error: '缺少 project.scenes' });
    // 文字问题先同步返回，别生成一个注定失败的任务。dir 只为演示素材准备用。
    const probeDir = path.join(WORK, 'probe-' + crypto.randomUUID());
    try {
      await fs.mkdir(probeDir, { recursive: true });
      const probe = await projectToBrief(payload.project, probeDir);
      if (probe.adjustments && probe.adjustments.length && !probe.clipped.length) {
        // strict 模式下 projectToBrief 会直接抛错，这里只是防御性分支。
      }
    } catch (e) {
      if (e && e.code === 'TEXT_INPUT_INVALID') return json(res, 200, textErrorPayload(e));
      return json(res, 200, { ok: false, error: String((e && e.message) || e) });
    } finally {
      await fs.rm(probeDir, { recursive: true, force: true }).catch(() => {});
    }
    const id = crypto.randomUUID();
    jobs.set(id, { id, status: 'running', progress: 0, message: '已接受任务', startedAt: Date.now() });
    // 必须挂 catch：projectToBrief 是异步的，抛出会成为未处理的拒绝并杀掉整个服务。
    renderJob(id, payload.project).catch(e => {
      const job = jobs.get(id);
      if (job) { job.status = 'error'; job.error = String((e && e.message) || e); }
    });
    return json(res, 202, { ok: true, id, statusUrl: '/api/job/' + id });
  }

  /* 透明层 PNG 序列（打包成不压缩 ZIP）→ ProRes 4444 透明 MOV。
     网页端已经把每帧画好了，这里只负责编码——两边用同一批像素，
     不会出现"PNG 和 MOV 画面不一致"。 */
  if (url === '/api/prores' && req.method === 'POST') {
    const chunks = [];
    let total = 0;
    const LIMIT = 600 * 1024 * 1024;          // 600MB 上限，防止误传大文件把内存吃满
    try {
      for await (const c of req) {
        total += c.length;
        if (total > LIMIT) return json(res, 413, { ok: false, error: '上传内容超过 600MB，请缩短时长再导' });
        chunks.push(c);
      }
    } catch (e) {
      return json(res, 400, { ok: false, error: '读取上传内容失败：' + String((e && e.message) || e) });
    }
    const zipBuf = Buffer.concat(chunks);
    const pngs = unzipStore(zipBuf);
    if (!pngs.length) return json(res, 400, { ok: false, error: '压缩包里没找到 PNG 帧' });
    const id = crypto.randomUUID();
    const dir = path.join(WORK, id);
    try {
      await fs.mkdir(dir, { recursive: true });
      const outFile = path.join(dir, 'alpha.mov');
      // 帧率用 query 传，不用自定义头——自定义头会触发浏览器预检，
      // 而 CORS 白名单里只有 Content-Type，多一个头就会被挡在门外。
      const fps = Number(new URL(req.url, 'http://127.0.0.1').searchParams.get('fps')) || 60;
      const count = await framesToProRes(pngs, outFile, fps);
      const st = await fs.stat(outFile);
      jobs.set(id, { status: 'done', progress: 100, message: '已完成', file: outFile, kind: 'prores' });
      console.log('[ProRes] ' + count + ' 帧 → ' + (st.size / 1048576).toFixed(1) + ' MB');
      return json(res, 200, { ok: true, id, url: '/api/file/' + id + '.mov', frames: count, bytes: st.size });
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      return json(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 300) });
    }
  }

  if (url.startsWith('/api/job/')) {
    const id = url.slice('/api/job/'.length);
    const job = jobs.get(id);
    if (!job) return json(res, 404, { ok: false, error: '没有这个任务' });
    return json(res, 200, {
      id: job.id, status: job.status, progress: job.progress, message: job.message,
      url: job.url || null, error: job.error || null,
      clipped: job.clipped || null, adjustments: job.adjustments || null,
      demoMedia: job.demoMedia || null, userMedia: job.userMedia || null,
      errorCode: job.errorCode || null, issues: job.issues || null,
      needsConfirmation: job.needsConfirmation || false,
      confirmHint: job.confirmHint || null,
    });
  }

  if (url.startsWith('/api/file/')) {
    const raw = url.slice('/api/file/'.length);
    const isMov = /\.mov$/i.test(raw);
    const id = raw.replace(/\.(mp4|mov)$/i, '');
    const job = jobs.get(id);
    if (!job || job.status !== 'done' || !job.file) return json(res, 404, { ok: false, error: '文件还没有生成' });
    // 成片可能已被历史清理删掉（或用户手动删了临时目录）。
    // 不检查就 readFile 会抛异常，这条请求会炸掉整个服务。
    if (!existsSync(job.file)) return json(res, 404, { ok: false, error: '成片已被清理。可用 --keep 调大保留数量后重新出片。' });
    let buf;
    try { buf = await fs.readFile(job.file); }
    catch (e) { return json(res, 500, { ok: false, error: '读取成片失败：' + String((e && e.message) || e) }); }
    res.writeHead(200, {
      'Content-Type': isMov ? 'video/quicktime' : 'video/mp4',
      'Content-Length': buf.length, 'Cache-Control': 'no-store',
    });
    return res.end(buf);
  }
  json(res, 404, { ok: false, error: '不支持该接口' });
});

server.listen(PORT, '127.0.0.1', async () => {
  console.log('叠光本机出片服务 http://127.0.0.1:' + PORT);
  console.log('模板包 ' + TEMPLATE);
  console.log('允许来源 ' + [...ALLOWED].join(', '));
  // 启动时清一次历史，之后每小时一次。中间文件不删会占满磁盘。
  try {
    const r = await sweepOldJobs();
    if (r && (r.removed || r.temps)) console.log('清理旧任务 ' + r.removed + ' 个，残留临时目录 ' + r.temps + ' 个；保留最近 ' + KEEP_JOBS + ' 个');
  } catch (e) { console.error('启动清理失败：' + ((e && e.message) || e)); }
  setInterval(() => { sweepOldJobs().catch(e => console.error('定时清理失败：' + ((e && e.message) || e))); }, 60 * 60 * 1000).unref();
});

// 单个任务的失败不应该带走整个服务。
process.on('unhandledRejection', e => console.error('[未处理的拒绝] ' + ((e && e.message) || e)));
process.on('uncaughtException', e => console.error('[未捕获异常] ' + ((e && e.stack) || e)));
