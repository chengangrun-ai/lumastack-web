/* 导出原版 27 组场景的完整可编辑契约：时长、参数、默认工程。
   网页侧照此建场景，才能通过原版校验并出片。 */
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const connectionPath = process.argv[2];
if (!connectionPath) { console.error('需要连接文件路径'); process.exit(2); }
const c = JSON.parse(await fs.readFile(connectionPath, 'utf8'));
const cat = await (await fetch(c.baseUrl + '/api/agent/catalog', { headers: { 'X-Gongzi-Agent-Token': c.token } })).json();
const scenes = (cat.resources || []).filter(r => r.scope === 'scene');
const out = scenes.map(s => ({
  id: s.id,
  name: s.name,
  duration: s.duration,
  canMixedExport: s.canMixedExport,
  description: s.description || '',
  fields: (s.parameters || []).map(p => ({
    key: p.key, label: p.label, value: p.value, maxLength: p.maxLength, originalKey: p.originalKey,
  })),
  defaultProject: s.defaultProject,
}));
await fs.writeFile(path.join(here, 'original-scenes.json'), JSON.stringify(out, null, 2));
console.log('场景数', out.length);
for (const s of out) console.log(' ', s.id.padEnd(4), String(s.duration).padEnd(8), s.fields.length + ' 字段', '|', s.name);
