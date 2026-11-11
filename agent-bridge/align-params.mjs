/* 按原版参数契约改写 cards.js 的 defaults 与 controls，
   让网页产出的工程能被原版校验和出片接受。绘制逻辑保持不变。 */
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const cardsPath = path.join(here, '..', 'assets', 'cards.js');
const contract = JSON.parse(await fs.readFile(path.join(here, 'original-params.json'), 'utf8'));

// 原版没有默认值的参数，按类型给一个安全初值，避免校验缺字段。
const fallback = p => {
  if (p.default !== undefined && p.default !== null) return p.default;
  if (p.type === 'toggle') return false;
  if (p.type === 'range') return p.min !== undefined ? p.min : 0;
  if (p.type === 'select') return p.enum && p.enum.length ? p.enum[0] : '';
  return '';
};

let src = await fs.readFile(cardsPath, 'utf8');
const report = [];
for (const [id, spec] of Object.entries(contract)) {
  const defaultsObj = {};
  for (const p of spec.params) defaultsObj[p.key] = fallback(p);
  const controls = spec.params.map(p => {
    const base = { key: p.key, label: p.label, type: p.type === 'range' ? 'range' : p.type };
    if (p.type === 'range') { base.min = p.min ?? 0; base.max = p.max ?? 100; base.step = p.step ?? 1; }
    if (p.type === 'select' && p.enum) base.options = p.enum.map(v => ({ label: String(v || '跟随强调色'), value: String(v) }));
    return base;
  });

  // 定位该卡的 def(R, 'id', ... 段，替换其中的 defaults 与 controls 两个字面量。
  const startIdx = src.indexOf(`def(R, '${id}',`);
  if (startIdx < 0) { report.push(`${id}: 未找到`); continue; }
  const nextIdx = src.indexOf("def(R, '", startIdx + 10);
  const endIdx = nextIdx < 0 ? src.length : nextIdx;
  let chunk = src.slice(startIdx, endIdx);

  // defaults 是这一段的第一个 { ... }，controls 是第一个 [ ... ]
  const dStart = chunk.indexOf('{', chunk.indexOf(',', chunk.indexOf("'" + id + "'")));
  // 用括号配对找 defaults 结束
  const matchBrace = (text, open) => {
    let depth = 0, inStr = null, i = open;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (inStr) { if (ch === '\\') { i++; continue; } if (ch === inStr) inStr = null; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return i; }
    }
    return -1;
  };
  const dBraceEnd = matchBrace(chunk, dStart);
  if (dBraceEnd < 0) { report.push(`${id}: defaults 括号不配对`); continue; }
  const afterDefaults = chunk.slice(dBraceEnd + 1);
  const cOpenRel = afterDefaults.indexOf('[');
  const cOpen = dBraceEnd + 1 + cOpenRel;
  const cEnd = matchBrace(chunk, cOpen);
  if (cOpen < 0 || cEnd < 0) { report.push(`${id}: controls 括号不配对`); continue; }

  const defaultsText = JSON.stringify(defaultsObj);
  const controlsText = JSON.stringify(controls);
  chunk = chunk.slice(0, dStart) + defaultsText + chunk.slice(dBraceEnd + 1, cOpen) + controlsText + chunk.slice(cEnd + 1);
  src = src.slice(0, startIdx) + chunk + src.slice(endIdx);
  report.push(`${id}: ${spec.params.length} 参数`);
}

await fs.writeFile(cardsPath, src);
console.log(report.join('\n'));
