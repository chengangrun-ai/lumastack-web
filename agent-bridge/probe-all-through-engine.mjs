/* 逐个场景试 prepare：确认 27 组场景都能被开源引擎接受。
   字段按规范自动填短文本，只为验证链路，不代表最终文案。 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const TEMPLATE = process.argv[2] || 'C:\\rea-work\\motion-extracted';
const PY = process.argv[3] || 'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python312\\python.exe';
const OUT = process.argv[4] || 'C:\\rea-work\\probe-scenes';

const contract = JSON.parse(await fs.readFile(new URL('./original-contract.json', import.meta.url), 'utf8'));
const schema = JSON.parse(await fs.readFile(path.join(TEMPLATE, 'core', 'content.schema.json'), 'utf8'));
const byId = new Map(schema.fields.map(f => [f.id, f]));

function run(argv) {
  return new Promise(resolve => {
    const p = spawn(PY, argv, { cwd: TEMPLATE, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('exit', code => resolve({ code, err }));
  });
}

const results = [];
for (const scene of contract.scenes) {
  const duration = scene.duration;
  const brief = {
    mode: 'user-media', language: 'zh', layout: 'landscape',
    duration, title: '验证 ' + scene.id, presenterLabel: '',
    scenes: [{ id: scene.id, title: '验证', duration }],
    content: {}, basic: undefined,
    media: { presenter: { mode: 'none' }, voice: { mode: 'none' }, music: { mode: 'none' } },
    soundEffects: 'native', captions: [],
  };
  if (/^B[1-4]$/.test(scene.id)) {
    brief.basic = {
      keyword: '验证', explanation: '自动填充用于链路验证',
      heading: '验证标题', points: ['要点一', '要点二', '要点三'],
      left: '左', right: '右', conclusion: '结论', summary: '总结', action: '行动', label: '验证',
    };
  } else {
    // 时间是连续轴：重叠场景的字段也要填。用契约算出的 requiredFieldsAll，和网页侧同一份数据。
    const all = scene.requiredFieldsAll && scene.requiredFieldsAll.length ? scene.requiredFieldsAll : scene.fields.map(f => f.field);
    for (const fid of all) {
      const spec = byId.get(fid);
      if (!spec) continue;
      const limit = spec.maxChars;
      let v = '验';
      if (/numeric/i.test(spec.format || '')) v = '01';
      brief.content[fid] = v.slice(0, Math.max(1, limit));
    }
  }
  const dir = path.join(OUT, scene.id);
  await fs.rm(dir, { recursive: true, force: true });
  const briefFile = path.join(dir, 'brief.json');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(briefFile, JSON.stringify(brief, null, 2), 'utf8');
  const r = await run(['adapter.py', 'prepare', '--input', briefFile, '--out', path.join(dir, 'instance')]);
  results.push({ id: scene.id, ok: r.code === 0, err: r.code === 0 ? '' : r.err.split('\n').filter(Boolean).slice(-1)[0] });
  process.stdout.write(scene.id + (r.code === 0 ? ' ok' : ' FAIL: ' + (results.at(-1).err || '').slice(0, 120)) + '\n');
}
const ok = results.filter(r => r.ok).length;
console.log('\n通过 ' + ok + ' / ' + results.length);
for (const r of results.filter(x => !x.ok)) console.log(' 失败', r.id, r.err);
