/* 从 GitHub 源码离线生成原版 27 组场景契约与 26 张动效卡参数。
   数据源全部来自仓库里的开源文件，不启动桌面软件：
   - 场景时长：B1–B4 来自 native/kinetic/vendor/template/core/basic.js 的 defs；
     其余 23 组来自同包 core/catalog.json 的 groups（end-start 即时长）。
   - 场景字段：来自 core/content.schema.json 与各场景原生单元的字段声明。
   - 动效参数：来自 motion-playground/src/effects/* 的 defaults 与 controls。
   校验逻辑与 motion-playground/scripts/agent-workflow-core.mjs 的 validateParams 保持一致。 */
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const REPO = process.argv[2] || 'C:\\Users\\Administrator\\GongziVideoStudio-github';
const TEMPLATE = process.argv[3] || 'C:\\rea-work\\motion-extracted';

const readJson = async p => JSON.parse(await fs.readFile(p, 'utf8'));
const readText = async p => await fs.readFile(p, 'utf8');

/* ── 1. 场景时长与分组 ── */
const catalog = await readJson(path.join(TEMPLATE, 'core', 'catalog.json'));
const basicSrc = await readText(path.join(TEMPLATE, 'core', 'basic.js'));
const basicDefs = [...basicSrc.matchAll(/\['(B[1-4])',\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)\]/g)].map(m => ({ id: m[1], start: Number(m[2]), end: Number(m[3]) }));

const groups = new Map();
for (const g of catalog.groups) groups.set(g.id, g);
for (const b of basicDefs) {
  const g = groups.get(b.id);
  if (g) { g.start = b.start; g.end = b.end; g.origin = 'basic group'; }
}

/* ── 2. 场景字段：content.schema.json 的 fields 数组按 unit 分组 ── */
const contentSchema = await readJson(path.join(TEMPLATE, 'core', 'content.schema.json'));
const allowedFields = {};
for (const f of contentSchema.fields || []) {
  const unit = f.unit || String(f.id || '').split('.')[0];
  // key 用完整的原生字段名（如 content/A.text001），否则各场景的 text001 会互相覆盖。
  (allowedFields[unit] ||= []).push({
    key: 'content/' + f.id,
    field: f.id,
    label: f.label || f.id,
    maxLength: f.maxChars,
    required: !!f.required,
    default: f.default,
  });
}

/* ── 3. B1–B4 的字段与默认工程：来自 basic.js 与 params.schema.json ── */
const paramsSchema = await readJson(path.join(TEMPLATE, 'params.schema.json'));
const basicSchema = paramsSchema.properties?.basic || {};
const basicFields = {
  B1: [
    { key: 'basic.keyword', label: '关键词', maxLength: basicSchema.keyword?.maxLength },
    { key: 'basic.explanation', label: '解释', maxLength: basicSchema.explanation?.maxLength },
  ],
  B2: [
    { key: 'basic.heading', label: '主标题', maxLength: basicSchema.heading?.maxLength },
    { key: 'basic.points.0', label: '要点一', maxLength: basicSchema.points?.items?.maxLength },
    { key: 'basic.points.1', label: '要点二', maxLength: basicSchema.points?.items?.maxLength },
    { key: 'basic.points.2', label: '要点三', maxLength: basicSchema.points?.items?.maxLength },
  ],
  B3: [
    { key: 'basic.heading', label: '主标题', maxLength: basicSchema.heading?.maxLength },
    { key: 'basic.left', label: '左观点', maxLength: basicSchema.left?.maxLength },
    { key: 'basic.right', label: '右观点', maxLength: basicSchema.right?.maxLength },
    { key: 'basic.conclusion', label: '结论', maxLength: basicSchema.conclusion?.maxLength },
  ],
  B4: [
    { key: 'basic.summary', label: '总结', maxLength: basicSchema.summary?.maxLength },
    { key: 'basic.action', label: '行动', maxLength: basicSchema.action?.maxLength },
  ],
};
const basicDefaults = {
  keyword: '演示', explanation: '用你的内容替换这里\n保留原生动画与节奏', heading: '演示内容',
  points: ['第一条演示要点', '第二条演示要点', '第三条演示要点'],
  left: '观点一', right: '观点二', conclusion: '这里填写你的结论',
  summary: '开始创作', action: '替换文字，预览你的故事', label: '演示 · 可编辑',
};

/* 每个场景的默认工程：mode=user-media，scenes 指向自己，basic 带上该场景的文案。 */
function defaultProjectFor(id, duration) {
  const basic = { ...basicDefaults };
  const project = {
    mode: 'user-media', language: 'zh', layout: 'landscape', duration,
    title: '演示 · ' + id, presenterLabel: '',
    scenes: [{ id, title: id === 'B1' ? '关键词与解释' : id === 'B2' ? '要点列表' : id === 'B3' ? '左右观点' : '结论行动' }],
    content: {}, basic,
    media: { presenter: { mode: 'none' }, voice: { mode: 'none' }, music: { mode: 'none' } },
    soundEffects: 'native', captions: [],
  };
  return project;
}

