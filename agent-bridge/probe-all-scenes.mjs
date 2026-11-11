/* 逐个场景探原版校验：弄清哪些场景能直接进工程、哪些要走别的入口。 */
import fs from 'node:fs/promises';

const connectionPath = process.argv[2];
const relay = process.argv[3] || null;
const c = JSON.parse(await fs.readFile(connectionPath, 'utf8'));
const url = (relay || c.baseUrl) + '/api/agent/validate';

const kit = await (await fetch(c.baseUrl + '/api/agent/kit', { headers: { 'X-Gongzi-Agent-Token': c.token } })).json();
const base = kit.example;

const ids = JSON.parse(await fs.readFile(new URL('./original-scenes.json', import.meta.url), 'utf8')).map(s => s.id);
const ok = [], bad = [];
for (const id of ids) {
  const p = structuredClone(base);
  p.name = 'probe-' + id;
  p.scenes[0].sceneId = id;
  p.scenes[0].name = 'probe';
  p.scenes[0].duration = 8;
  p.scenes[0].project.duration = 8;
  p.scenes[0].project.scenes = [{ id, title: 'probe' }];
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: p }) });
    const j = await r.json();
    if (j.ok) ok.push(id); else bad.push(id + ' → ' + (j.error || r.status));
  } catch (e) { bad.push(id + ' → 请求失败 ' + e.message); }
}
console.log('可用（' + ok.length + '）:', ok.join(', '));
console.log('不可用（' + bad.length + '）:');
for (const b of bad) console.log('  ' + b);
