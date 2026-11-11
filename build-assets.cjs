/* 扫描 vendor/ 下两个开源仓库的全部素材，生成可浏览清单。
   纯静态：清单写进 assets/assets-bundle.js，网页直接读，不需要后端。 */
const fs = require('fs');
const path = require('path');
const root = __dirname;
const vendor = path.join(root, 'vendor');

const PREVIEW = /\.(png|jpe?g|gif|webp|svg|mp4|webm|mp3|woff2?|ttf|otf|html|css|js|mjs|json|py|md|txt|srt|tsx?|yaml|yml|motion|lock|schema)$/i;
const IMG = /\.(png|jpe?g|gif|webp|svg)$/i;
const VIDEO = /\.(mp4|webm)$/i;
const AUDIO = /\.(mp3|wav|ogg)$/i;
const FONT = /\.(woff2?|ttf|otf)$/i;
const TEXT = /\.(md|txt|json|js|mjs|ts|tsx|css|html|py|srt|yaml|yml|gitignore|command|bat|lock|schema)$/i;
const PACKAGE = /\.(motion|zip)$/i;

const REPOS = [
  { id: 'overlay-studio', label: 'Overlay Studio', url: 'https://github.com/jeszhou/overlay-studio', commit: 'e35e1aff9dae3b3addc21f68f3bcd51f95bdc1a8', date: '2026-10-17', license: '自定义免费使用协议' },
  { id: 'motion-385712', label: 'MotionGit 385712', url: 'https://github.com/motiontemplates/385712', commit: '9dfbe7d7c6a6d4aa03f6f8e2f2285e631099faae', date: '2026-10-19', license: 'MIT' },
];

function kindOf(name) {
  if (IMG.test(name)) return 'image';
  if (VIDEO.test(name)) return 'video';
  if (AUDIO.test(name)) return 'audio';
  if (FONT.test(name)) return 'font';
  if (PACKAGE.test(name)) return 'package';
  if (TEXT.test(name)) return 'text';
  return 'other';
}
function groupOf(rel) {
  const p = rel.replace(/\\/g, '/');
  if (p.includes('sfx-default') || p.includes('/sfx/')) return '音效';
  if (p.includes('/fonts/') || p.includes('/font')) return '字体';
  if (p.includes('frames-') || p.includes('/brand/')) return '品牌帧序列';
  if (p.includes('downloads/') && p.endsWith('.motion')) return '模板包';
  if (p.includes('/scenes/') || p.includes('/core/')) return '模板源码';
  if (p.includes('操作指南图') || p.includes('/docs/') || p.includes('/assets/')) return '文档与图片';
  if (p.includes('/effects/') || p.includes('/src/')) return '动效卡源码';
  if (p.includes('demo') || p.includes('示例')) return '示例编排';
  return '其他';
}

const items = [];
const repoStats = {};
for (const repo of REPOS) {
  const dir = path.join(vendor, repo.id);
  if (!fs.existsSync(dir)) throw new Error('缺仓库目录 ' + dir);
  let count = 0, bytes = 0;
  const walk = d => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) { walk(full); continue; }
      const st = fs.statSync(full);
      const rel = path.relative(dir, full).replace(/\\/g, '/');
      count++; bytes += st.size;
      items.push({
        id: repo.id + ':' + rel,
        repo: repo.id,
        repoLabel: repo.label,
        path: rel,
        name: path.basename(rel),
        dir: path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel),
        bytes: st.size,
        kind: kindOf(ent.name),
        group: groupOf(rel),
        url: './vendor/' + repo.id + '/' + rel.split('/').map(encodeURIComponent).join('/'),
        preview: PREVIEW.test(ent.name),
      });
    }
  };
  walk(dir);
  repoStats[repo.id] = { count, bytes };
}

const groups = [...new Set(items.map(i => i.group))].sort();
const kinds = [...new Set(items.map(i => i.kind))].sort();
const byRepo = {};
const byKind = {};
const byGroup = {};
for (const i of items) {
  byRepo[i.repo] = (byRepo[i.repo] || 0) + 1;
  byKind[i.kind] = (byKind[i.kind] || 0) + 1;
  byGroup[i.group] = (byGroup[i.group] || 0) + 1;
}
const data = {
  generatedAt: new Date().toISOString(),
  repos: REPOS.map(r => Object.assign({}, r, repoStats[r.id])),
  total: items.length,
  totalBytes: items.reduce((a, i) => a + i.bytes, 0),
  groups, kinds, byRepo, byKind, byGroup, items,
};
const out = '/* 两仓全部素材清单，由 build-assets.cjs 生成。 */\nwindow.LumaAssets = ' + JSON.stringify(data) + ';\n';
fs.writeFileSync(path.join(root, 'assets', 'assets-bundle.js'), out, 'utf8');
console.log('assets-bundle.js', Buffer.byteLength(out), 'bytes');
console.log('total', data.total, 'bytes', data.totalBytes);
console.log('byRepo', JSON.stringify(byRepo));
console.log('byKind', JSON.stringify(byKind));
console.log('byGroup', JSON.stringify(byGroup));