/* ── 4. 动效卡参数：直接解析 effects 源码里的 defaults 与 controls ── */
const effectsDir = path.join(REPO, 'motion-playground', 'src', 'effects');
const files = [];
async function walk(dir) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full);
    else if (/\.tsx?$/.test(e.name)) files.push(full);
  }
}
await walk(effectsDir);

function extractObject(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0) return null;
  let depth = 0, start = text.indexOf('{', i), inStr = null;
  for (let k = start; k < text.length; k++) {
    const ch = text[k];
    if (inStr) { if (ch === '\\') { k++; continue; } if (ch === inStr) inStr = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return text.slice(start, k + 1); }
  }
  return null;
}
function literalToValue(src) {
  if (!src) return undefined;
  const t = src.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1);
  if (t.startsWith('[')) {
    const items = [...t.matchAll(/'([^']*)'|"([^"]*)"|(\d+(?:\.\d+)?)/g)].map(m => m[1] ?? m[2] ?? Number(m[3]));
    return items;
  }
  return undefined;
}

/* controls 里的对象可能跨行，且 options 常量来自别处（THEME_OPTIONS / ACCENT_OPTIONS 等）。
   这里只取源码里能确定的：key、label、type、min/max/step、字面量 options。
   常量形式的 options 交给原版校验去判断，网页侧不猜。 */
const THEME_OPTIONS = [{ value: 'light' }, { value: 'dark' }];
const ACCENT_OPTIONS = ['blue', 'alert', 'orange'].map(value => ({ value }));
function parseControls(text) {
  const controls = [];
  const start = text.indexOf('controls:');
  if (start < 0) return controls;
  const open = text.indexOf('[', start);
  let depth = 0, end = -1, inStr = null;
  for (let k = open; k < text.length; k++) {
    const ch = text[k];
    if (inStr) { if (ch === '\\') { k++; continue; } if (ch === inStr) inStr = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') { depth--; if (depth === 0) { end = k; break; } }
  }
  if (end < 0) return controls;
  const body = text.slice(open, end + 1);
  // 顶层对象切分：只看 depth 0 的 { }
  let depth2 = 0, inStr2 = null, buf = '';
  const items = [];
  for (let k = 0; k < body.length; k++) {
    const ch = body[k];
    if (inStr2) { buf += ch; if (ch === '\\') { buf += body[++k] || ''; continue; } if (ch === inStr2) inStr2 = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inStr2 = ch; buf += ch; continue; }
    if (ch === '{') { if (depth2 === 0) buf = ''; depth2++; buf += ch; continue; }
    if (ch === '}') { depth2--; buf += ch; if (depth2 === 0) items.push(buf); continue; }
    if (depth2 === 0) continue;
    buf += ch;
  }
  for (const item of items) {
    const key = item.match(/key:\s*"([^"]+)"/)?.[1] || item.match(/key:\s*'([^']+)'/)?.[1];
    if (!key) continue;
    const c = {
      key,
      label: item.match(/label:\s*"([^"]+)"/)?.[1] || item.match(/label:\s*'([^']+)'/)?.[1] || key,
      type: item.match(/type:\s*"([^"]+)"/)?.[1] || item.match(/type:\s*'([^']+)'/)?.[1] || 'text',
    };
    const mn = item.match(/min:\s*(-?\d+(?:\.\d+)?)/), mx = item.match(/max:\s*(-?\d+(?:\.\d+)?)/), st = item.match(/step:\s*(-?\d+(?:\.\d+)?)/);
    if (mn) c.min = Number(mn[1]);
    if (mx) c.max = Number(mx[1]);
    if (st) c.step = Number(st[1]);
    const inlineOpts = item.match(/options:\s*\[([\s\S]*?)\]/);
    if (inlineOpts) {
      const vals = [...inlineOpts[1].matchAll(/value:\s*"([^"]*)"|value:\s*'([^']*)'/g)].map(m => m[1] ?? m[2]);
      if (vals.length) c.options = vals;
    } else if (/options:\s*THEME_OPTIONS/.test(item)) c.options = THEME_OPTIONS.map(o => o.value);
    else if (/options:\s*ACCENT_OPTIONS/.test(item)) c.options = ACCENT_OPTIONS.map(o => o.value);
    controls.push(c);
  }
  return controls;
}
function parseDefaults(text) {
  const defaults = {};
  const block = extractObject(text, 'defaults:');
  if (!block) return defaults;
  for (const m of block.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*(.+?)(?=,\s*\n?\s*[A-Za-z_$][\w$]*\s*:|$)/g)) {
    const v = literalToValue(m[2]);
    if (v !== undefined) defaults[m[1]] = v;
  }
  return defaults;
}

