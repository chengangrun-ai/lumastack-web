/* 逐个场景试探原版校验规则：找出多场景工程的正确时长写法。 */
import fs from 'node:fs/promises';

const connectionPath = process.argv[2];
const base = process.argv[3] || null;
const c = JSON.parse(await fs.readFile(connectionPath, 'utf8'));
const url = (base || c.baseUrl) + '/api/agent/validate';

const kitRes = await fetch(c.baseUrl + '/api/agent/kit', { headers: { 'X-Gongzi-Agent-Token': c.token } });
const kit = await kitRes.json();
const sample = kit.example;
console.log('示例工程 scenes:', sample.scenes.map(s => `${s.sceneId}@${s.duration}`).join(', '));
console.log('示例内层 project.duration:', sample.scenes[0].project.duration);
console.log('示例 scenes[0].project.scenes:', JSON.stringify(sample.scenes[0].project.scenes));

async function tryValidate(label, project) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project }) });
  const j = await r.json().catch(() => ({}));
  console.log(`${label}: status=${r.status} ok=${j.ok} frames=${j.frames ?? '-'} err=${j.error || '-'}`);
  return j;
}

// 1. 原样示例
await tryValidate('原样示例', sample);

// 2. 单场景，内外时长一致
const one = structuredClone(sample);
one.name = 'single';
await tryValidate('单场景不改', one);

// 3. 两个场景，各自内外一致
const two = structuredClone(sample);
two.name = 'two';
const s0 = structuredClone(sample.scenes[0]);
const s1 = structuredClone(sample.scenes[0]);
s1.id = 'scene-1';
s1.sceneId = 'B2';
s1.name = '三点清单讲述';
s1.duration = 10;
s1.project.duration = 10;
s1.project.scenes = [{ id: 'B2', title: '三点清单讲述' }];
two.scenes = [s0, s1];
await tryValidate('两场景各8/10秒', two);

// 4. 两场景 + 覆盖整个时长的动效
const three = structuredClone(two);
three.overlays = [{ id: 'c1', kind: 'ring-metric', start: 1, end: 18, params: { value: 60, max: 100, position: 'center', accent: 'blue' } }];
await tryValidate('两场景+覆盖全时长动效', three);

// 5. 原版场景 S05（非 B 系列）
const s05 = structuredClone(two);
s05.scenes[1].sceneId = 'S05';
s05.scenes[1].name = '文件分层闪光确认';
await tryValidate('第二场景换成 S05', s05);
