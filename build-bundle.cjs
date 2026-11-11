/* 把离线契约写进网页数据包：场景时长、字段、动效卡参数，全部来自 GitHub 源码解析结果。
   网页因此不需要启动桌面软件就能知道每个场景和每张卡该填什么。 */
const fs = require('fs');
const path = require('path');
const root = __dirname;

const contract = JSON.parse(fs.readFileSync(path.join(root, 'agent-bridge', 'original-contract.json'), 'utf8'));
const dataDir = path.join(root, 'public', 'data');
const read = name => JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));

const catalog = read('native-catalog.json');
const groups = catalog.groups.map(g => {
  const c = contract.scenes.find(s => s.id === g.id);
  return {
    id: g.id,
    purpose: g.purpose,
    displayName: c ? c.name : g.purpose,
    duration: c ? c.duration : Number((g.end - g.start).toFixed(6)),
    fieldCount: c ? c.fields.length : (g.fields || []).length,
    mediaCount: (g.media || []).length,
    fields: c ? c.fields : [],
  };
});

// 动效卡参数：原版 defaults 与 controls，作为网页侧参数面板与导出翻译的唯一依据。
const effects = {};
for (const e of contract.effects) {
  effects[e.id] = {
    name: e.name,
    description: e.description,
    defaults: e.defaults,
    controls: e.controls,
    source: e.source,
  };
}

const sceneList = contract.scenes.map(s => ({
  id: s.id, name: s.name, duration: s.duration,
  fields: s.fields, defaultProject: s.defaultProject,
  // 出片就绪判定要用：需要哪些媒体、重叠场景还要补哪些字段。
  mediaPorts: s.mediaPorts || [],
  requiredExtras: s.requiredExtras || [],
  requiredFieldsAll: s.requiredFieldsAll || [],
  overlaps: s.overlaps || [],
  startFrame: s.startFrame, endFrame: s.endFrame,
}));

const data = {
  version: '1.1.0',
  product: '叠光 LumaStack',
  source: {
    overlayStudio: 'e35e1aff9dae3b3addc21f68f3bcd51f95bdc1a8 2026-10-17',
    motion385712: '9dfbe7d7c6a6d4aa03f6f8e2f2285e631099faae 2026-10-19',
    motionTemplate: '0.2.7-open-beta MIT',
    officialSite: 'motiongit.com 更新于 2026-10-30 共 25 个版本',
    reaEvidence: 'ev_60d2a81da7ccf6c75966427dd7bd529210939a8a6f20944488e2053d94080493',
    githubAccount: 'chengangrun-ai',
    originalRepo: 'gongzi-video-studio 080a44e9 2026-10-30',
    contractFrom: 'agent-bridge/build-contract-from-source.mjs 直接解析 GitHub 源码',
  },
  cardCount: Object.keys(effects).length,
  showcaseCount: 6,
  nativeGroupCount: groups.length,
  nativeGroups: groups,
  nativeSceneList: sceneList,
  effects,
  commonParameters: contract.commonParameters,
  nativeMeta: {
    nativeSourceUnits: catalog.nativeSourceUnits,
    newBasicGroups: catalog.newBasicGroups,
    coverageComplete: catalog.coverageComplete,
    mediaPorts: catalog.mediaPorts,
  },
  showcase: read('showcase-metadata.json').map(s => ({
    id: s.id, kind: s.kind, name: s.name, englishName: s.englishName, category: s.category,
    description: s.description, duration: s.duration, poster: s.poster,
    defaults: s.defaults, controls: s.controls,
  })),
  demoOverlay: read('demo-overlay.json'),
  defaultProject: read('default-project.json'),
  resourceNames: read('resource-names.json'),
};
const out = '/* 叠光离线数据包。契约由 agent-bridge/build-contract-from-source.mjs 从 GitHub 源码生成。 */\nwindow.LumaData = ' + JSON.stringify(data) + ';\n';
fs.writeFileSync(path.join(root, 'assets', 'bundle.js'), out, 'utf8');
console.log('bundle.js', Buffer.byteLength(out), 'bytes ｜ 场景', groups.length, '｜ 动效卡', Object.keys(effects).length);