const effects = [];
for (const file of files) {
  const src = await readText(file);
  const idMatch = src.match(/export const (\w+)Def\b/);
  if (!idMatch) continue;
  const defObj = extractObject(src, 'export const ' + idMatch[1] + 'Def');
  if (!defObj) continue;
  // 卡片自己的 id 写在 def 里，比变量名可靠（例如 terminal3DDef 的 id 是 terminal-3d）。
  const selfId = defObj.match(/id:\s*"([^"]+)"/)?.[1];
  const id = selfId || idMatch[1].replace(/Def$/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  const selfName = defObj.match(/name:\s*"([^"]+)"/)?.[1] || '';
  const selfDesc = defObj.match(/description:\s*"([^"]+)"/)?.[1] || '';
  effects.push({
    id, name: selfName, description: selfDesc,
    defaults: parseDefaults(defObj),
    controls: parseControls(defObj),
    source: path.relative(REPO, file),
  });
}

/* 社区扩展卡 */
const communityDir = path.join(REPO, 'motion-playground', 'src', 'merged', 'community');
try {
  for (const e of await fs.readdir(communityDir)) {
    if (!/\.tsx$/.test(e)) continue;
    const src = await readText(path.join(communityDir, e));
    const idMatch = src.match(/export const (\w+)Def\b/);
    if (!idMatch) continue;
    const defObj = extractObject(src, 'export const ' + idMatch[1] + 'Def');
    if (!defObj) continue;
    const selfId = defObj.match(/id:\s*"([^"]+)"/)?.[1];
    const id = selfId || idMatch[1].replace(/Def$/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    if (effects.some(x => x.id === id)) continue;
    effects.push({
      id,
      name: defObj.match(/name:\s*"([^"]+)"/)?.[1] || '',
      description: defObj.match(/description:\s*"([^"]+)"/)?.[1] || '',
      defaults: parseDefaults(defObj),
      controls: parseControls(defObj),
      source: path.relative(REPO, path.join(communityDir, e)),
    });
  }
} catch {}

/* 统一参数（commonParameters），与 agent-workflow-core.mjs 一致 */
const commonParameters = [
  { key: 'theme', type: 'select', options: [{ value: 'dark' }, { value: 'light' }] },
  { key: 'offsetX', type: 'number' }, { key: 'offsetY', type: 'number' }, { key: 'dimAt', type: 'number' },
  { key: 'scale', type: 'positive-number' }, { key: 'speed', type: 'positive-number' },
  { key: 'breath', type: 'toggle' }, { key: 'dimMode', type: 'select', options: ['both', 'fade', 'shrink'].map(value => ({ value })) },
];

const scenes = [];
for (const g of catalog.groups) {
  const isBasic = /^B[1-4]$/.test(g.id);
  // 引擎按帧算时长：(round(end*60) - round(start*60))/60。目录里的 start/end 只保留 4 位小数，
  // 直接用 end-start 会差 3e-5，超过引擎 1e-6 的容差而被拒，所以必须按帧换算。
  const firstFrame = Math.round(g.start * 60);
  const lastFrame = Math.round(g.end * 60);
  const duration = (lastFrame - firstFrame) / 60;
  const fields = isBasic ? basicFields[g.id] : (allowedFields[g.id] || []);
  // 原生模板是一条连续时间轴：同一时间段里重叠的单元，字段都会被要求填写。
  // 这里把「选了这个场景后必须填的全部字段」算出来，网页才能提前告诉用户还差多少。
  const overlapIds = catalog.groups.filter(x => x.start < g.end - 1e-4 && x.end > g.start + 1e-4).map(x => x.id);
  const requiredAll = new Set();
  const mediaAll = new Set();
  for (const oid of overlapIds) {
    const og = catalog.groups.find(x => x.id === oid);
    for (const fid of (og.fields || [])) requiredAll.add(fid);
    for (const m of (og.media || [])) mediaAll.add(m);
  }
  scenes.push({
    id: g.id, name: g.purpose, duration,
    startFrame: firstFrame, endFrame: lastFrame,
    fields,
    defaultProject: defaultProjectFor(g.id, duration),
    fieldCount: fields.length,
    overlaps: overlapIds,
    requiredFieldsAll: [...requiredAll],
    requiredExtras: [...requiredAll].filter(f => !fields.some(x => x.field === f)),
    needsMedia: mediaAll.size > 0,
    mediaPorts: [...mediaAll],
  });
}

const payload = { generatedFrom: 'github source', scenes, effects, commonParameters };
await fs.writeFile(path.join(here, 'original-contract.json'), JSON.stringify(payload, null, 2));

console.log('场景', scenes.length, '｜动效卡', effects.length);
console.log('场景时长：');
for (const s of scenes) console.log(' ', s.id.padEnd(4), String(s.duration).padEnd(10), s.fields.length + ' 字段');
console.log('动效卡参数：');
for (const e of effects) console.log(' ', e.id.padEnd(20), Object.keys(e.defaults).length + ' 默认 /', e.controls.length + ' 控制');
