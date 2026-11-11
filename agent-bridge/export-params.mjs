/* 从原版目录导出 26 张动效卡的准确参数契约，供网页对齐。 */
import fs from 'node:fs/promises';

const connectionPath = process.argv[2];
if (!connectionPath) { console.error('需要连接文件路径'); process.exit(2); }
const c = JSON.parse(await fs.readFile(connectionPath, 'utf8'));
const res = await fetch(c.baseUrl + '/api/agent/catalog', { headers: { 'X-Gongzi-Agent-Token': c.token } });
const cat = await res.json();
const overlays = (cat.resources || []).filter(r => r.scope === 'overlay');
const out = {};
for (const e of overlays) {
  out[e.id] = {
    name: e.name,
    description: e.description || '',
    params: (e.parameters || []).map(p => ({
      key: p.key,
      label: p.label || p.key,
      type: p.type || 'text',
      required: !!p.required,
      default: p.default,
      min: p.min, max: p.max, step: p.step,
      enum: Array.isArray(p.options) ? p.options.map(o => (typeof o === 'string' ? o : o.value)) : undefined,
    })),
  };
}
await fs.writeFile(new URL('./original-params.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('卡数', Object.keys(out).length);
for (const [id, v] of Object.entries(out)) console.log(id, '→', v.params.map(p => p.key).join(','));
