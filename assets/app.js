/* 叠光 LumaStack · 网页版工作台
   来源：jeszhou/overlay-studio 最新版 + motiontemplates/385712 最新版 + 本机公子视频屋改造版
   工作台界面沿用改造版 .ms-app 类名与布局（260px 侧栏 / 主画布 / 288px 参数栏 / 亮暗双主题）
   纯静态前端：无服务端、无外部依赖、数据存本机浏览器 */
(function () {
  'use strict';

  /* ══════════ 0. 小工具 ══════════ */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, Number(v) || 0));
  const uid = p => p + '-' + Math.random().toString(36).slice(2, 10);
  const fmt = t => { const m = Math.floor(t / 60), s = Math.floor(t % 60), d = Math.floor((t % 1) * 10); return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + d; };
  const fsize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
  const deep = o => structuredClone(o);
  const D = window.LumaData || {};
  const CARDS = window.CardRenderers || {};
  const GROUPS = window.CardGroups || [];
  const SHOWCASE = window.ShowcaseRenderers || {};
  /* 扩展示例和动效卡是同一套接口（name/group/duration/defaults/controls/draw），
     有些示例在 CARDS 里没有同名条目，导致「加进工程」用不了。
     这里把缺的补进 CARDS，让 6 个示例都能真正进工程。
     已有的不覆盖——CARDS 里那份是主版本。 */
  for (const [key, def] of Object.entries(SHOWCASE)) {
    const kind = key.replace(/^showcase:/, '');
    if (!CARDS[kind] && def && typeof def.draw === 'function') {
      CARDS[kind] = Object.assign({}, def, { showcase: true });
    }
  }
  const NATIVE = window.NativeRenderers || {};
  const HELPER = window.CardHelpers || {};
  const ACCENT = '#339cff';
  const ORANGE = '#ff6a45';
  const W = 1920, H = 1080, FPS = 60;
  const SFX_FILES = ['chime', 'click', 'ding', 'glitch', 'hit-soft', 'impact', 'pop-cluster', 'pop-light', 'pop', 'rise', 'shutter', 'sparkle', 'type', 'whoosh-soft', 'whoosh'];
  const SFX_LABEL = { chime: '清脆提示', click: '点击', ding: '叮', glitch: '故障', 'hit-soft': '轻击', impact: '重击', 'pop-cluster': '连弹', 'pop-light': '轻弹', pop: '弹出', rise: '上升', shutter: '快门', sparkle: '闪亮', type: '打字', 'whoosh-soft': '轻扫', whoosh: '呼啸' };
  const KIND_SFX = { 'chapter-bar': 'click', 'pin-board': 'pop', 'caption-track': 'type', 'stat-proof': 'ding', 'ring-metric': 'rise', odometer: 'type', 'rank-bars': 'chime', 'growth-curve': 'rise', 'versus-card': 'whoosh-soft', 'quote-lockup': 'impact', 'punch-pill': 'pop-cluster', 'step-timeline': 'click', checklist: 'ding', 'term-card': 'pop-light', 'ui-callout': 'shutter', 'blur-text': 'whoosh', 'type-shift': 'type', 'entity-chips': 'sparkle', 'focus-card': 'shutter', 'terminal-3d': 'glitch', constellation: 'sparkle', 'flow-timeline': 'rise', 'marker-highlight': 'hit-soft', 'neon-trace': 'glitch', 'particle-burst': 'impact', 'stamp-slam': 'impact' };

  /* ══════════ 1. 状态 ══════════ */
  const S = {
    tab: 'make', subTab: 'cards', time: 2.4, playing: false, sel: null,
    theme: localStorage.getItem('lumaTheme') || 'light',
    useDemoMedia: localStorage.getItem('lumaUseDemo') === '1',
    // 安全区参考线开关：纯预览辅助，默认关，记住用户上次选没选
    showGuides: localStorage.getItem('lumaGuides') === '1',
    // 人物占位开关：没导入口播视频时画个人形，提醒别把卡放到脸上
    showPerson: localStorage.getItem('lumaPerson') === '1',
    // 时间轴横向缩放（1~8 倍）。窄屏挤在一起时放大看细节，只看不改时间。
    tlZoom: Math.min(8, Math.max(1, Number(localStorage.getItem('lumaTlZoom') || 1))),
    renderQuality: Number(localStorage.getItem('lumaQuality') || 80),
    project: null, history: [], future: [],
    notice: '', error: '', libQuery: '',
    inspectorOpen: false, lintIgnored: {}, lintOpen: true, showAllFields: false, staleNotice: false,
    // 最近一次参数改动的字段与时间，用来把连续输入合并成一步撤销。
    lastPatchKey: null, lastPatchAt: 0,
    audioOn: true, lastSfx: {},
    showcaseId: null, showcaseParams: {}, showcasePlaying: false, showcaseTime: 0,
    exportOpen: false, exportBusy: false, exportMsg: '', exportUrl: '',
    assetFilter: 'all', assetRepo: 'all', assetGroup: 'all', assetLimit: 60, searchTimer: null,
  };
  let raf = 0, prevTs = null, saveTimer = 0, audioEl = null;

  /* ══════════ 2. 数据模型（与原版 gongzi-merged 兼容）══════════ */
  function sceneDef(id) { return NATIVE[id] || null; }
  function cardDef(kind) { return CARDS[kind] || null; }
  function showDef(id) { return SHOWCASE[id] || (D.showcase || []).find(x => x.id === id) || null; }
  const ASSET_PAGE_SIZE = 60;
  // 场景的权威时长与默认工程以原版目录为准；网页渲染器里的时长只是兜底。
  function groupMeta(id) { return ((D.nativeGroups || []).find(g => g.id === id)) || null; }
  function sceneDuration(id) { const g = groupMeta(id); return (g && Number.isFinite(g.duration) && g.duration > 0) ? g.duration : 0; }
  function sceneDefaultProject(id) {
    const m = ((D.nativeSceneList || []).find(s => s.id === id)) || null;
    return m && m.defaultProject ? deep(m.defaultProject) : null;
  }
  // 场景的可改字段：取自原版契约（字段是 JSON 指针，如 /basic/points/0）。
  function sceneControls(id) {
    const m = ((D.nativeSceneList || []).find(s => s.id === id)) || null;
    if (!m || !m.fields) return [];
    return m.fields.map(f => {
      const ptr = f.key.startsWith('/') ? f.key : '/' + f.key;
      const tail = ptr.split('/').slice(1).join('.');
      const mine = SCENE_WEB_KEYS[tail] || tail;
      const type = /points\.\d+$/.test(tail) || /text\d+$/.test(tail) ? 'text' : 'text';
      return { key: mine, label: f.label || mine, type, maxLength: f.maxLength };
    });
  }
  // 网页侧场景字段名 → 原版指针。指针直接从契约来，这里只做命名对应。
  const SCENE_WEB_KEYS = {
    'basic.keyword': 'keyword', 'basic.explanation': 'explanation',
    'basic.heading': 'heading', 'basic.points': 'points',
    'basic.left': 'left', 'basic.right': 'right', 'basic.conclusion': 'conclusion',
    'basic.summary': 'summary', 'basic.action': 'action',
  };
  function makeScene(id, params) {
    const def = sceneDef(id) || {};
    const real = sceneDuration(id);
    return {
      id: uid('scene'), sceneId: id,
      name: (groupMeta(id) || {}).displayName || def.name || ('场景 ' + id),
      duration: real || def.duration || 8,
      params: Object.assign(deep(def.defaults || {}), params || {}),
    };
  }
  function makeCard(kind, start, end, params) {
    const def = cardDef(kind) || {};
    const dur = def.duration || 5;
    return { id: uid('fx'), kind, start: start == null ? 0 : start, end: end == null ? start + dur : end, params: Object.assign(deep(def.defaults || {}), params || {}) };
  }
  function exampleProject() {
    const p = { format: 'luma-merged', version: 1, name: '我的第一支叠光视频', settings: { width: W, height: H, fps: FPS }, scenes: [], overlays: [], assets: [] };
    const b1 = makeScene('B1', { keyword: '叠光', explanation: '把字幕变成动效层\n改一个字不用重做整条视频' });
    const b2 = makeScene('B2', { heading: '三步出片', points: '挑卡片 · 对时间 · 导透明层' });
    p.scenes.push(b1, b2);
    p.overlays.push(makeCard('ring-metric', 1, 7, { value: 86, title: '两套能力，一起使用' }));
    p.overlays.push(makeCard('caption-track', 8, 17, { lines: '原片一帧不压\n叠上透明动效层' }));
    p.overlays.push(makeCard('quote-lockup', 17, 23, { text: '你说了算' }));
    return p;
  }
  function layoutScenes(p) { let t = 0; return p.scenes.map(s => { const o = Object.assign({}, s, { start: t, end: t + s.duration }); t = o.end; return o; }); }
  function duration(p) { return Math.max(layoutScenes(p).reduce((a, s) => Math.max(a, s.end), 0), ...p.overlays.map(c => c.end), 0) || 1; }
  function findSel(p) {
    if (!S.sel) return null;
    if (S.sel.type === 'scene') return p.scenes.find(x => x.id === S.sel.id) || null;
    return p.overlays.find(x => x.id === S.sel.id) || null;
  }
  /* 原版 gongzi-merged 工程：动效层可在网页编辑，场景原样保留。
     导出时写回原格式，不回退到网页格式，避免在桌面软件里丢内容。 */
  function validateOriginalProject(raw) {
    const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
    if (raw.version !== 1) throw new Error('原版工程版本不是 1');
    if (!Array.isArray(raw.scenes) || !Array.isArray(raw.overlays) || !Array.isArray(raw.assets)) throw new Error('原版工程缺少场景、动效或素材');
    if (!object(raw.settings) || raw.settings.width !== W || raw.settings.height !== H || raw.settings.fps !== FPS) throw new Error('原版工程不是 1920×1080、60 帧');
    if (raw.scenes.length > 30 || raw.overlays.length > 1000) throw new Error('原版工程超过场景或动效数量上限');
    if (raw.overlays.some(c => !object(c) || !cardDef(c.kind))) {
      const unknown = [...new Set(raw.overlays.filter(c => object(c) && !cardDef(c.kind)).map(c => c.kind))];
      throw new Error('原版工程含有网页尚未接入的动效：' + unknown.join('、') + '。为避免丢内容，请先在原软件打开。');
    }
    const copy = deep(raw);
    copy.__origin = 'gongzi-merged';
    return copy;
  }
  function isOriginal() { return !!S.project && S.project.__origin === 'gongzi-merged'; }

  function validateProject(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('不是叠光工程文件');
    if (raw.format === 'gongzi-merged') return validateOriginalProject(raw);
    if (raw.format !== 'luma-merged') throw new Error('不是叠光工程文件');
    if (raw.version !== 1 || !Array.isArray(raw.scenes) || !Array.isArray(raw.overlays) || !Array.isArray(raw.assets)) throw new Error('工程版本或场景、动效、素材格式不正确');
    if (!raw.settings || raw.settings.width !== W || raw.settings.height !== H || raw.settings.fps !== FPS) throw new Error('当前网页只支持 1920×1080、60 帧的工程');
    if (raw.scenes.length > 30 || raw.overlays.length > 1000) throw new Error('工程超过当前网页的场景或动效数量上限');
    const ids = new Set();
    const checkId = id => { if (typeof id !== 'string' || !id || ids.has(id)) throw new Error('工程存在空白或重复的片段编号'); ids.add(id); };
    const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
    for (const s of raw.scenes) {
      if (!object(s)) throw new Error('场景格式不正确');
      checkId(s.id);
      if (!sceneDef(s.sceneId)) throw new Error('场景尚未接入：' + String(s.sceneId));
      if (!Number.isFinite(s.duration) || s.duration <= 0 || s.duration > 600 || !object(s.params)) throw new Error('场景时长或参数不正确');
    }
    for (const c of raw.overlays) {
      if (!object(c)) throw new Error('动效格式不正确');
      checkId(c.id);
      if (!cardDef(c.kind)) throw new Error('动效尚未接入：' + String(c.kind));
      if (!Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < 0 || c.end <= c.start || c.end > 600 || !object(c.params)) throw new Error('动效时间或参数不正确');
    }
    if (raw.assets.some(a => !object(a) || typeof a.name !== 'string')) throw new Error('素材信息不正确');
    // 验证后保留原有编号、时长、参数及扩展信息，不能静默改写用户工程。
    return deep(raw);
  }

  /* 原版工程的导出：严格保持原格式与场景原样，只写回动效层。 */
  function serializeProject() {
    if (!isOriginal()) return S.project;
    const copy = deep(S.project);
    delete copy.__origin;
    return copy;
  }

  /* ══════════ 3. 存档与历史 ══════════ */
  const KEY = 'lumaProjectV1';
  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) return validateProject(JSON.parse(raw)); } catch (e) { console.warn('存档恢复失败', e); }
    return exampleProject();
  }
  function save() {
    clearTimeout(saveTimer);
    savePending = true;
    saveTimer = setTimeout(flushSave, 350);
  }
  // 真正写盘。防抖会让「改完立刻关页面」丢掉最后一次改动，
  // 所以页面隐藏/卸载时要立刻冲一次。
  let savePending = false;
  function flushSave() {
    clearTimeout(saveTimer);
    if (!savePending) return;
    // 别的标签改过而我们还没处理时，先不写，避免把对方的改动盖掉。
    // 用户点「载入最新」或关掉提示后才恢复自动保存。
    if (S.staleNotice) return;
    savePending = false;
    try { localStorage.setItem(KEY, JSON.stringify(S.project)); lastSaveAt = Date.now(); }
    catch (e) { toast('本机存档写满了，建议导出一份工程 JSON', true); }
  }
  // 记住最近一次真正写盘的时间，用来区分「自己写的」和「别的标签写的」。
  let lastSaveAt = 0;
  function pushHistory() { S.history.push(JSON.stringify(S.project)); if (S.history.length > 60) S.history.shift(); S.future.length = 0; }
  function commit(fn) { pushHistory(); fn(); save(); render(); }
  function undo() { if (!S.history.length) return toast('没有可撤销的操作'); S.future.push(JSON.stringify(S.project)); S.project = JSON.parse(S.history.pop()); S.sel = null; save(); render(); toast('已撤销'); }
  function redo() { if (!S.future.length) return toast('没有可重做的操作'); S.history.push(JSON.stringify(S.project)); S.project = JSON.parse(S.future.pop()); S.sel = null; save(); render(); toast('已重做'); }
  function toast(msg, isErr) { S.error = isErr ? msg : ''; S.notice = isErr ? '' : msg; paintNotices(); if (!isErr) setTimeout(() => { if (S.notice === msg) { S.notice = ''; paintNotices(); } }, 5000); }

  /* ══════════ 4. 画布逐帧渲染（真实绘制，非静态截图）══════════ */
  function stageBg(ctx, t, theme) {
    const dark = theme !== 'light';
    ctx.fillStyle = dark ? '#0b0d12' : '#f2f4f8'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.strokeStyle = dark ? 'rgba(120,160,220,.055)' : 'rgba(40,70,120,.07)'; ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.restore();
    ctx.save();
    const glowX = W * (0.5 + 0.32 * Math.sin(t * 0.18)), glowY = H * 0.45;
    const g = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, 900);
    g.addColorStop(0, dark ? 'rgba(51,156,255,.09)' : 'rgba(51,156,255,.10)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
    ctx.save();
    ctx.fillStyle = dark ? 'rgba(255,255,255,.22)' : 'rgba(20,30,50,.4)';
    ctx.font = '500 26px "Geist Mono","Noto Sans SC",monospace';
    ctx.fillText('叠光  LUMASTACK', 64, 76);
    ctx.textAlign = 'right'; ctx.font = '400 22px "Geist Mono",monospace';
    ctx.fillText(fmt(t) + '  /  1920×1080 · 60fps', W - 64, 76);
    ctx.restore();
    ctx.save(); ctx.strokeStyle = dark ? 'rgba(255,255,255,.10)' : 'rgba(20,30,50,.14)'; ctx.lineWidth = 2;
    ctx.strokeRect(40, 40, W - 80, H - 80); ctx.restore();
  }
  function drawFrame(ctx, t, p, opts) {
    opts = opts || {};
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // 视频画布永远是深色，不受外壳亮暗主题影响（与桌面版一致）
    const themeNow = opts.theme || 'dark';
    // 全局字体：整帧渲染前设一次，卡片里的文字就会用这个字族
    if (HELPER && HELPER.setFont) HELPER.setFont(p && p.font);
    // 透明层只画动效；预览画面才铺背景和科技场景。
    if (!opts.transparent) stageBg(ctx, t, themeNow);
    const env = { W, H, theme: themeNow, accent: opts.accent || ACCENT, orange: ORANGE, helper: HELPER, ink: (p && p.inkColor) || undefined };
    if (opts.nativeOnly) {
      const sid = opts.nativeId; const def = NATIVE[sid];
      if (def) { try { def.draw(ctx, clamp(t, 0, def.duration || 8), Object.assign(deep(def.defaults || {}), opts.params || {}), env); } catch (e) { drawErr(ctx, e); } }
      return;
    }
    if (opts.showcaseOnly) {
      const def = SHOWCASE[opts.showcaseId];
      if (def) { try { def.draw(ctx, clamp(t, 0, def.duration || 6), Object.assign(deep(def.defaults || {}), opts.params || {}), env); } catch (e) { drawErr(ctx, e); } }
      return;
    }
    // 原生场景层
    const scenes = opts.transparent ? [] : layoutScenes(p);
    for (const s of scenes) {
      if (t >= s.start && t < s.end) {
        const def = NATIVE[s.sceneId];
        if (def) { ctx.save(); try { def.draw(ctx, t - s.start, s.params, env); } catch (e) { drawErr(ctx, e); } ctx.restore(); }
      }
    }
    // 动效卡层：按时间排序，后加的画在上面
    const active = p.overlays.filter(c => t >= c.start && t < c.end);
    /* 特效整体大小：所有卡一起放大缩小，围绕画面中心（和原版 fxScale 同一个意思）。
       只缩卡片层，背景和场景不受影响。范围 0.5~1.6，没设就按 1。 */
    const rawFx = Number(p && p.fxScale);
    const fx = (Number.isFinite(rawFx) && rawFx >= 0.2 && rawFx <= 3) ? rawFx : 1;
    if (active.length && fx !== 1) {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale(fx, fx);
      ctx.translate(-W / 2, -H / 2);
    }
    for (const c of active) {
      const def = CARDS[c.kind]; if (!def) continue;
      ctx.save();
      try {
        /* 动画速度：把卡片内的流逝时间乘上倍速（和原版 FxSpeedScope 同一个意思）。
           乘完要夹在卡片时长内——倍速 >1 时动画提前走完，应该停在结束态，
           不能让它跑到 duration 之外画出怪样子。
           注意：工程里没设这个值时必须是 1，不能拿 Number(undefined) 当结果（那是 NaN，
           会把整卡的时间算成 NaN，画面直接坏掉）。 */
        const rawSpeed = Number(p && p.animSpeed);
        const speed = (Number.isFinite(rawSpeed) && rawSpeed > 0) ? rawSpeed : 1;
        const span = c.end - c.start;
        const localT = Math.min((t - c.start) * speed, span);
        /* 落位与偏移（原版每张卡都有）：
           position 决定整体靠上/居中/靠下/靠左/靠右，offsetX/offsetY 是像素微调。
           这是"同屏两张卡别压在一起"的基础——没有它，卡永远画在同一个位置。
           在卡片绘制最外层加一次平移，卡内坐标不用改。 */
        const pr = c.params || {};
        const pos = String(pr.position || pr.side || 'center');
        const offX = Number(pr.offsetX) || 0;
        const offY = Number(pr.offsetY) || 0;
        // 落位换算成整体位移：上下各挪画面高度的 18%，左右各挪宽度的 18%
        const posDX = (pos === 'left' ? -1 : pos === 'right' ? 1 : 0) * W * 0.18;
        const posDY = (pos === 'top' ? -1 : pos === 'bottom' ? 1 : 0) * H * 0.18;
        const needShift = posDX !== 0 || posDY !== 0 || offX !== 0 || offY !== 0;
        if (needShift) { ctx.save(); ctx.translate(posDX + offX, posDY + offY); }
        try {
          def.draw(ctx, localT, { ...c.params, __duration: span }, env);
        } finally {
          if (needShift) ctx.restore();
        }
      } catch (e) { drawErr(ctx, e); }
      ctx.restore();
    }
    if (active.length && fx !== 1) ctx.restore();   // 收掉特效整体大小那层缩放
    // 绑定的图片素材
    for (const a of (opts.transparent ? [] : (p.assets || []))) {
      if (a.kind === 'image' && a.bindStart != null && t >= a.bindStart && t < (a.bindEnd || a.bindStart + 5) && a.url) {
        const im = imgCache[a.url];
        if (im && im.complete && im.naturalWidth) { ctx.save(); ctx.globalAlpha = 0.92; ctx.drawImage(im, W - 620, 180, 520, 300); ctx.restore(); }
      }
    }
  }
  function drawErr(ctx, e) { ctx.save(); ctx.fillStyle = '#ff6a45'; ctx.font = '400 24px sans-serif'; ctx.fillText('渲染提示：' + String(e.message || e).slice(0, 60), 100, H - 100); ctx.restore(); }
  const imgCache = {};
  function cacheImages() { (S.project.assets || []).forEach(a => { if (a.kind === 'image' && a.url && !imgCache[a.url]) { const im = new Image(); im.src = a.url; imgCache[a.url] = im; } }); }

  function playSfx(kind, at) {
    if (!S.audioOn) return;
    const key = kind + '@' + at;
    if (S.lastSfx[key]) return;
    S.lastSfx[key] = true;
    const f = SFX_FILES.includes(S.sfxOverride) ? S.sfxOverride : (KIND_SFX[kind] || 'pop');
    try { const a = new Audio('./public/sfx-default/' + f + '.mp3'); a.volume = 0.5; a.play().catch(() => {}); } catch (e) { /* 浏览器可能阻止自动播放 */ }
  }

  /* ══════════ 5. 体检器（真实规则）══════════ */
  function lint(p) {
    const out = [];
    const dur = duration(p);
    /* 场景本身有多长——判断"卡超出片长"要用这个，不能用 duration()。
       duration() 为了播放会把卡的结束时间也算进总时长，于是卡永远不算超界。
       （原版的 over-duration 规则比的是外部传进来的视频时长，也是同一个道理。） */
    const sceneDur = layoutScenes(p).reduce((a, s) => Math.max(a, s.end), 0);
    p.overlays.forEach((c, i) => {
      const def = CARDS[c.kind] || {};
      /* 默认值可以外部覆盖。差分测试时两边要喂同一份默认值，
         否则"值 === 默认值"的判定指向不同的东西，比出来的差异是假的。
         正常运行时不覆盖，用卡片自己声明的默认值。
         覆盖表里可以直接放 defaults 对象，也可以放含 defaults 的卡定义。 */
      const injected = S.lintDefaults && S.lintDefaults[c.kind];
      const defs = (injected && injected.defaults) || injected || def.defaults || {};
      const id = c.kind + ':' + c.id;
      if (c.end <= c.start) out.push({ id, level: 'error', text: '「' + (def.name || c.kind) + '」结束时间不晚于开始时间' });
      /* 超过片长。阈值照原版：end > duration + 0.5 才算越界（0.5 秒是留给
         出片时最后半秒的容差，不是精确到毫秒的比较）。
         原版比的是外部传进来的视频时长；网页版没有那条视频，就用场景总时长比。 */
      if (sceneDur > 0 && c.end > sceneDur + 0.5) {
        out.push({ id, level: 'error', text: '「' + (def.name || c.kind) + '」到 ' + c.end.toFixed(1) + ' 秒，超过片子本身的 ' + sceneDur.toFixed(1) + ' 秒，出片时后半段看不到' });
      }
      /* 驻留过短（快闪）。阈值和豁免卡型照原版 overlay/lint.ts 的 LINT_DEFAULTS：
         minDwell=2 秒；chapter-bar（常驻章节条）和 caption-track（字幕层）本来就
         可以只出现一瞬，不该报。 */
      const DWELL_EXEMPT = ['chapter-bar', 'caption-track'];
      if (!DWELL_EXEMPT.includes(c.kind) && c.end - c.start < 2) {
        out.push({ id, level: 'warn', text: '「' + (def.name || c.kind) + '」只出现 ' + (c.end - c.start).toFixed(1) + ' 秒，容易看成快闪' });
      }
      /* 占位文案。判据照原版 overlay/lint.ts 的 isDemoCopy：
         参数值必须"等于该控件的默认演示文案"，且这段文字本身像示例
         （含示例词，或中文字符 ≥4 个）。
         原版只报"值和默认值一样"的情况——用户主动改过的文案不算。 */
      const isDemoCopy = s => {
        if (!s) return false;
        const cjk = (String(s).match(/[一-鿿]/g) || []).length;
        if (/示例|占位|可空|这一行|写在这|HERE/.test(s)) return true;
        return cjk >= 4;
      };
      /* 我的卡的默认值本身就是演示文案（"来自 1,204 份问卷"这种），
         所以判据要和原版一样：值等于默认值就是没改过的示例。
         原版用原版特效的默认值，我用我的卡的默认值——默认值来源不同，
         但"等于默认值 = 用户没改 = 示例文案"这个语义是一致的。 */
      for (const [k, v] of Object.entries(c.params || {})) {
        const d = defs[k];
        if (typeof v === 'string' && v !== '' && v === d && isDemoCopy(v)) {
          out.push({ id, level: 'error', text: '「' + (def.name || c.kind) + '」的 ' + k + ' 还留着示例文案「' + String(v).slice(0, 18) + '」，不用就清成空字符串' });
          break;
        }
      }
      /* 精确小数百分比：口播里取整更顺（"16.2%" → "不到 17%"）。判据同原版。 */
      for (const [k, v] of Object.entries(c.params || {})) {
        if (typeof v === 'string' && /\d+\.\d+\s*%/.test(v)) {
          out.push({ id, level: 'warn', text: '「' + (def.name || c.kind) + '」的 ' + k + ' 含精确小数「' + ((v.match(/\d+\.\d+\s*%/) || [''])[0]) + '」，口播里取整更顺' });
          break;
        }
      }
      /* 要吃口播视频的卡没给素材。
         照原版：这类卡在预览里能看到人（走真实的视频窗），
         但出片时只在填了 camSrc 才把人烤进透明层，不填就是个空框。
         预览和成片不一致又不提示，是最容易白导一次的坑。
         原版只有 focus-card 吃 camSrc。 */
      if (c.kind === 'focus-card' && !(c.params || {}).camSrc) {
        out.push({ id, level: 'warn', text: '「' + (def.name || c.kind) + '」没填「口播视频」——预览里看得到人，出片会是个空框' });
      }
      if (c.start < 0) out.push({ id, level: 'error', text: '「' + (def.name || c.kind) + '」开始时间为负' });
    });
    /* 字幕卡提醒：原片可能已经烧了字幕，动效层再加就重复了。判据同原版。 */
    const cap = p.overlays.find(c => c.kind === 'caption-track');
    if (cap) out.push({ id: 'caption-track:' + cap.id, level: 'warn', text: '工程里有字幕卡「' + cap.id + '」——先确认原片没有烧录字幕，有就删掉这张' });
    /* 同屏叠卡。判据照原版 overlay/lint.ts：
       - 时间重叠超过 0.5 秒
       - 两张卡落位相同（position 或 side 相等），且都不是空
       - offsetX 和 offsetY 的差都小于 90px（= 几乎没错开）
       三样都满足才是真压在一起。
       我原来按 group 判断，会把"同组但分了左右"的卡也报出来，是误报。 */
    const MIN_OFFSET_GAP = 90;
    for (let i = 0; i < p.overlays.length; i++) {
      for (let j = i + 1; j < p.overlays.length; j++) {
        const a = p.overlays[i], b = p.overlays[j];
        const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
        if (overlap <= 0.5) continue;
        const posA = String((a.params || {}).position ?? (a.params || {}).side ?? '');
        const posB = String((b.params || {}).position ?? (b.params || {}).side ?? '');
        // 没有落位参数的卡是全屏/常驻层，不参与叠卡检查
        if (!posA || !posB || posA !== posB) continue;
        const gapY = Math.abs(Number((a.params || {}).offsetY ?? 0) - Number((b.params || {}).offsetY ?? 0));
        const gapX = Math.abs(Number((a.params || {}).offsetX ?? 0) - Number((b.params || {}).offsetX ?? 0));
        if (gapY < MIN_OFFSET_GAP && gapX < MIN_OFFSET_GAP) {
          // cardId 记"后出现的那张"，和原版一致
          const later = a.start <= b.start ? b : a;
          out.push({ id: 'overlap:' + later.id, level: 'warn', text: '「' + a.id + '」和「' + b.id + '」同屏同落位（' + posA + '），偏移几乎没差开，会叠在一起' });
        }
      }
    }
    /* 卡内逐条动作的时刻。判据照原版 overlay/lint.ts 的 actionTimes：
       - times 参数里的每个数字都算一个动作点（相对卡起点）
       - 四张"一卡多行"的卡各有自己的节奏参数：
         terminal-3d 用 __span（按卡时长平分每一行）
         checklist / entity-chips / focus-card 用 stepMs（每条间隔毫秒）
       - at 是起始偏移
       算错这一条，"长时间没动作"就会误报——一张多行卡明明在逐条点亮。 */
    const SEQ_SPECS = {
      'terminal-3d': [{ step: '__span', list: 'lines', sep: '|' }],
      'checklist': [{ step: 'stepMs', list: 'items', sep: '|' }],
      'entity-chips': [{ step: 'stepMs', list: 'chips' }],
      'focus-card': [{ step: 'stepMs', list: 'items', sep: '|' }],
    };
    const actionTimes = c => {
      const res = [];
      const pr = c.params || {};
      if (typeof pr.times === 'string') {
        pr.times.split(/[|,\s]+/).map(x => Number(x)).filter(n => Number.isFinite(n) && n >= 0)
          .forEach(n => res.push(c.start + n));
      }
      for (const spec of SEQ_SPECS[c.kind] || []) {
        const n = typeof pr[spec.list] === 'string'
          ? pr[spec.list].split(spec.sep || '\n').map(x => x.trim()).filter(Boolean).length : 0;
        if (n < 1) continue;
        const at = spec.at ? Number(pr[spec.at]) || 0 : 0;
        const stepSec = spec.step === '__span'
          ? (c.end - c.start) / Math.max(n, 1)
          : (Number(pr[spec.step]) || 0) / 1000;
        if (!Number.isFinite(stepSec) || stepSec <= 0) { res.push(c.start + at); continue; }
        for (let i = 0; i < n; i++) res.push(c.start + at + i * stepSec);
      }
      return res.filter(v => v >= c.start - 0.01 && v <= c.end + 0.01);
    };
    if (p.overlays.length) {
      /* 原版的时间点集合：每张卡的 start + 卡内动作时刻，
         最后只追加"全局最大的结束时刻"。
         注意不是每张卡的 end 都要放进去 —— 一张卡结束、下一张还没开始，
         中间那段不算空档（画面里那张卡还在，只是没有新动作）。
         只在"卡之间完全没东西"的时候才报。 */
      const times = p.overlays.flatMap(c => [c.start, ...actionTimes(c)]).sort((a, b) => a - b);
      times.push(Math.max(...p.overlays.map(c => c.end)));
      for (let i = 1; i < times.length; i++) {
        const gap = times[i] - times[i - 1];
        if (gap > 10) {
          /* 保留两位。只留一位会把 21.48 记成 21.5，和原版对不上，
             差分时就变成一堆假差异。 */
          out.push({ id: 'gap:' + times[i - 1].toFixed(2), level: 'warn', text: '第 ' + fmt(times[i - 1]) + ' 起有 ' + gap.toFixed(1) + ' 秒没有动效，画面可能空着' });
        }
      }
    }
    return out.filter(x => !S.lintIgnored[x.id]);
  }

  /* ══════════ 6. SRT 语义编排（本地规则引擎，真生成工程）══════════ */
  /* SRT 字幕解析。
     结构照原版 overlay/srt.ts：
     - 先按空行切块，块里找第一行含 "-->" 的当时间戳行
     - 正文 = 时间戳行之后的所有非空行，用空格连起来
     - 时间戳用 toSec 的宽松规则：小时不限位数，毫秒按原样除以 1000
       （原版是 Number(毫秒)/1000，不补零——补零会把 1 位毫秒放大 10 倍）
     - 坏块直接跳过，不报错

     与原版唯一的差别：正文里的 HTML 标签和 ASS 样式覆盖会被去掉。
     原因是画布显示不了 <i>、{\an8} 这种标记，留着用户看到一堆乱码。
     这个差别只影响文本内容，不影响时间轴。 */
  function parseSrt(text) {
    const toSec = t => {
      const m = String(t).trim().match(/^(\d+):(\d+):(\d+)[,.](\d+)$/);
      if (!m) return NaN;
      return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
    };
    // 去掉 HTML 标签和 ASS/SSA 样式覆盖；空白只收尾不折叠（全角空格要保住）
    const clean = s => String(s).replace(/<\/?[a-zA-Z][^>]*>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
    const out = [];
    const blocks = String(text).replace(/\r/g, '').split(/\n\s*\n/);
    for (const block of blocks) {
      const rows = block.split('\n').filter(r => r.trim());
      const ti = rows.findIndex(r => r.includes('-->'));
      if (ti === -1) continue;
      const parts = rows[ti].split('-->');
      const start = toSec(parts[0]);
      const end = toSec(parts[1]);
      // 正文从时间戳行之后取。原版也是这样——正文里出现 "-->" 不该把整条丢掉。
      const body = clean(rows.slice(ti + 1).join(' '));
      if (!Number.isFinite(start) || !Number.isFinite(end) || !body) continue;
      out.push({ start, end, text: body });
    }
    /* 按开始时间排序。字幕文件的顺序不一定可信——有的工具导出时会乱、
       有的是人工拼过的。不排序的话时间轴上会出现乱跳的卡，用户还以为是自己弄错了。
       原版 parseSrt 也做了这一步。 */
    return out.sort((a, b) => a.start - b.start);
  }
  /* 按句子内容挑动效卡。纯本地规则，不联网、不花钱、立刻能用。
     原则：只挑卡型，不改原文、不改时间——文字永远是用户的原话。
     挑不出来就用 blur-text（通用文字进场），保证每句都有卡。 */
  const CARD_RULES = [
    // 顺序即优先级：越具体的规则放前面
    { card: 'stat-proof', test: /(\d+(\.\d+)?%|百分之[一二三四五六七八九十百]|超过\s*\d|\d+(\.\d+)?\s*倍|增长\s*了?\s*\d|翻[了]?\s*[一二三四五六七八九十百\d]|[提升增长下降][高了]?\s*[一二三四五六七八九十百\d]+成|提升\s*了?\s*\d)/, label: '数字证据' },
    { card: 'odometer', test: /(\d{2,}|\d+(万|千|百|亿))/, label: '大数字' },
    { card: 'step-timeline', test: /(第一[步个]|第二[步个]|第三[步个]|首先|其次|然后|最后|接下来)/, label: '步骤' },
    { card: 'checklist', test: /(要点|清单|检查|注意|务必|记得|别忘)/, label: '清单' },
    { card: 'versus-card', test: /(对比|相比|而不是|区别|vs\.?|VS\b|一边.*一边)/, label: '对比' },
    { card: 'quote-lockup', test: /(「|」|“|”|所谓|有句话|记住这句)/, label: '引用' },
    { card: 'quote-cite', test: /(说过|名言|引用|出自)/, label: '出处引用' },
    { card: 'term-card', test: /(什么(是|叫)|指的是|定义为|概念|专业术语)/, label: '概念解释' },
    { card: 'growth-curve', test: /(增长|上升|提升|涨幅|下滑|下降|趋势)/, label: '趋势' },
    { card: 'rank-bars', test: /(排名|第一|最好|最高|最强|榜首|TOP\s*\d)/i, label: '排名' },
    { card: 'entity-chips', test: /(团队|公司|产品|平台|作者|嘉宾|主理人)/, label: '人物或主体' },
    { card: 'pin-board', test: /(关键|核心|重点|记住|结论是)/, label: '重点' },
    { card: 'chapter-bar', test: /^(第[一二三四五六七八九十]+[章节部分]|Part\s*\d)/i, label: '章节' },
  ];
  function pickCardFor(text) {
    const s = String(text || '');
    for (const r of CARD_RULES) {
      if (r.test.test(s) && CARDS[r.card]) return { card: r.card, label: r.label };
    }
    return { card: 'blur-text', label: '通用文字' };
  }

  function srtToProject(text, base) {
    const rows = parseSrt(text);
    if (!rows.length) throw new Error('没有从字幕里读出时间轴');
    const p = deep(base || exampleProject());
    if (rows.some(r => !r.text || r.start < 0 || r.end <= r.start || r.end > 600)) throw new Error('字幕包含空文字或不正确的时间，请检查后重试');
    if (rows.length > 1000) throw new Error('字幕超过当前支持的 1000 句');
    if (!CARDS['blur-text']) throw new Error('文字动效尚未载入');
    p.name = '字幕逐句导入 · ' + rows.length + ' 句';
    // 按内容挑卡型，但只挑卡、不改原文也不改时间。
    const picks = [];
    p.overlays = rows.map(r => {
      const pick = pickCardFor(r.text);
      const def = CARDS[pick.card] || CARDS['blur-text'];
      const defaults = deep(def.defaults || {});
      // 把原句塞进这张卡最像"正文"的那个字段，其余保持默认。
      const fields = (def.controls || []).filter(c => (c.type || 'text') === 'text');
      const textKey = ['text', 'quote', 'title', 'heading', 'label', 'content']
        .find(k => fields.some(c => c.key === k)) || (fields[0] && fields[0].key);
      if (textKey) defaults[textKey] = r.text;
      /* 卡片的默认值里带示例内容（"Overlay layer"、"让 AI 现场发挥"、"来自 1,204 份问卷"）。
         用户导入的是自己的一句话，其他字段本来就没有他的内容，
         留着会让人以为是自己写的。所以除原文那个字段外，其余内容字段一律清空。
         只有纯格式类字段（单位、前后缀）保留——那些不是"内容"。 */
      const KEEP_AS_FORMAT = /^(unit|suffix|prefix|separator|symbol|accent|theme|position|glass|size|weight|align)$/i;
      for (const c of fields) {
        if (c.key === textKey) continue;
        if (KEEP_AS_FORMAT.test(c.key)) continue;
        defaults[c.key] = '';
      }
      // 数字类参数：尽量从原文里取，取不到归零（避免显示别人的数据）。
      // 注意不要按控件的 max 截断——"提升 300%" 里的 300 不该被压成 100。
      // 阿拉伯数字优先；没有的话再认"三倍""五成"这类中文数字。
      const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 百: 100, 千: 1000 };
      let numVal = null;
      const numMatch = /(-?\d+(?:\.\d+)?)/.exec(r.text);
      if (numMatch) numVal = Number(numMatch[1]);
      else {
        const cn = /([零一二两三四五六七八九十百千])\s*(倍|成)/.exec(r.text);
        if (cn) numVal = CN_NUM[cn[1]] != null ? (cn[2] === '成' ? CN_NUM[cn[1]] * 10 : CN_NUM[cn[1]]) : null;
      }
      for (const c of (def.controls || [])) {
        if (c.type !== 'range' && c.type !== 'number') continue;
        if (numVal != null && Number.isFinite(numVal)) {
          defaults[c.key] = numVal;                // 原样用原文里的数，不截断
        } else {
          defaults[c.key] = c.min != null ? c.min : 0;
        }
      }
      picks.push({ card: pick.card, label: pick.label, textKey: textKey || null });
      return makeCard(pick.card, r.start, r.end, defaults);
    });
    return Object.assign(p, { _picks: picks });
  }

  /* ══════════ 7. 导出（真文件，非假按钮）══════════ */
  function download(blob, name) {
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }
  function exportJSON() {
    const data = serializeProject();
    const name = (S.project.name || '叠光工程') + (isOriginal() ? '-原版工程.json' : '.json');
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
    toast(isOriginal() ? '已按原版 gongzi-merged 格式导出，可直接回桌面软件打开' : '工程 JSON 已下载');
  }
  function exportFrame() { const c = $('#stage'); c.toBlob(b => { download(b, '叠光-' + fmt(S.time).replace(':', '-') + '.png'); toast('当前帧 PNG 已下载'); }, 'image/png'); }
  function crc32(buf) {
    let c, table = crc32.t;
    if (!table) { table = crc32.t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) {
    const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
    files.forEach((f, i) => {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0, true); lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true);
      local.set(name, 30); parts.push(local, data);
      const cen = new Uint8Array(46 + name.length), cv = new DataView(cen.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); cen.set(name, 46);
      central.push(cen); offset += local.length + data.length;
    });
    const cenSize = central.reduce((a, c) => a + c.length, 0);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cenSize, true); ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }
  async function exportFrames() {
    if (S.exportBusy) return;
    const snapshot = deep(S.project), total = Math.round(duration(snapshot) * FPS);
    // 当前打包方式将全部图片留在内存中，明确限制而不是静默截短视频。
    if (total > 1200) { S.exportMsg = '透明帧序列在浏览器里打包，最多 20 秒；更长的片子请用「完整成片」交本机出片服务。'; paintExport(); toast(S.exportMsg, true); return; }
    S.exportBusy = true; S.exportMsg = '正在逐帧渲染 0 / ' + total; paintExport();
    try {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
      const files = [];
      for (let i = 0; i < total; i++) {
        drawFrame(ctx, i / FPS, snapshot, { transparent: true });
        const blob = await new Promise(res => c.toBlob(res, 'image/png'));
        if (!blob) throw new Error('浏览器未能生成图片');
        files.push({ name: 'frame_' + String(i).padStart(5, '0') + '.png', data: new Uint8Array(await blob.arrayBuffer()) });
        if (i % 10 === 0 || i === total - 1) { S.exportMsg = '正在逐帧渲染 ' + (i + 1) + ' / ' + total; paintExport(); await new Promise(r => setTimeout(r, 0)); }
      }
      download(zipStore(files), '叠光-透明动效层-' + total + '帧.zip');
      S.exportMsg = '已生成 ' + total + ' 帧透明动效层 PNG'; toast(S.exportMsg);
    } catch (error) { S.exportMsg = '导出失败：' + error.message; toast(S.exportMsg, true); }
    finally { S.exportBusy = false; paintExport(); }
  }
  /* 透明 MOV（ProRes 4444）：帧还是在网页里逐帧画，
     画完打包成不压缩 ZIP 交给本机服务编码成带透明通道的 MOV。
     用同一批像素，所以 PNG 和 MOV 的画面必然一致。 */
  async function exportProRes() {
    if (S.exportBusy) return;
    const cfg = localConfig();
    if (!cfg || !cfg.native) { openLocalDialog(); return; }
    const snapshot = deep(S.project), total = Math.round(duration(snapshot) * FPS);
    if (total > 1200) {
      S.exportMsg = '透明 MOV 也走浏览器逐帧渲染，最多 20 秒；更长的片子请先用「完整成片」或分段导。';
      paintExport(); toast(S.exportMsg, true); return;
    }
    S.exportBusy = true; S.exportMsg = '正在逐帧渲染 0 / ' + total; paintExport();
    try {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      const files = [];
      for (let i = 0; i < total; i++) {
        drawFrame(ctx, i / FPS, snapshot, { transparent: true });
        const blob = await new Promise(res => c.toBlob(res, 'image/png'));
        if (!blob) throw new Error('浏览器未能生成图片');
        files.push({ name: 'frame_' + String(i + 1).padStart(6, '0') + '.png', data: new Uint8Array(await blob.arrayBuffer()) });
        if (i % 10 === 0 || i === total - 1) {
          S.exportMsg = '正在逐帧渲染 ' + (i + 1) + ' / ' + total;
          paintExport(); await new Promise(r => setTimeout(r, 0));
        }
      }
      S.exportMsg = '正在交给本机编码成 ProRes 4444（' + total + ' 帧，要比渲染久一些）';
      paintExport();
      const body = zipStore(files);
      const res = await fetch(cfg.native.replace(/\/$/, '') + '/api/prores?fps=' + FPS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body,
      }).catch(e => { throw new Error(friendlyNetError(e, cfg.native)); });
      const info = await res.json();
      if (!info.ok) throw new Error(info.error || '编码失败');
      S.exportMsg = '透明 MOV 已生成（' + info.frames + ' 帧 · ' + (info.bytes / 1048576).toFixed(1) + ' MB），点下面下载';
      S.exportUrl = cfg.native.replace(/\/$/, '') + info.url;
      paintExport();
      toast('透明 MOV 已生成');
    } catch (e) {
      S.exportMsg = '透明 MOV 没成功：' + (e.message || e);
      toast(S.exportMsg, true);
    } finally { S.exportBusy = false; paintExport(); }
  }

  async function exportWebM() {
    if (S.exportBusy || !window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return toast('这个浏览器不支持画布录制，请用 Chrome 或 Edge', true);
    const c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
    const stream = c.captureStream(FPS);
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
    if (!mime) return toast('这个浏览器没有可用的 WebM 编码器', true);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12000000 });
    const chunks = []; rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => { download(new Blob(chunks, { type: 'video/webm' }), '叠光-预览.webm'); S.exportBusy = false; S.exportMsg = '预览 WebM 已下载'; toast(S.exportMsg); paintExport(); };
    S.exportBusy = true; S.exportMsg = '正在录制预览视频…'; paintExport();
    const dur = Math.min(duration(S.project), 60), frames = Math.round(dur * FPS);
    rec.start();
    let last = performance.now();
    for (let i = 0; i < frames; i++) {
      drawFrame(ctx, i / FPS, S.project, {});
      const now = performance.now(), wait = 1000 / FPS - (now - last);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      last = performance.now();
      if (i % 30 === 0) { S.exportMsg = '录制中 ' + fmt(i / FPS) + ' / ' + fmt(dur); paintExport(); }
    }
    rec.stop();
  }

  /* ══════════ 8. 主题 ══════════ */
  function isDark() { return S.theme === 'dark' || (S.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches); }
  function appTheme() { return isDark() ? 'dark' : 'light'; }
  function applyTheme() { const app = $('#appRoot'); const dark = isDark(); if (app) { app.classList.toggle('dark', dark); app.setAttribute('data-theme', dark ? 'dark' : 'light'); } document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.theme === 'system') { applyTheme(); render(); } });

  /* ══════════ 9. DOM 骨架 ══════════ */
  const NAV = [
    { id: 'make', label: '制作', icon: 'make' },
    { id: 'templates', label: '模板库', icon: 'plus' },
    { id: 'media', label: '素材', icon: 'media' },
    { id: 'audio', label: '音效', icon: 'arrow' },
    { id: 'showcase', label: '官方扩展示例', icon: 'flow' },
    { id: 'flow', label: '使用流程', icon: 'search' },
    { id: 'settings', label: '设置', icon: 'settings' },
  ];
  const ICON = {
    settings: 'M8 3h4l1 3 3 1v4l-3 1-1 3H8l-1-3-3-1V7l3-1z M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
    make: 'M3 4h14v12H3z M3 8h14 M7 4v4 M13 4v4 M8 11l4 2-4 2z',
    media: 'M3 4h14v12H3z M3 13l4-4 4 4 2-2 4 4 M13 7h.01',
    flow: 'M3 3h5v4H3z M12 13h5v4h-5z M5.5 7v8H12 M11 3h6 M11 6h4',
    plus: 'M10 4v12 M4 10h12',
    upload: 'M10 13V3 M6 7l4-4 4 4 M3 13v4h14v-4',
    search: 'M8.5 3a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11 M13 13l4 4',
    save: 'M4 3h11l2 2v12H3V3z M6 3v5h8V3 M6 17v-6h8v6',
    arrow: 'M4 10h12 M11 5l5 5-5 5',
  };
  const svg = (n, sz) => '<svg viewBox="0 0 20 20" width="' + (sz || 16) + '" height="' + (sz || 16) + '" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (ICON[n] || ICON.make) + '"/></svg>';

  function skeleton() {
    return '' +
      '<div class="ms-app" id="appRoot">' +
      '  <aside class="ms-sidebar">' +
      '    <div class="ms-brand"><span class="luma-mark">◈</span><strong>叠光 <span class="luma-en">LumaStack</span></strong></div>' +
      '    <nav class="ms-nav" id="nav">' + NAV.map(n => '<button data-tab="' + n.id + '" class="' + (S.tab === n.id ? 'is-active' : '') + '">' + svg(n.icon) + '<span>' + n.label + '</span></button>').join('') + '</nav>' +
      '    <div class="ms-sidebar-heading"><span>资源库</span><span id="libCount"></span></div>' +
      '    <div class="ms-library-tabs" id="libTabs">' +
      '      <button data-sub="cards" class="' + (S.subTab === 'cards' ? 'is-active' : '') + '">动效卡 <span>' + Object.keys(CARDS).length + '</span></button>' +
      '      <button data-sub="native" class="' + (S.subTab === 'native' ? 'is-active' : '') + '">科技场景 <span>' + (D.nativeGroups || []).length + '</span></button>' +
      '    </div>' +
      '    <label class="ms-search">' + svg('search') + '<input id="libSearch" placeholder="搜索卡片或场景" value="' + esc(S.libQuery) + '"></label>' +
      '    <div class="ms-library-scroll" id="libList"></div>' +
      '    <div class="ms-sidebar-bottom"><span id="saveHint">本机自动保存</span><button data-act="home" title="回到介绍页">介绍页</button></div>' +
      '  </aside>' +
      '  <div class="ms-workspace">' +
      '    <header class="ms-header">' +
      '      <div class="ms-project-title"><input id="projName" value="" aria-label="工程名称"><span id="projMeta"></span></div>' +
      '      <div class="ms-header-actions">' +
      '        <button data-act="undo" title="撤销 Ctrl+Z">撤销</button>' +
      '        <button data-act="redo" title="重做 Ctrl+Y">重做</button>' +
      '        <button data-act="import" title="导入工程 / 字幕">导入</button>' +
      '        <button data-act="save" title="导出工程 JSON">保存工程</button>' +
      '        <button data-act="export" class="ms-primary" title="导出成片或帧序列">导出</button>' +
      '        <button data-act="theme" id="themeBtn" title="切换亮暗主题">◐</button>' +
      '      </div>' +
      '    </header>' +
      '    <div class="ms-notices" id="notices"></div>' +
      '    <div id="pageHost" style="display:flex;flex:1;min-height:0;flex-direction:column"></div>' +
      '  </div>' +
      '</div>' +
      '<input type="file" id="fileImport" hidden accept=".json,.srt,.txt">' +
      '<input type="file" id="fileAsset" hidden multiple accept="image/*,video/*,audio/*,.ttf,.otf,.woff2">' +
      '<div id="modalHost"></div>';
  }

  /* ══════════ 10. 各页面 ══════════ */
  function pageMake() {
    const p = S.project, dur = duration(p), scenes = layoutScenes(p);
    const issues = lint(p);
    return '' +
      '<div class="ms-editor ' + (S.inspectorOpen ? '' : 'is-inspector-hidden') + '" id="editor">' +
      '  <div class="ms-center">' +
      '    <div class="ms-preview-heading"><strong>画布预览</strong><div><button class="ms-guide-toggle' + (S.showPerson ? ' is-on' : '') + '" data-act="togglePerson" title="没导入口播视频时画个人形，提醒别把卡放到脸上；只在预览显示，不进成片">人物占位</button><button class="ms-guide-toggle' + (S.showGuides ? ' is-on' : '') + '" data-act="toggleGuides" title="只在预览显示，不进成片">安全区参考线</button><span class="ms-format-badge">1920 × 1080 · 60fps · 透明动效层</span></div></div>' +
      '    <div class="ms-preview-area"><div class="ms-stage-viewport" id="stageViewport"><canvas id="stage" width="1920" height="1080"></canvas>' +
      // 人物占位：没导入口播视频时，画个人形提醒别把卡放到脸上。纯预览，不进成片
      (S.showPerson ? '<div class="luma-person"><div class="luma-person-body"><span class="luma-person-tag">人物安全区</span></div></div>' : '') +
      // 安全区参考线：只在预览画，不进成片，也不动工程数据
      (S.showGuides ? '<div class="luma-guide luma-guide-safe"></div><div class="luma-guide luma-guide-slot luma-guide-slot-left"></div><div class="luma-guide luma-guide-slot luma-guide-slot-right"></div>' : '') +
      '</div></div>' +
      '    <div class="ms-player">' +
      '      <button class="ms-play" data-act="play" aria-label="播放或暂停">' + (S.playing ? '<span class="ms-pause-icon"></span>' : '<span class="ms-play-icon"></span>') + '</button>' +
      '      <span class="ms-time" id="timeLabel">' + fmt(S.time) + ' <i>/ ' + fmt(dur) + '</i></span>' +
      '      <input type="range" id="seek" min="0" max="' + dur + '" step="0.0167" value="' + S.time + '" style="flex:1" aria-label="播放位置">' +
      '      <button data-act="framePng" title="下载当前帧">存当前帧</button>' +
      '      <span class="ms-player-hint">空格播放 · Ctrl+Z 撤销 · Delete 删除</span>' +
      '    </div>' +
      '    <div class="ms-timeline">' +
      '      <div class="ms-timeline-heading"><strong>时间轴 <span>' + scenes.length + ' 个场景 · ' + p.overlays.length + ' 张动效卡 · 共 ' + fmt(dur) + '</span></strong>' +
      '        <div><button data-act="addScene">＋ 加场景</button><button data-act="tabTemplates">＋ 加动效卡</button><button data-act="lint">' + (issues.length ? '体检 ' + issues.length + ' 条' : '体检通过') + '</button>' +
      '<span class="ms-tl-zoom"><button data-act="tlZoomOut" title="缩小时间轴">−</button><button data-act="tlZoomReset" title="回到 1 倍">' + (Number(S.tlZoom || 1) === 1 ? '1×' : Number(S.tlZoom) + '×') + '</button><button data-act="tlZoomIn" title="放大时间轴">＋</button></span></div></div>' +
      '      <div class="ms-scrubber"><span>场景</span><div class="ms-track-clips" id="sceneTrack" style="min-width:' + (Number(S.tlZoom || 1) * 100) + '%">' +
      (scenes.length ? scenes.map(s => '<button class="ms-clip ' + (S.sel && S.sel.id === s.id ? 'is-selected' : '') + '" data-sel="scene:' + s.id + '" title="' + esc(s.name) + '"><span>' + esc(s.name) + '</span><small>' + s.duration.toFixed(1) + 's</small></button>').join('') : '<span class="ms-empty-track">还没有场景，点「加场景」</span>') +
      '      </div></div>' +
      '      <div class="ms-track"><span class="ms-track-label">动效层</span>' +
      '        <div class="ms-overlay-track" id="overlayTrack" style="min-width:' + (Number(S.tlZoom || 1) * 100) + '%">' +
      (p.overlays.length ? p.overlays.map(c => {
        const l = (c.start / dur * 100).toFixed(2), w = Math.max(1.2, ((c.end - c.start) / dur * 100)).toFixed(2);
        return '<button class="ms-overlay-clip ' + (S.sel && S.sel.id === c.id ? 'is-selected' : '') + '" style="left:' + l + '%;width:' + w + '%" data-sel="overlay:' + c.id + '" title="' + esc((CARDS[c.kind] || {}).name || c.kind) + '">' + esc((CARDS[c.kind] || {}).name || c.kind) + '</button>';
      }).join('') : '') + '</div></div>' +
      '    </div>' +
      '    <div class="ms-preview-footer"><span id="footerInfo">数据只存在这台电脑的浏览器里</span>' +
      '      <div><button data-act="loadDemo">载入 28 秒示例</button><button data-act="clearAll">清空工程</button><button data-act="inspector">' + (S.inspectorOpen ? '收起参数' : '展开参数') + '</button></div></div>' +
      '  </div>' +
      '  <aside class="ms-inspector" id="inspector">' + inspectorHTML() + '</aside>' +
      '</div>' +
      (S.lintOpen && issues.length ? '<div class="luma-lint" id="lintBox"><div class="luma-lint-head"><strong>编排体检 · ' + issues.length + ' 条</strong><button data-act="lintClose">收起</button></div>' + issues.slice(0, 8).map(i => '<div class="luma-lint-row ' + i.level + '"><span>' + esc(i.text) + '</span><button data-lint-ignore="' + esc(i.id) + '">忽略</button></div>').join('') + '</div>' : '');
  }

  // 场景的出片就绪状态：直接可用 / 还差哪些文字 / 需要哪些媒体。契约里算好的，不猜。
  function sceneReadiness(id) {
    const m = ((D.nativeSceneList || []).find(s => s.id === id)) || null;
    if (!m) return null;
    const mediaCount = (m.mediaPorts || []).length;
    const extras = (m.requiredExtras || []).length;
    if (mediaCount) return { level: 'media', media: m.mediaPorts, extras, text: '需要你提供 ' + mediaCount + ' 个图片或视频素材' };
    if (extras) return { level: 'extras', extras, text: '和同段场景共用画面，还要填 ' + extras + ' 个字段' };
    const own = (m.fields || []).length;
    return { level: 'ready', text: own ? ('可直接出片，填 ' + own + ' 个字段') : '可直接出片' };
  }

  function inspectorHTML() {
    const p = S.project, item = findSel(p);
    const isScene = !!item && S.sel.type === 'scene';
    // 参数面板用原版契约：控件、取值范围、选项都与原版一致，避免出现原版不认的字段。
    const def = !item ? null : (isScene
      ? (() => { const g = groupMeta(item.sceneId); return g ? { name: g.displayName, description: '原版科技场景 · 网页画布显示占位，完整成片由本机开源引擎逐帧渲染真实画面。', controls: sceneControls(item.sceneId), group: '科技场景' } : null; })()
      : effectDef(item.kind));
    let body = '';
    if (!item || !def) {
      body = '<div class="ms-inspector-empty"><span>◇</span><strong>没有选中任何东西</strong><p>点下方时间轴上的场景或动效卡，这里就会出现可以改的参数。改完画布立刻跟着变。</p></div>';
    } else {
      // 有些场景字段很多（S01 有 52 个），全平铺出来用户不知道从哪填。
      // 超过 12 个就默认只显示前 12 个，其余折叠，点一下展开。
      const allControls = def.controls || [];
      const FOLD_AT = 12;
      const folded = allControls.length > FOLD_AT && !S.showAllFields;
      const visible = folded ? allControls.slice(0, FOLD_AT) : allControls;
      const controls = visible.map(ctl => fieldHTML(ctl, item.params[ctl.key]));
      const foldNote = allControls.length > FOLD_AT
        ? (folded
          ? '<button class="ms-wide-button" data-act="showAllFields">还有 ' + (allControls.length - FOLD_AT) + ' 个字段（这个场景共 ' + allControls.length + ' 个），点开全部</button>'
          : '<button class="ms-wide-button" data-act="foldFields">收起多余字段</button>')
        : '';
      body = '<div class="ms-selection-title"><small>' + (isScene ? '科技场景' : '动效卡') + ' · ' + esc((def.group || '场景')) + '</small>' +
        '<h2>' + esc(def.name || item.kind) + '</h2><p>' + esc(def.description || '按下面的字段改内容，画布实时更新。') + '</p>' +
        '<div class="ms-order-actions">' +
        '<button data-act="dup">复制</button><button data-act="moveLeft">前移</button><button data-act="moveRight">后移</button>' +
        '<button data-act="remove" class="ms-danger-text">删除</button></div></div>' +
        '<div class="ms-inspector-scroll">' +
        '<div class="ms-section-label">出现时间</div>' +
        '<div class="ms-time-fields">' + fieldHTML({ key: '__start', label: '开始（秒）', type: 'number', step: 0.1 }, item.start) + fieldHTML({ key: '__end', label: '结束（秒）', type: 'number', step: 0.1 }, item.end) + '</div>' +
        (isScene ? '' : '<div class="ms-field"><span>卡片时长 <b>' + (item.end - item.start).toFixed(1) + ' 秒</b></span><small>拖时间轴或改上面两个数字</small></div>') +
        '<div class="ms-section-label">内容参数 · ' + allControls.length + ' 项' + (folded ? '，已折叠 ' + (allControls.length - FOLD_AT) + ' 项' : '') + '</div>' + controls.join('') + foldNote +
        '<div class="ms-section-label">声音</div>' +
        '<div class="ms-field"><span>出场音效应在音效页挑选</span><button class="ms-wide-button" data-act="tabAudio">去音效页 ' + svg('arrow') + '</button></div>' +
        '</div>';
    }
    return '<div class="ms-inspector-heading"><strong>参数</strong><span>' + (item ? '已选中 1 项' : '未选中') + '</span></div>' + body + '<div class="ms-inspector-bottom">改动会自动存到本机</div>';
  }
  // 原版参数里强调色是 blue/alert/orange 这类名字，色板控件只接受 #rrggbb，先换算。
  const NAMED_COLORS = { blue: '#339cff', alert: '#ff6a45', orange: '#f5c451', pink: '#ff5c8a', teal: '#3fd0c9', violet: '#9a7dff', red: '#ff4d2e' };
  function toHexColor(v) {
    const s = String(v == null ? '' : v).trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s;
    if (/^#[0-9a-f]{3}$/i.test(s)) return '#' + s.slice(1).split('').map(c => c + c).join('');
    const named = NAMED_COLORS[s.toLowerCase()];
    if (named) return named;
    return ACCENT;
  }
  function fieldHTML(ctl, val) {
    const key = ctl.key, type = ctl.type || 'text';
    // 模板包给 S01 这类场景生成的字段标签全都一样（S01 / literal-text / NAME），
    // 52 个一模一样用户没法用。这里补上序号和字数上限，至少能分辨。
    let label = ctl.label || key;
    if (/\/\s*NAME\s*$/i.test(label) && ctl.maxLength) {
      const num = (/(\d+)\s*$/.exec(key) || [])[1];
      label = (num ? '第 ' + Number(num) + ' 段' : label) + '（最多 ' + ctl.maxLength + ' 字）';
    }
    let input;
    if (type === 'select') input = '<select data-field="' + esc(key) + '">' + (ctl.options || []).map(o => '<option value="' + esc(o.value) + '" ' + (String(val) === String(o.value) ? 'selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
    else if (type === 'toggle') input = '<label class="ms-field ms-control-toggle"><span>开启</span><input type="checkbox" data-field="' + esc(key) + '" ' + (val ? 'checked' : '') + '></label>';
    else if (type === 'color') input = '<input type="color" data-field="' + esc(key) + '" value="' + esc(toHexColor(val)) + '">';
    else if (type === 'range' || type === 'number') input = '<div class="ms-field"><span>' + esc(label) + ' <b id="v_' + esc(key) + '">' + esc(val) + '</b></span><input type="range" data-field="' + esc(key) + '" min="' + (ctl.min != null ? ctl.min : 0) + '" max="' + (ctl.max != null ? ctl.max : 100) + '" step="' + (ctl.step != null ? ctl.step : 1) + '" value="' + esc(val) + '"></div>';
    else input = '<input type="text" data-field="' + esc(key) + '" value="' + esc(val == null ? '' : val) + '">';
    if (type === 'toggle' || type === 'range' || type === 'number') return input;
    return '<label class="ms-field"><span>' + esc(label) + '</span>' + input + '</label>';
  }

  function pageTemplates() {
    const q = S.libQuery.trim().toLowerCase();
    const cardIds = Object.keys(CARDS).filter(k => !q || (CARDS[k].name + k + (CARDS[k].group || '')).toLowerCase().includes(q));
    const groups = GROUPS.length ? GROUPS : [{ title: '全部动效卡', ids: cardIds }];
    const groupsHTML = groups.map(g => {
      const ids = (g.ids || []).filter(k => CARDS[k] && cardIds.includes(k));
      if (!ids.length) return '';
      return '<section class="luma-sec"><h2>' + esc(g.title) + ' <span>' + ids.length + ' 张</span></h2><div class="luma-grid">' + ids.map(k => {
        const d = CARDS[k];
        return '<article class="luma-card" data-card="' + esc(k) + '"><div class="luma-thumb"><canvas data-thumb="' + esc(k) + '" width="320" height="180"></canvas></div>' +
          '<div class="luma-card-body"><strong>' + esc(d.name || k) + '</strong><small>' + esc(d.description || (d.controls || []).map(c => c.label).join(' · ').slice(0, 40)) + '</small>' +
          '<span class="luma-tag">' + esc(d.group || '动效') + ' · ' + (d.duration || 5) + 's</span></div>' +
          '<button data-addcard="' + esc(k) + '">加入工程</button></article>';
      }).join('') + '</div></section>';
    }).join('');
    const nGroups = (D.nativeGroups || []).filter(g => !q || (g.id + g.purpose + (g.displayName || '')).toLowerCase().includes(q));
    const nativeHTML = '<section class="luma-sec"><h2>科技场景 · MotionGit 385712 <span>' + nGroups.length + ' 组</span></h2>' +
      '<p class="luma-hint">27 组都是原版场景，都能加入工程。标「可直接出片」的只需填文字；标「需要素材」的必须先绑定你自己的图片或视频——原生场景里嵌了媒体位，网页不会伪造。</p>' +
      '<div class="luma-grid luma-grid-sm">' + nGroups.map(g => {
        const isB = /^B[1-4]$/.test(g.id);
        const label = g.displayName || g.purpose;
        const r = sceneReadiness(g.id);
        const tagClass = r && r.level === 'ready' ? 'luma-tag is-ok' : 'luma-tag is-warn';
        const dur = Number(g.duration) || 0;
        return '<article class="luma-card luma-card-mini"><div class="luma-card-body"><strong>' + esc(g.id) + ' · ' + esc(label) + '</strong>' +
          '<small>' + esc(isB ? '网页里能改字' : '网页预览为占位，开源引擎出真实画面') + '</small>' +
          '<span class="luma-tag">' + dur.toFixed(2) + 's · ' + (g.fieldCount || 0) + ' 个字段</span>' +
          (r ? '<span class="' + tagClass + '">' + esc(r.text) + '</span>' : '') +
          '</div><button data-addscene="' + esc(g.id) + '">加入工程</button></article>';
      }).join('') + '</div></section>';
    return '<div class="luma-page"><div class="luma-page-head"><div><h1>模板库</h1><p>' + Object.keys(CARDS).length + ' 张动效卡 · ' + (D.nativeGroups || []).length + ' 组科技场景 · ' + (D.showcase || []).length + ' 个官方扩展示例，点一下就进工程。</p></div></div>' + groupsHTML + nativeHTML + '</div>';
  }

  function pageMedia() {
    const mine = (S.project.assets || []);
    const AB = window.LumaAssets || { items: [], total: 0, repos: [], groups: [], byKind: {}, byRepo: {} };
    const q = S.libQuery.trim().toLowerCase();
    const repoFilter = S.assetRepo || 'all';
    const groupFilter = S.assetGroup || 'all';
    let rows = AB.items.filter(i => (repoFilter === 'all' || i.repo === repoFilter) && (groupFilter === 'all' || i.group === groupFilter) &&
      (S.assetFilter === 'all' || i.kind === S.assetFilter) &&
      (!q || (i.name + ' ' + i.path + ' ' + i.group).toLowerCase().includes(q)));
    // 默认先给能直接用的素材：图片、视频、音频、字体、模板包；源码文档排后面。
    // 不只在「全部分组」时排——比如点「音效」分组时，README 不该排在 15 个 mp3 前面。
    if (!q) {
      const USABLE = ['image', 'video', 'audio', 'font', 'package'];
      const media = rows.filter(i => USABLE.includes(i.kind));
      const rest = rows.filter(i => !USABLE.includes(i.kind));
      rows = media.concat(rest);
    }
    const shown = rows.slice(0, S.assetLimit || ASSET_PAGE_SIZE);
    const kinds = [['all', '全部 ' + AB.total], ['image', '图片 ' + (AB.byKind.image || 0)], ['video', '视频 ' + (AB.byKind.video || 0)], ['audio', '音频 ' + (AB.byKind.audio || 0)], ['font', '字体 ' + (AB.byKind.font || 0)], ['package', '模板包 ' + (AB.byKind.package || 0)], ['text', '源码文档 ' + (AB.byKind.text || 0)]];

    const card = a => {
      let thumb;
      if (a.kind === 'image') thumb = '<img src="' + esc(a.url) + '" alt="' + esc(a.name) + '" loading="lazy">';
      else if (a.kind === 'video') thumb = '<video src="' + esc(a.url) + '" muted preload="none" playsinline></video>';
      else if (a.kind === 'audio') thumb = '<div class="luma-fileicon">♪ MP3</div>';
      else if (a.kind === 'font') thumb = '<div class="luma-fileicon">Aa</div>';
      else if (a.kind === 'package') thumb = '<div class="luma-fileicon">.motion</div>';
      else thumb = '<div class="luma-fileicon">' + esc((a.name.split('.').pop() || '文件').toUpperCase()) + '</div>';
      // 只有图片、视频、音频、字体、示例编排能真的「加进工程」。
      // 模板包、源码这类点了只会变成下载，按钮就该写清楚，别让人以为能直接用。
      const usable = ['image', 'video', 'audio', 'font'].includes(a.kind) || (/\.json$/i.test(a.name) && /overlay|demo/i.test(a.path));
      const useBtn = usable
        ? '<button data-assetget="' + esc(a.id) + '">下载</button><button data-assetuse="' + esc(a.id) + '">加入工程</button>'
        : '<button data-assetget="' + esc(a.id) + '" title="这类文件不能直接进工程，点了会下载原文件">下载原文件</button>';
      return '<article class="luma-card" title="' + esc(a.path) + '"><div class="luma-thumb">' + thumb + '</div>' +
        '<div class="luma-card-body"><strong>' + esc(a.name) + '</strong><small>' + esc(a.repoLabel + ' · ' + (a.dir || '/')) + '</small>' +
        '<span class="luma-tag">' + esc(a.group) + ' · ' + fsize(a.bytes) + '</span></div>' +
        '<div class="luma-card-actions"><button data-assetopen="' + esc(a.id) + '">查看</button>' + useBtn + '</div></article>';
    };

    return '<div class="luma-page"><div class="luma-page-head"><div><h1>素材库</h1>' +
      '<p>本地收录两个仓库的 ' + AB.total + ' 个文件、' + fsize(AB.totalBytes || 0) + '。图片、音频、视频可预览；部分素材可加入工程。模板源码与整包可下载，但并非都能在此网页编辑。</p></div>' +
      '<div class="luma-head-actions"><button class="ms-primary" data-act="pickAsset">＋ 上传我的素材</button><button data-act="clearAssets">清空我的上传</button></div></div>' +

      '<section class="luma-sec"><h2>仓库与数量</h2><div class="luma-spec">' +
      (AB.repos || []).map(r => '<div><span>' + esc(r.label) + '<br><small>' + esc(r.license) + ' · ' + esc(r.date) + '</small></span><strong>' + r.count + ' 个<br><small>' + fsize(r.bytes) + '</small></strong></div>').join('') +
      '<div><span>合计</span><strong>' + AB.total + ' 个 · ' + fsize(AB.totalBytes || 0) + '</strong></div></div></section>' +

      '<section class="luma-sec"><h2>开源仓库全量素材 <span>筛出 ' + rows.length + ' 个</span></h2>' +
      '<div class="luma-filter">' + [['all', '两个仓库']].concat((AB.repos || []).map(r => [r.id, r.label])).map(([k, l]) => '<button data-arepo="' + k + '" class="' + (repoFilter === k ? 'is-active' : '') + '">' + esc(l) + '</button>').join('') + '</div>' +
      '<div class="luma-filter">' + kinds.map(([k, l]) => '<button data-afilter="' + k + '" class="' + (S.assetFilter === k ? 'is-active' : '') + '">' + esc(l) + '</button>').join('') + '</div>' +
      '<div class="luma-filter">' + [['all', '全部分组']].concat((AB.groups || []).map(g => [g, g + ' ' + (AB.byGroup[g] || 0)])).map(([k, l]) => '<button data-agroup="' + k + '" class="' + (groupFilter === k ? 'is-active' : '') + '">' + esc(l) + '</button>').join('') + '</div>' +
      (shown.length ? '<div class="luma-grid">' + shown.map(card).join('') + '</div>' : '<div class="luma-empty"><strong>没有匹配的素材</strong><p>换个筛选条件或清空搜索词。</p></div>') +
      (rows.length > shown.length ? '<button class="ms-wide-button" data-act="moreAssets">再显示 ' + ASSET_PAGE_SIZE + ' 个，还剩 ' + (rows.length - shown.length) + ' 个</button>' : '') +
      '</section>' +

      '<section class="luma-sec"><h2>我上传的 <span>' + mine.length + ' 个</span></h2>' +
      '<label class="ms-app ms-upload-box luma-drop" id="dropBox"><strong>把文件拖到这里，或点上面的「上传我的素材」</strong><span>支持 PNG / JPG / MP4 / MOV / MP3 / WAV / TTF / OTF</span></label>' +
      (mine.length ? '<div class="luma-grid">' + mine.map((a, i) => '<article class="luma-card"><div class="luma-thumb">' +
        (a.kind === 'image' && a.url ? '<img src="' + esc(a.url) + '" alt="' + esc(a.name) + '">' : '<div class="luma-fileicon">' + esc((a.type || '文件').toUpperCase()) + '</div>') + '</div>' +
        '<div class="luma-card-body"><strong>' + esc(a.name) + '</strong><small>' + esc(a.source || '我的上传') + '</small><span class="luma-tag">' + fsize(a.size || 0) + ' · ' + esc(a.kind || '文件') + '</span></div>' +
        '<div class="luma-card-actions"><button data-bindasset="' + i + '">用于当前场景</button><button data-dlasset="' + i + '">下载</button><button data-rmasset="' + i + '">删除</button></div></article>').join('') + '</div>'
        : '<div class="luma-empty"><strong>还没有上传自己的素材</strong><p>上面的开源素材可以直接点「加入工程」，不用先上传。</p></div>') + '</section></div>';
  }

  function pageAudio() {
    return '<div class="luma-page"><div class="luma-page-head"><div><h1>音效</h1><p>15 个可商用默认音效，点一下就试听。播放工程时每张卡会按类型自动配上声音。</p></div>' +
      '<div class="luma-head-actions"><button data-act="toggleAudio" class="' + (S.audioOn ? 'ms-primary' : '') + '">' + (S.audioOn ? '播放音效：开' : '播放音效：关') + '</button></div></div>' +
      '<div class="luma-grid luma-grid-sm">' + SFX_FILES.map(f => '<article class="luma-card luma-card-mini"><div class="luma-card-body"><strong>' + esc(SFX_LABEL[f] || f) + '</strong><small>' + f + '.mp3</small><span class="luma-tag">CC0 · 可商用</span></div>' +
        '<div class="luma-card-actions"><button data-playsfx="' + f + '">试听</button><button data-setsfx="' + f + '" class="' + (S.sfxOverride === f ? 'is-on' : '') + '">设为默认</button></div></article>').join('') + '</div>' +
      '<div class="luma-sec"><h2>自动配对规则</h2><p class="luma-hint">数字类卡配上升音、金句配重击、字幕配打字声，播放到卡片起点时触发。点上面的「设为默认」可以改成全局一个音效。</p></div>' +
      /* 这两句是用户最容易误解的地方，必须写在页面上。
         预览里听到的声音，和成片里的声音，来源不同。 */
      '<div class="luma-sec"><h2>这里的声音只在你预览时响</h2>' +
      '<p class="luma-hint" style="margin:0 0 8px">上面 15 个音效是<b>网页预览</b>用的，方便你在调卡片时听到节奏感。它们不会进成片。</p>' +
      '<p class="luma-hint" style="margin:0">出「完整成片」时，音轨由开源出片引擎自己生成（场景音 + 背景音乐），和你在这里挑的音效是两套东西。想让成片里出现特定音效，目前要在剪辑软件里自己加。</p></div></div>';
  }

  function pageShowcase() {
    const list = (D.showcase || []).filter(s => SHOWCASE[s.id]);
    const cur = showDef(S.showcaseId) || list[0];
    // ShowcaseRenderers 里的渲染器没有 id 字段，直接用 S.showcaseId；
    // 没选时退回列表第一个的 id。别依赖 cur.id，那个常常是 undefined。
    const id = S.showcaseId || (list[0] && list[0].id) || (cur && cur.id) || null;
    // 能不能加进工程，要看有没有同名动效卡。
    // showDef 优先返回 ShowcaseRenderers 里的渲染器，那个对象没有 kind，
    // 所以要从 D.showcase 的元数据里取。
    const meta = (D.showcase || []).find(s => s.id === id) || {};
    const curKind = (cur && cur.kind) || meta.kind || '';
    const canAddToProject = !!CARDS[curKind];
    const params = S.showcaseParams[id] || (cur ? Object.assign(deep((SHOWCASE[id] || {}).defaults || {}), cur.defaults || {}) : {});
    const controls = (cur && (cur.controls || (SHOWCASE[id] || {}).controls)) || [];
    return '<div class="luma-page"><div class="luma-page-head"><div><h1>官方扩展示例</h1><p>6 个参考原样式重绘的示例，可以调参数、播放，也能加进工程。画面是照原版重画的，逐帧和原版对比过没有：没有。</p></div></div>' +
      '<div class="ms-showcase-picker luma-picker">' + list.map(s => '<button data-showcase="' + esc(s.id) + '" class="' + (id === s.id ? 'is-active' : '') + '">' + esc(s.name) + '</button>').join('') + '</div>' +
      (cur ? '<div class="luma-showcase-layout"><div class="luma-showcase-main">' +
        '<div class="luma-showcase-stage"><canvas id="showcaseStage" width="1920" height="1080"></canvas></div>' +
        '<div class="ms-showcase-toolbar luma-toolbar"><button data-act="showPlay">' + (S.showcasePlaying ? '暂停' : '播放') + '</button>' +
        '<input type="range" id="showSeek" min="0" max="' + (cur.duration || 6) + '" step="0.0167" value="' + S.showcaseTime + '" aria-label="示例播放位置"><span id="showTime">' + S.showcaseTime.toFixed(2) + ' / ' + (cur.duration || 6) + ' 秒</span></div>' +
        '<p class="ms-help-text">' + esc(cur.description || '') + ' 这里是官方公开示例预览，不混进工程导出。</p></div>' +
        '<div class="ms-showcase-controls luma-controls"><strong>独立参数</strong>' + controls.map(c => fieldHTML(c, params[c.key])).join('') +
        '<button class="ms-wide-button" data-act="showReset">恢复默认参数</button>' +
        // 只有 CARDS 里有同名卡片才能加进工程；没有的话明说，别给一个点了没用的按钮。
        // 扩展示例已补进 CARDS（见文件开头的注册），所以这里基本都能加。
        // 仍保留一次判断：万一某个示例连 draw 都没有，就别给假按钮。
        (canAddToProject
          ? '<button class="ms-wide-button" data-act="showToProject">把这张示例加进工程</button>'
          : '<p class="luma-hint" style="margin:8px 0 0">这张示例只能在页面上看和调，暂时不能加进工程。</p>') +
        '</div></div>' : '<p>示例数据未载入</p>') + '</div>';
  }

  function pageFlow() {
    const steps = [
      ['写好口播稿', '先有内容，再谈动效。用剪映或 Whisper 导出一份 SRT 字幕。'],
      ['导入字幕', '点顶栏「导入」选 SRT。会按句子内容自动挑动效卡（数字、步骤、对比、术语、金句各有对应样式），原文和时间保持不变。挑完可以逐张改。'],
      ['在画布上细调', '点时间轴上的卡片，右边改字、颜色、大小和出现时间，改哪变哪。'],
      ['体检一遍', '编排体检会指出占位文案、快闪、叠卡、空白段、超出片长、时间倒着写和开始为负，不同意就点忽略。'],
      ['导出成片', '三条路：只要场景（完整成片）；场景加动效卡一起出（一个文件，不用自己对轨）；或者只出透明动效层 PNG 序列，自己叠到别的片子上。'],
    ];
    return '<div class="ms-flow-page luma-flow"><h1>使用流程</h1><p>一条字幕稿到一层动效，五步走完。所有计算都在这台电脑上跑，不花 token、不上传素材。</p>' +
      '<div class="ms-flowchart">' + steps.map((s, i) => '<div class="ms-flow-node"><strong>' + (i + 1) + ' · ' + s[0] + '</strong><span>' + s[1] + '</span></div>' + (i < steps.length - 1 ? '<div class="ms-flow-connector">↓</div>' : '')).join('') + '</div>' +
      '<div class="ms-flow-result"><strong>做完了会得到什么</strong><span>一段带画面的成片（可带动效卡）、一份能反复改的工程 JSON、一串可叠加的透明帧、一段预览视频</span></div>' +
      '<div class="ms-flow-handoff-actions"><button data-act="loadDemo">载入 28 秒完整示例</button><button data-act="import">导入我的 SRT</button><button data-act="tabMake">回到制作台</button></div>' +
      '<small>工程 JSON 可以随时导出、手改、再导入；换配色换字体都是改一个字段的事。</small></div>';
  }

  /* 这张卡支不支持强调色 —— 看渲染器的控件声明，不能只看 params 里有没有这个字段。
     新建的卡往往只带了用户填的那几项，params.accent 还不存在，
     按字段判断就会一张都改不到（踩过这个坑）。 */
  function cardSupportsAccent(kind) {
    const def = CARDS[kind] || {};
    return (def.controls || []).some(c => c.key === 'accent');
  }
  /* 把所有支持强调色的卡统一改成这个色。返回改了几张。 */
  function applyAccentToAll(hex) {
    const cards = (S.project.overlays || []).filter(c => c && cardSupportsAccent(c.kind));
    cards.forEach(c => { c.params = c.params || {}; c.params.accent = hex; });
    return cards.length;
  }

  /* 全局强调色：把每张带 accent 的卡的强调色统一改掉（和原版 onUnifyAccent 一致）。
     是"批量改写参数"，不是盖一层——改完各卡参数栏显示的就是新值，之后还能单张调回。
     走 commit，所以自动进撤销历史、自动存盘、自动重绘。 */
  function unifyAccent(hex) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    if (!(S.project.overlays || []).some(c => c && cardSupportsAccent(c.kind))) {
      toast('这个工程里没有带强调色的动效卡', true); return;
    }
    let n = 0;
    commit(() => { n = applyAccentToAll(hex); });
    toast('已把 ' + n + ' 张卡的强调色统一成 ' + hex.toUpperCase() + '（想改回单张，去参数栏调）');
  }

  /* 全局文字色：存到工程上（和原版 doc.inkColor 一致），渲染时经 env.ink 生效。
     空值 = 恢复跟主题走。次要小字由 H.color 自动同色降透明度。 */
  function setInkColor(hex) {
    const v = String(hex || '').trim();
    if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) return;
    commit(() => {
      if (v) S.project.inkColor = v;
      else delete S.project.inkColor;
    });
    toast(v ? '卡片文字色统一成 ' + v.toUpperCase() + '（预览和出片一致）' : '文字色已回到主题默认');
  }

  /* 动画速度：所有卡的动画快慢倍率（1 = 原速）。只压缩卡片内的流逝时间，
     不动卡片出现/消失的时刻——时间轴上哪张卡什么时候进出一律不变。 */
  function setAnimSpeed(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0.25 || n > 3) return;
    commit(() => {
      if (n === 1) delete S.project.animSpeed;
      else S.project.animSpeed = n;
    });
    toast(n === 1 ? '动画速度已回到原速' : '动画速度改成 ' + n.toFixed(2) + '×（预览和出片一致）');
  }

  /* 特效整体大小：所有卡围绕画面中心一起放大缩小（0.5~1.6，和原版同范围）。
     只影响卡片层，背景和场景不动。 */
  function setFxScale(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0.5 || n > 1.6) return;
    commit(() => {
      if (Math.abs(n - 1) < 0.001) delete S.project.fxScale;
      else S.project.fxScale = n;
    });
    toast(Math.abs(n - 1) < 0.001 ? '特效大小已回到 100%' : '特效整体大小改成 ' + Math.round(n * 100) + '%（预览和出片一致）');
  }

  /* 全局字体：所有卡的正文用这个字族（等宽的数字和代码不受影响，否则对不齐）。
     名字必须和已经注册的字体族一致，否则浏览器会静默回落到默认字体。

     关键：canvas 画字不会自己触发字体下载。字体没加载完就去画，浏览器会静默回落，
     看起来"字体换了但没变化"。所以这里先 await 加载，加载完再重绘。 */
  const FONT_CHOICES = [
    ['', '默认（Geist + 思源）'],
    ['Geist', 'Geist 几何无衬线'],
    ['PuHuiTi', '思源黑体（中文更厚）'],
    ['Anton', 'Anton 超粗标题'],
  ];
  async function loadProjectFont(name) {
    if (!name || !document.fonts || typeof document.fonts.load !== 'function') return;
    try {
      await document.fonts.load('600 40px "' + name + '"', '叠光测试 LumaStack 0123');
      await document.fonts.load('400 40px "' + name + '"', '叠光测试 LumaStack 0123');
    } catch { /* 加载失败就让浏览器回落，不拦用户 */ }
  }
  async function setProjectFont(name) {
    const v = String(name || '').trim();
    const known = FONT_CHOICES.some(([k]) => k === v);
    if (!known) return;
    if (v) { toast('正在准备字体…'); await loadProjectFont(v); }
    commit(() => {
      if (v) S.project.font = v;
      else delete S.project.font;
    });
    toast(v ? '卡片正文换成「' + (FONT_CHOICES.find(([k]) => k === v) || [])[1] + '」（预览和出片一致）' : '字体已回到默认');
  }

  function pageSettings() {
    const src = D.source || {};
    return '<div class="luma-page"><div class="luma-page-head"><div><h1>设置</h1><p>外观、数据与版本信息。</p></div></div>' +
      '<section class="luma-sec"><h2>外观</h2><div class="luma-filter">' +
      [['light', '亮色'], ['dark', '暗色'], ['system', '跟随系统']].map(([k, l]) => '<button data-theme-set="' + k + '" class="' + (S.theme === k ? 'is-active' : '') + '">' + l + '</button>').join('') + '</div>' +
      '<p class="luma-hint">当前生效：' + (isDark() ? '暗色' : '亮色') + '。工作台的侧栏、画布、参数栏会一起切换。</p></section>' +
      '<section class="luma-sec"><h2>全局强调色</h2><div class="luma-swatches">' +
      [['#339cff', '数据蓝'], ['#e88686', '否定红'], ['#f0a24f', '转变橙'], ['#34c759', '达成绿'], ['#a78bfa', '引用紫']].map(([hex, l]) =>
        '<button class="luma-swatch" data-act="unifyAccent" data-hex="' + hex + '" title="把所有卡的强调色统一成「' + l + '」" style="background:' + hex + '"><span>' + l + '</span></button>').join('') +
      '<label class="luma-swatch luma-swatch-custom" title="自定义颜色"><input type="color" id="customAccent" value="#339cff"><span>自定义</span></label></div>' +
      '<p class="luma-hint">点一个色，把工程里所有动效卡的强调色统一改成它。这是批量改参数，改完还能进参数栏单张调回，也能 Ctrl+Z 撤销。</p></section>' +
      '<section class="luma-sec"><h2>全局文字色</h2><div class="luma-swatches">' +
      [['#eef2f8', '白'], ['#141a24', '墨黑'], ['#f5e6c8', '暖米'], ['#cfe6ff', '冷蓝'], ['#ffd9c9', '浅橘']].map(([hex, l]) =>
        '<button class="luma-swatch" data-act="setInk" data-hex="' + hex + '" title="把卡片文字统一成「' + l + '」" style="background:' + hex + '"><span>' + l + '</span></button>').join('') +
      '<label class="luma-swatch luma-swatch-custom" title="自定义文字色"><input type="color" id="customInk" value="' + esc(S.project.inkColor || '#eef2f8') + '"><span>自定义</span></label>' +
      (S.project.inkColor ? '<button class="luma-swatch luma-swatch-clear" data-act="setInk" data-hex="" title="回到主题默认字色"><span>恢复默认</span></button>' : '') +
      '</div>' +
      '<p class="luma-hint">现在：' + (S.project.inkColor ? '统一成 ' + esc(S.project.inkColor.toUpperCase()) : '跟主题走（暗底白字）') +
      '。改的是所有卡片的正文色，次要小字会跟着同色变淡；预览和出片一致，也能 Ctrl+Z 撤销。</p></section>' +
      '<section class="luma-sec"><h2>动画速度</h2><div class="luma-filter">' +
      [['0.5', '0.5× 慢一半'], ['0.75', '0.75×'], ['1', '1× 原速'], ['1.25', '1.25×'], ['1.5', '1.5× 快一半'], ['2', '2× 快一倍']].map(([v, l]) => {
        const cur = Number(S.project.animSpeed || 1);
        return '<button data-act="setAnimSpeed" data-speed="' + v + '" class="' + (Math.abs(cur - Number(v)) < 0.001 ? 'is-active' : '') + '">' + l + '</button>';
      }).join('') + '</div>' +
      '<p class="luma-hint">现在：' + (Number(S.project.animSpeed || 1) === 1 ? '原速' : Number(S.project.animSpeed).toFixed(2) + '×') +
      '。只改卡片内部的动画快慢，卡片什么时候进出一律不变，时间轴不用跟着重排。预览和出片一致。</p></section>' +
      '<section class="luma-sec"><h2>特效整体大小</h2>' +
      '<div class="luma-scale-row"><input type="range" id="fxScaleRange" min="0.5" max="1.6" step="0.05" value="' + String(Number(S.project.fxScale || 1)) + '">' +
      '<strong>' + Math.round(Number(S.project.fxScale || 1) * 100) + '%</strong></div>' +
      '<div class="luma-filter">' +
      [['0.7', '70%'], ['0.85', '85%'], ['1', '100% 原样'], ['1.2', '120%'], ['1.4', '140%']].map(([v, l]) => {
        const cur = Number(S.project.fxScale || 1);
        return '<button data-act="setFxScale" data-scale="' + v + '" class="' + (Math.abs(cur - Number(v)) < 0.001 ? 'is-active' : '') + '">' + l + '</button>';
      }).join('') + '</div>' +
      '<p class="luma-hint">所有卡围绕画面中心一起放大或缩小，背景和科技场景不受影响。范围 50%~160%。'
        + (Number(S.project.fxScale || 1) !== 1 ? '现在 ' + Math.round(Number(S.project.fxScale) * 100) + '%，' : '')
        + '预览和出片一致，也能 Ctrl+Z 撤销。</p></section>' +
      '<section class="luma-sec"><h2>全局字体</h2><div class="luma-filter">' +
      FONT_CHOICES.map(([v, l]) => {
        const cur = String(S.project.font || '');
        return '<button data-act="setFont" data-font="' + v + '" class="' + (cur === v ? 'is-active' : '') + '">' + l + '</button>';
      }).join('') + '</div>' +
      '<p class="luma-hint">现在：' + esc((FONT_CHOICES.find(([k]) => k === String(S.project.font || '')) || ['', '默认'])[1]) +
      '。改的是卡片正文用的字，数字和代码仍用等宽字体（不然数字对不齐）。中文缺字会自动回落到思源黑体，不会变方块。预览和出片一致。</p></section>' +
      '<section class="luma-sec"><h2>工程规格</h2><div class="luma-spec">' +
      [['画布', '1920 × 1080'], ['帧率', '60 fps'], ['动效卡', Object.keys(CARDS).length + ' 张'], ['科技场景', (D.nativeGroups || []).length + ' 组'], ['官方示例', (D.showcase || []).length + ' 个'], ['默认音效', SFX_FILES.length + ' 个'], ['存档', '本机浏览器']].map(([k, v]) => '<div><span>' + k + '</span><strong>' + v + '</strong></div>').join('') + '</div></section>' +
      '<section class="luma-sec"><h2>功能都在</h2><div class="luma-spec">' +
      [['逐帧预览', '真绘制'], ['撤销重做', '可回溯 60 步'], ['自动保存', '本机'], ['SRT 编排', '规则引擎'], ['编排体检', '7 类规则'], ['工程 JSON', '导入导出'], ['透明帧序列', 'ZIP 打包'], ['预览视频', 'WebM'], ['素材绑定', '图片视频音频'], ['音效', '自动配对'], ['亮暗主题', '三档'], ['键盘操作', '空格 / Ctrl+Z / Delete']].map(([k, v]) => '<div><span>' + k + '</span><strong>' + v + '</strong></div>').join('') + '</div></section>' +
      '<section class="luma-sec"><h2>版本与来源</h2><div class="luma-spec luma-spec-col">' +
      Object.entries(src).map(([k, v]) => '<div><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>').join('') + '</div>' +
      '<p class="luma-hint">REA 静态分析证据：' + esc(src.reaEvidence || '') + ' · 39 个文件 / 22 个 JS / 74614 个语法节点 · 动效卡用 Canvas 绘制；27 组原生场景由 .motion 模板包经 Chromium 逐帧截图 + ffmpeg 编码出片，不需要桌面软件。</p></section>' +
      '<section class="luma-sec"><h2>数据</h2><div class="luma-head-actions"><button data-act="resetProject">恢复示例工程</button><button data-act="wipe">清空本机存档</button></div>' +
      '<p class="luma-hint">清空后下次打开会重新生成示例工程。导出的工程 JSON 不会受影响。</p></section></div>';
  }

  function paintNotices() {
    const n = $('#notices'); if (!n) return;
    n.innerHTML = (S.error ? '<div class="ms-notice is-error"><span>' + esc(S.error) + '</span><button data-act="closeNotice">×</button></div>' : '') +
      (S.staleNotice ? '<div class="ms-notice is-error"><span>另一个页面改过这个工程。为免盖掉那边的改动，这里暂时不会自动保存——先点「载入最新」，或点「仍在这里改」继续。</span><button data-act="reloadStored">载入最新</button><button data-act="keepMine">仍在这里改</button></div>' : '') +
      (S.notice ? '<div class="ms-notice"><span>' + esc(S.notice) + '</span><button data-act="closeNotice">×</button></div>' : '');
  }
  function paintExport() {
    const m = $('#exportModal'); if (!m) return;
    const msg = $('#exportMsg', m);
    if (msg) {
      msg.textContent = S.exportMsg || '选一种导出方式，文件直接下载到本机。';
      if (S.exportUrl) {
        const a = document.createElement('a');
        a.href = S.exportUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '下载完整成片';
        a.className = 'ms-wide-button'; a.style.marginTop = '8px';
        msg.appendChild(document.createElement('br')); msg.appendChild(a);
      }
    }
    // 文字超限：列清楚「哪里、现在是什么、若缩短会变成什么」，让用户自己决定。
    const holder = $('#textIssues', m);
    if (holder) {
      const info = S.textIssues;
      if (!info) holder.innerHTML = '';
      else {
        const rows = (info.adjustments || []).map(a =>
          '<div class="luma-text-issue"><strong>' + esc(a.message) + '</strong>' +
          '<div><span>现在</span><code>' + esc(String(a.before)) + '</code></div>' +
          '<div><span>若缩短</span><code>' + esc(String(a.after)) + '</code></div></div>').join('');
        const others = (info.issues || []).filter(x => x.code !== 'text-adjustment').map(x =>
          '<div class="luma-text-issue"><strong>' + esc(x.message) + '</strong></div>').join('');
        holder.innerHTML = '<div class="luma-text-issues"><p>下面的文字超出原版画面能放下的长度。工程里仍保留你的原文，出片服务不会偷偷改。</p>' +
          rows + others +
          '<button type="button" class="ms-primary" data-act="confirmClip">按限制缩短后出片</button>' +
          '<p class="luma-hint">也可以关掉这个窗口，回参数栏自己改短，改完再点出片。</p></div>';
      }
    }
    $$('[data-export]', m).forEach(b => b.disabled = S.exportBusy);
  }
  function modalExport() {
    return '<div class="luma-modal-bg" id="exportModal"><div class="luma-modal"><div class="luma-modal-head"><strong>导出</strong><button data-act="exportClose">×</button></div>' +
      '<p id="exportMsg">' + esc(S.exportMsg || '选一种导出方式，文件直接下载到本机。') + '</p>' +
      '<div id="textIssues"></div>' +
      '<div class="luma-export-list">' +
      '<button data-export="render"><strong>完整成片 1080p60 · 带声音</strong><span>交给本机出片服务逐帧渲染并合成音轨 · 只含场景 ' + layoutScenes(S.project).reduce((a, s) => Math.max(a, s.end), 0).toFixed(1) + ' 秒</span></button>' +
      ((S.project.overlays || []).length
        ? '<button data-export="renderMix"><strong>完整成片 · 把 ' + S.project.overlays.length + ' 张动效卡也叠进去</strong><span>画面和卡合成一个文件，不用再去剪辑软件对轨 · 叠卡大约每帧 0.1 秒</span></button>'
        : '') +
      '<p class="luma-hint" style="margin:0 0 8px">' + ((S.project.overlays || []).length
        ? '上面两条路：只出场景，或场景加动效卡一起出。也可以只用下面的「透明动效层 PNG 序列」，自己叠到别的片子上。'
        : '完整成片只渲染「场景」这一段。动效卡是网页叠加层，要叠到原片上请用下面的「透明动效层 PNG 序列」单独导出。') + '</p>' +
      '<label class="luma-demo-toggle"><input type="checkbox" data-act="toggleDemo" ' + (S.useDemoMedia ? 'checked' : '') + '><span>缺少素材时用演示图片补齐</span></label>' +
      '<div class="luma-quality"><span>画面质量</span><div class="luma-quality-opts">' +
        [['fast', '快速 80', '快约 18%，肉眼几乎无差'], ['high', '原版 96', '文件更大，出片更慢']].map(([k, label, tip]) => {
          const on = (S.renderQuality || 80) === (k === 'fast' ? 80 : 96);
          return '<button type="button" data-quality="' + k + '" class="' + (on ? 'is-on' : '') + '" title="' + tip + '">' + label + '</button>';
        }).join('') +
      '</div></div>' +
      '<p class="luma-hint" style="margin:0 0 8px">27 组场景里有 15 组内嵌媒体位（A 要 62 张图、B 要 16 个、C 要 63 个），本来要你提供图片或视频。打开上面这项会先用仓库自带的品牌帧序列把画面填满，能先看到完整效果；想用自己的图就在素材页绑定。用了演示素材，出片结果里会写明。</p>' +
      '<button data-export="frames"><strong>透明动效层 PNG 序列</strong><span>网页内逐帧渲染，最长 20 秒，打包成 ZIP</span></button>' +
      '<button data-export="prores"><strong>透明 MOV（ProRes 4444）· 剪映可直接叠</strong><span>同一批帧交给本机编码成带透明通道的 MOV · 需本机出片服务</span></button>' +
      '<button data-export="frame"><strong>当前帧 PNG</strong><span>把此刻画布存成 1920×1080 图片</span></button>' +
      '<button data-export="webm"><strong>预览视频 WebM</strong><span>无声预览，最长 60 秒</span></button>' +
      '<button data-export="json"><strong>工程 JSON</strong><span>原版工程写回原格式，网页工程存网页格式</span></button>' +
      '</div><p class="luma-hint">完整成片由本机开源出片服务渲染；本页只负责提交任务和显示进度，规格与桌面版一致（1920×1080 / 60fps / H.264 + AAC）。</p></div></div>';
  }

  /* 动效卡参数：直接用原版契约（从 GitHub 源码解析而来），网页与原版同源，不再手写映射。 */
  function effectDef(id) {
    const c = (D.effects || {})[id];
    if (c) return c;
    const d = cardDef(id);
    return d ? { name: d.name, description: d.description, defaults: d.defaults, controls: d.controls } : null;
  }
  // 网页侧可编辑的字段名 → 原版同名 key。原版 defaults 里有的就是原版 key，可直接用。
  const WEB_TO_ORIGINAL = {
    'ring-metric': { value: 'value', max: 'max', unit: 'unit', label: 'label', kicker: 'kicker', accent: 'accent' },
    'stat-proof': { value: 'value', unit: 'suffix', label: 'footZh', source: 'footEn', kicker: 'kicker', accent: 'accent' },
    odometer: { value: 'value', unit: 'unit', label: 'label', kicker: 'kicker', accent: 'accent' },
    'rank-bars': { title: 'title', items: 'rows', accent: 'accent' },
    'growth-curve': { title: 'kicker', values: 'points', accent: 'accent' },
    'versus-card': { heading: 'aTitle', left: 'aSub', right: 'bSub', accent: 'aAccent' },
    'quote-lockup': { text: 'quote', author: 'author', accent: 'accent' },
    'punch-pill': { text: 'text', accent: 'accent' },
    'step-timeline': { title: 'title', steps: 'steps', accent: 'accent' },
    checklist: { title: 'title', items: 'items', accent: 'accent' },
    'term-card': { term: 'term', en: 'en', definition: 'def', accent: 'accent' },
    'ui-callout': { label: 'label', accent: 'accent' },
    'blur-text': { text: 'text', accent: 'accent' },
    'type-shift': { text: 'lines', accent: 'accent' },
    'entity-chips': { name: 'note', tags: 'chips', accent: 'accent' },
    'focus-card': { label: 'eyebrow', accent: 'accent' },
    'terminal-3d': { lines: 'lines' },
    'chapter-bar': { chapters: 'chapters', accent: 'accent' },
    'pin-board': { title: 'title', points: 'items', accent: 'accent' },
    'caption-track': { lines: 'lines', accent: 'accent' },
    constellation: { title: 'title', accent: 'accent' },
    'flow-timeline': { steps: 'labels', accent: 'accent' },
    'marker-highlight': { text: 'text', accent: 'accent' },
    'neon-trace': { text: 'text', accent: 'accent' },
    'particle-burst': { text: 'text', accent: 'accent' },
    'stamp-slam': { text: 'text', accent: 'accent' },
  };
  // 强调色：网页用十六进制，原版只收 blue/alert/orange。
  function accentName(v) {
    const s = String(v || '').toLowerCase();
    if (/ff6a45|ff4d2e|f5c451|orange|alert|red|pink/i.test(s)) return 'alert';
    if (/339cff|blue|3fd0c9|teal/i.test(s)) return 'blue';
    if (/9a7dff|violet/i.test(s)) return 'violet';
    return 'blue';
  }
  // 文本类参数：原版按字符串收，网页里有的可能是数字。
  const TEXTISH = new Set(['lines', 'text', 'title', 'items', 'rows', 'points', 'labels', 'chips', 'chapters', 'quote', 'note', 'def', 'term', 'en', 'author', 'eyebrow', 'kicker', 'label', 'stepTag']);
  function translateParams(kind, params) {
    const map = WEB_TO_ORIGINAL[kind];
    if (!map) return {};
    const out = {};
    for (const [mine, theirs] of Object.entries(map)) {
      const v = params[mine];
      if (v === undefined || v === null || v === '') continue;
      if (theirs === 'accent' || theirs === 'aAccent') { out[theirs] = accentName(v); continue; }
      out[theirs] = TEXTISH.has(theirs) ? String(v) : v;
    }
    return out;
  }
  /* ── 完整成片：经本机中继交给公子视频屋 ──
     原版不发跨域头，浏览器不能直接调；由 local-relay.mjs 在本机转发。
     中继已限定来源和接口，本页只存中继地址，不存令牌。 */
  const LOCAL_KEY = 'lumaLocalAgent';
  function localConfig() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch { return null; } }
  function saveLocalConfig(cfg) { localStorage.setItem(LOCAL_KEY, JSON.stringify(cfg)); }
  /* 网页参数 → 原版场景字段。原版用 JSON 指针声明字段（如 /basic/points/0），照指针写才通得过校验。 */
  const SCENE_POINTER_MAP = {
    B1: { keyword: '/basic/keyword', explanation: '/basic/explanation' },
    B2: { heading: '/basic/heading', points: '/basic/points' },
    B3: { heading: '/basic/heading', left: '/basic/left', right: '/basic/right', conclusion: '/basic/conclusion' },
    B4: { summary: '/basic/summary', action: '/basic/action' },
  };
  function setPointer(obj, pointer, value) {
    const parts = String(pointer).split('/').slice(1).map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (!parts.length || parts.some(p => ['__proto__', 'prototype', 'constructor'].includes(p))) return;
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      cur = cur[k];
    }
    cur[parts[parts.length - 1]] = value;
  }
  function applySceneParams(sceneId, project, params) {
    const map = SCENE_POINTER_MAP[sceneId];
    if (!map) return; // 其余场景保持原版默认文案，避免写错字段被拒
    for (const [mine, pointer] of Object.entries(map)) {
      const v = params[mine];
      if (v === undefined || v === '') continue;
      if (pointer === '/basic/points') {
        String(v).split('|').slice(0, 5).forEach((t, i) => setPointer(project, '/basic/points/' + i, String(t)));
      } else setPointer(project, pointer, String(v));
    }
  }

  function toOriginalProject() {
    // 原版工程原样交出；网页工程需要换算成原版格式才出得了片。
    if (isOriginal()) { const c = deep(S.project); delete c.__origin; return c; }
    const scenes = layoutScenes(S.project);
    const fallback = (window.LumaData.defaultProject) || { mode: 'user-media', language: 'zh', layout: 'landscape', duration: 8, scenes: [{ id: 'B1', title: '一个关键词' }], content: {}, basic: { keyword: '创作', explanation: '把你的想法变成视觉故事' }, media: { presenter: { mode: 'none' }, voice: { mode: 'none' }, music: { mode: 'none' } }, soundEffects: 'native', captions: [] };
    // 每个场景都用原版目录声明的默认工程与时长，改动的只有用户在网页填的文字。
    const built = scenes.map(s => {
      const duration = sceneDuration(s.sceneId) || s.duration || fallback.duration || 8;
      const project = sceneDefaultProject(s.sceneId) || deep(fallback);
      project.duration = duration;
      if (!Array.isArray(project.scenes) || !project.scenes.length) project.scenes = [{ id: s.sceneId, title: s.name }];
      applySceneParams(s.sceneId, project, s.params || {});
      return { id: s.id, sceneId: s.sceneId, name: s.name, duration, project };
    });
    return {
      format: 'gongzi-merged', version: 1, name: S.project.name || '叠光出片',
      settings: { width: W, height: H, fps: FPS },
      scenes: built,
      // 原版对未知参数直接拒绝，必须按原版参数名翻译后再交出去。
      overlays: S.project.overlays
        .filter(c => WEB_TO_ORIGINAL[c.kind])
        .map(c => ({ id: c.id, kind: c.kind, start: c.start, end: c.end, params: translateParams(c.kind, c.params) })),
      assets: [],
    };
  }
  // 把浏览器里的素材（blob: 地址或 IndexedDB 存档）读成 data URL。
  // 出片服务在本机 Node 里跑，打不开 blob: 地址，所以必须把字节一起送过去。
  async function mediaDataUrl(asset) {
    if (!asset) return null;
    let blob = null;
    try {
      if (asset.storageId && window.LumaMediaStore) blob = await window.LumaMediaStore.get(asset.storageId);
      if (!blob && asset.url && /^(blob:|data:)/.test(asset.url)) blob = await (await fetch(asset.url)).blob();
    } catch (_) { /* 取不到就留空，交给服务明确报缺 */ }
    if (!blob) return null;
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('读取素材失败：' + (asset.name || '')));
      r.readAsDataURL(blob);
    });
  }
  // 给服务端的最小工程：场景参数 + 该场景的字段声明 + 用户素材字节。
  async function nativeRequest() {
    const meta = {};
    for (const s of (D.nativeSceneList || [])) meta[s.id] = { duration: s.duration, fields: s.fields };
    const project = S.project;
    const assets = project.assets || [];
    const userMedia = {};
    const scenes = layoutScenes(project).map(c => ({
      // id 一定要带上：服务端会校验每个场景有唯一编号，漏了会被拦下。
      id: c.id, sceneId: c.sceneId, name: c.name, duration: c.duration,
      params: Object.assign({}, c.params),
    }));
    for (const s of scenes) {
      const list = (meta[s.sceneId] && meta[s.sceneId].fields) || [];
      s.fieldMap = list.map(f => ({ key: f.key, pointer: f.key.replace(/^\/?content\//, '').replace(/^\//, '') }));
      // 把 mediaUrl 换成服务能认的 userMedia key；blob: 地址在服务端无效。
      const p = s.params || {};
      if (p.mediaUrl) {
        const asset = assets.find(a => a.url === p.mediaUrl) ||
          (p.mediaName ? assets.find(a => a.name === p.mediaName) : null);
        const data = await mediaDataUrl(asset);
        if (data) {
          const key = 'm' + s.sceneId.replace(/[^a-zA-Z0-9]/g, '') + assets.indexOf(asset);
          (userMedia)[key] = { data };
          p.mediaKey = key;
        }
        delete p.mediaUrl;
      }
    }
    return {
      name: project.name, scenes, sceneMeta: meta,
      // 动效卡要一起交出去，服务端才知道叠什么。
      // 只保留这个版本能画的卡，画不了的传过去也没用。
      overlays: (project.overlays || []).filter(c => c && CARDS[c.kind]).map(c => ({
        id: c.id, kind: c.kind, start: Number(c.start) || 0, end: Number(c.end) || 0, params: c.params || {},
      })),
      useDemoMedia: S.useDemoMedia === true, renderQuality: S.renderQuality || 80, userMedia,
      /* 全局样式也要一起交出去，不然服务端不知道用哪个字色、哪个倍速、什么字体 */
      inkColor: project.inkColor || undefined,
      animSpeed: project.animSpeed || undefined,
      fxScale: project.fxScale || undefined,
      font: project.font || undefined,
    };
  }
  // 浏览器遇到「连不上」只会抛英文 Failed to fetch，用户看不懂也不知道该做什么。
  // 统一换成能照做的中文提示。
  function friendlyNetError(e, base) {
    const raw = String((e && e.message) || e);
    if (/Failed to fetch|NetworkError|load failed|fetch failed/i.test(raw)) {
      return '连不上本机出片服务（' + base + '）。请先在项目目录运行 node start.mjs --template <模板包目录>，' +
        '它会同时启动网站和出片服务；看到「可以开始用了」再回来点出片。';
    }
    if (/AbortError|timeout/i.test(raw)) return '出片服务响应超时。大工程会比较慢，稍等再试，别重复提交。';
    return raw;
  }
  async function renderFull(opts) {
    const cfg = localConfig();
    if (!cfg || !cfg.native) { openLocalDialog(); return; }
    if (S.exportBusy) return;
    const base = cfg.native.replace(/\/$/, '');
    const project = await nativeRequest();
    // 只有用户明确点了「按限制缩短」才改出片文字；工程原文始终不动。
    if (opts && opts.textPolicy === 'clip') project.textPolicy = 'clip';
    // 明确要求时，让服务端把动效卡也叠进成片。不要求就保持原样。
    if (opts && opts.mixOverlays) project.mixOverlays = true;
    S.exportBusy = true; S.exportMsg = '正在提交给本机出片服务…'; S.exportUrl = ''; S.textIssues = null; paintExport();
    try {
      const res = await fetch(base + '/api/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project }),
      });
      const job = await res.json();
      // 文字超限：服务会列出「若缩短会变成什么」，等用户确认，不自动改。
      if (job && job.code === 'TEXT_INPUT_INVALID') {
        S.textIssues = job;
        S.exportMsg = job.error;
        paintExport();
        toast('文字超出原版限制，请看下面的说明', true);
        return;
      }
      if (!res.ok || !job.id) throw new Error(job.error || ('提交失败，状态 ' + res.status));
      S.exportJob = job.id;
      // 任务号存起来：出片要跑几分钟，用户很可能刷新页面或关掉再打开。
      // 不存的话回来就找不到任务了，只能重新提交，白等一遍。
      try { localStorage.setItem('lumaExportJob', job.id); localStorage.setItem('lumaExportAt', String(Date.now())); } catch { /* 存不下就算了 */ }
      S.exportMsg = '任务已接受：' + job.id.slice(0, 8) + '… 正在准备场景';
      paintExport();
      for (let i = 0; i < 3600; i++) {
        await new Promise(r => setTimeout(r, 3000));
        const st = await fetch(base + '/api/job/' + encodeURIComponent(job.id));
        const s = await st.json();
        // 任务不存在（服务重启过，内存里的记录没了）：立刻停，别让用户干等。
        if (st.status === 404 || (!s.status && s.error)) {
          throw new Error('出片服务重启过，这个任务已经找不到了（' + job.id.slice(0, 8) + '…）。' +
            '成片如果已经生成，临时目录里可能还有；否则请重新点出片。');
        }
        if (s.status === 'error') throw new Error(s.error || '出片失败');
        S.exportMsg = (s.message || '渲染中') + ' · ' + (s.progress || 0) + '%';
        if (s.clipped && s.clipped.length) S.exportMsg += ' · 已按限制缩短 ' + s.clipped.length + ' 处文字（原工程未改）';
        if (s.status === 'done') {
          // 叠了卡要说出来，用户才知道片子里真的有字幕卡。
          const extra = s.overlaid
            ? '（已叠上 ' + s.overlaid.cards + ' 张动效卡）'
            : (s.overlaySkipped ? '（没叠卡：' + s.overlaySkipped + '）' : '');
          /* 服务端还会告诉用户三件事，以前全丢了：
             用了哪些演示素材、缩了哪些文字、叠卡有没有出错。
             这些直接决定"片子是不是我想要的"，必须显示出来。 */
          const notes = [];
          if (s.demoMedia && s.demoMedia.length) {
            notes.push('用了 ' + s.demoMedia.length + ' 处仓库自带演示素材（' + s.demoMedia.slice(0, 3).join('、') + (s.demoMedia.length > 3 ? ' 等' : '') + '），可在素材页换成自己的');
          }
          if (s.userMedia && s.userMedia.length) {
            notes.push('用了你上传的 ' + s.userMedia.length + ' 处素材');
          }
          if (s.adjustments && s.adjustments.length) {
            notes.push('自动调整了 ' + s.adjustments.length + ' 处参数');
          }
          if (s.overlayError) {
            notes.push('动效卡没叠上：' + s.overlayError);
          }
          S.exportMsg = '成片已生成' + extra + (notes.length ? '。' + notes.join('；') : '') + '。点下面下载或预览';
          S.exportUrl = base + s.url;
          // 任务结束了，把记录清掉，免得下次打开还挂着。
          try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
          paintExport();
          toast('完整成片已生成' + extra);
          return;
        }
        paintExport();
      }
      throw new Error('等待超时（约 3 小时），任务可能仍在跑。先查 /api/job/<任务号> 确认状态，别重复提交。');
    } catch (e) {
      S.exportMsg = '出片没成功：' + friendlyNetError(e, base);
      toast(S.exportMsg, true);
    } finally { S.exportBusy = false; paintExport(); }
  }
  function openLocalDialog() {
    const cfg = localConfig() || {};
    $('#modalHost').innerHTML = '<div class="luma-modal-bg" id="localModal"><div class="luma-modal"><div class="luma-modal-head"><strong>连接本机出片服务</strong><button data-act="localClose">×</button></div>' +
      '<p>出片用开源引擎，不需要启动桌面软件。在项目目录跑这一条命令，它会同时启动网站和出片服务：</p>' +
      '<pre class="luma-asset-text" style="max-height:none;margin:0 0 10px">node start.mjs --template &lt;模板包目录&gt;</pre>' +
      '<p class="luma-hint" style="margin:0 0 12px">看到「自检：模板包 正常｜python 音频库 正常｜浏览器 正常」和「可以开始用了」就说明服务起来了。想单独启动出片服务，用 node assets/native-render.mjs --template &lt;模板包目录&gt;。</p>' +
      '<label class="ms-field"><span>服务地址</span><input id="localNative" value="' + esc(cfg.native || 'http://127.0.0.1:18770') + '" placeholder="http://127.0.0.1:18770"></label>' +
      '<div class="luma-card-actions" style="padding:12px 0 0"><button class="ms-primary" data-act="localSave">保存并出片</button></div>' +
      '<p class="luma-hint">服务只监听本机、只接受本页来源，不联网。</p></div></div>';
  }

  /* ══════════ 11. 渲染 ══════════ */
  function paintLib() {
    const box = $('#libList'); if (!box) return;
    const q = S.libQuery.trim().toLowerCase();
    let rows = [];
    if (S.subTab === 'cards') {
      rows = Object.keys(CARDS).filter(k => !q || (CARDS[k].name + k + (CARDS[k].group || '')).toLowerCase().includes(q))
        .map(k => ({ type: 'card', id: k, name: CARDS[k].name || k, sub: (CARDS[k].group || '') + ' · ' + (CARDS[k].duration || 5) + 's' }));
    } else {
      rows = (D.nativeGroups || []).filter(g => !q || (g.id + g.purpose).toLowerCase().includes(q))
        .map(g => ({ type: 'native', id: g.id, name: g.id + ' · ' + (/^B[1-4]$/.test(g.id) ? ({ B1: '一个关键词', B2: '一到五点', B3: '两方对比', B4: '总结行动' }[g.id]) : g.purpose), sub: (g.end - g.start).toFixed(1) + 's' }));
    }
    box.innerHTML = rows.length ? rows.map(r => '<button class="ms-library-item" data-lib="' + r.type + ':' + esc(r.id) + '" title="' + esc(r.name) + '">' +
      '<span>' + (r.type === 'card' ? '◈' : '▣') + '</span><span><strong>' + esc(r.name) + '</strong><small>' + esc(r.sub) + '</small></span>' + svg('plus', 14) + '</button>').join('')
      : '<div class="ms-library-note">没有找到，换个词试试</div>';
    const c = $('#libCount'); if (c) c.textContent = rows.length + ' 项';
  }
  function paintThumbs() {
    $$('[data-thumb]').forEach(cv => {
      const k = cv.dataset.thumb, def = CARDS[k]; if (!def) return;
      const ctx = cv.getContext('2d'); ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const dark = appTheme() === 'dark'; ctx.fillStyle = dark ? '#0d1118' : '#eef1f6'; ctx.fillRect(0, 0, W, H);
      if (HELPER && HELPER.setFont) HELPER.setFont(S.project && S.project.font);
      const env = { W, H, theme: dark ? 'dark' : 'light', accent: ACCENT, orange: ORANGE, helper: HELPER, ink: (S.project && S.project.inkColor) || undefined };
      try { def.draw(ctx, (def.duration || 5) * 0.42, deep(def.defaults || {}), env); } catch (e) { /* 单张卡出错不影响列表 */ }
    });
  }
  function paintNav() {
    $$('#nav [data-tab]').forEach(b => b.classList.toggle('is-active', b.dataset.tab === S.tab));
    $$('#libTabs [data-sub]').forEach(b => b.classList.toggle('is-active', b.dataset.sub === S.subTab));
    const n = $('#projName'); if (n && document.activeElement !== n) n.value = S.project.name;
    const m = $('#projMeta'); if (m) m.textContent = Object.keys(CARDS).length + ' 张卡 · ' + (D.nativeGroups || []).length + ' 组场景 · 本机存档';
  }
  function paintStage() {
    const cv = $('#stage'); if (!cv) return;
    drawFrame(cv.getContext('2d'), S.time, S.project, {});
  }
  function paintShowcase() {
    const cv = $('#showcaseStage'); if (!cv) return;
    const ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const id = S.showcaseId || (D.showcase || [])[0]?.id;
    const meta = (D.showcase || []).find(s => s.id === id) || {};
    const def = SHOWCASE[id];
    const p = Object.assign(deep((def || {}).defaults || {}), meta.defaults || {}, S.showcaseParams[id] || {});
    stageBg(ctx, S.showcaseTime, 'dark');
    if (HELPER && HELPER.setFont) HELPER.setFont(S.project && S.project.font);
    if (def) {
      const env = { W, H, theme: 'dark', accent: ACCENT, orange: ORANGE, helper: HELPER, ink: (S.project && S.project.inkColor) || undefined, font: (S.project && S.project.font) || undefined };
      try { def.draw(ctx, clamp(S.showcaseTime, 0, def.duration || 6), p, env); } catch (e) { drawErr(ctx, e); }
    }
  }
  function paintExportStatus() {
    const p = S.exportBusy;
    const b = $('#exportBtn'); if (b) b.disabled = p;
  }
  function render() {
    const host = $('#pageHost'); if (!host) return;
    const map = { make: pageMake, templates: pageTemplates, media: pageMedia, audio: pageAudio, showcase: pageShowcase, flow: pageFlow, settings: pageSettings };
    host.innerHTML = (map[S.tab] || pageMake)();
    applyTheme(); paintNav(); paintLib(); paintNotices(); paintStage(); paintShowcase(); paintThumbs(); paintExport();
    const ed = $('#editor'); if (ed) ed.classList.toggle('is-inspector-hidden', !S.inspectorOpen);
  }
  function repaint() {
    paintStage();
    const l = $('#timeLabel'), d = duration(S.project);
    if (l) l.innerHTML = fmt(S.time) + ' <i>/ ' + fmt(d) + '</i>';
    const s = $('#seek'); if (s && document.activeElement !== s) { s.max = d; s.value = S.time; }
    const t = $('#showTime'); if (t) t.textContent = S.showcaseTime.toFixed(2) + ' / ' + ((showDef(S.showcaseId) || {}).duration || 6) + ' 秒';
    const ss = $('#showSeek'); if (ss && document.activeElement !== ss) ss.value = S.showcaseTime;
  }

  /* ══════════ 12. 播放循环 ══════════ */
  function tick(ts) {
    const dt = prevTs == null ? 0 : Math.min((ts - prevTs) / 1000, 0.1);
    prevTs = ts;
    if (S.playing) {
      S.time += dt;
      const d = duration(S.project);
      if (S.time >= d) { S.time = d; setPlaying(false); }
      // 卡片起点触发音效
      S.project.overlays.forEach(c => { if (S.time >= c.start && S.time < c.start + dt + 0.02) playSfx(c.kind, c.start); });
      repaint();
    }
    if (S.showcasePlaying) {
      const def = showDef(S.showcaseId) || {};
      S.showcaseTime += dt;
      if (S.showcaseTime >= (def.duration || 6)) { S.showcaseTime = 0; S.showcasePlaying = false; }
      paintShowcase(); repaint();
    }
    raf = requestAnimationFrame(tick);
  }
  function setPlaying(v) {
    S.playing = v; prevTs = null;
    if (v) S.lastSfx = {};
    const b = $('[data-act="play"]'); if (b) b.innerHTML = v ? '<span class="ms-pause-icon"></span>' : '<span class="ms-play-icon"></span>';
  }

  /* ══════════ 13. 动作 ══════════ */
  function addCard(kind) {
    if (!CARDS[kind]) return toast('没有这张卡：' + kind, true);
    commit(() => {
      const p = S.project, start = Math.max(0, Math.floor(S.time));
      const c = makeCard(kind, start, start + (CARDS[kind].duration || 5));
      p.overlays.push(c); S.sel = { type: 'overlay', id: c.id }; S.inspectorOpen = true; S.tab = 'make';
    });
    toast('已加入「' + CARDS[kind].name + '」，在右边改内容');
  }
  function addScene(id) {
    commit(() => { const s = makeScene(id); S.project.scenes.push(s); S.sel = { type: 'scene', id: s.id }; S.inspectorOpen = true; S.tab = 'make'; });
    toast('已加入场景「' + id + '」');
  }
  function select(raw) {
    const [type, id] = raw.split(':');
    S.sel = { type, id }; S.inspectorOpen = true;
    // 换了个东西就把字段折叠状态重置，否则上一张展开的会带到下一张。
    S.showAllFields = false;
    // 换选中也算一次编辑边界：下一个字段改动要单独记一步历史。
    S.lastPatchKey = null; S.lastPatchAt = 0;
    const p = S.project;
    const item = type === 'scene' ? layoutScenes(p).find(s => s.id === id) : p.overlays.find(c => c.id === id);
    if (item) { S.time = clamp(item.start + 0.2, 0, duration(p)); setPlaying(false); }
    render();
  }
  function loadDemo() {
    commit(() => {
      const raw = D.demoOverlay || { cards: [] };
      S.project = exampleProject();
      S.project.name = '28 秒官方示例编排';
      S.project.overlays = [];
      (raw.cards || []).forEach(c => { if (CARDS[c.kind]) S.project.overlays.push(makeCard(c.kind, c.start, c.end, c.params || {})); });
      if (!S.project.overlays.length) S.project = exampleProject();
      S.time = 0; S.sel = null; S.tab = 'make'; setPlaying(false);
    });
    toast('示例编排已载入：' + S.project.overlays.length + ' 张卡');
  }
  function resetProject() { commit(() => { S.project = exampleProject(); S.time = 0; S.sel = null; setPlaying(false); }); toast('已恢复示例工程'); }
  function clearAll() { commit(() => { S.project.scenes = []; S.project.overlays = []; S.sel = null; S.time = 0; setPlaying(false); }); toast('工程已清空，从模板库重新加内容'); }
  function removeSel() { if (!S.sel) return; commit(() => { const p = S.project; if (S.sel.type === 'scene') p.scenes = p.scenes.filter(s => s.id !== S.sel.id); else p.overlays = p.overlays.filter(c => c.id !== S.sel.id); S.sel = null; }); toast('已删除'); }
  function dupSel() {
    if (!S.sel) return;
    commit(() => { const p = S.project; if (S.sel.type === 'scene') { const i = p.scenes.findIndex(s => s.id === S.sel.id); if (i < 0) return; const c = deep(p.scenes[i]); c.id = uid('scene'); p.scenes.splice(i + 1, 0, c); S.sel = { type: 'scene', id: c.id }; } else { const i = p.overlays.findIndex(c => c.id === S.sel.id); if (i < 0) return; const c = deep(p.overlays[i]); c.id = uid('fx'); const length = c.end - c.start; c.start = c.end; c.end = c.start + length; p.overlays.splice(i + 1, 0, c); S.sel = { type: 'overlay', id: c.id }; } });
    toast('已复制一份');
  }
  function moveSel(dir) {
    if (!S.sel) return;
    commit(() => { const p = S.project, key = S.sel.type === 'scene' ? 'scenes' : 'overlays'; const arr = p[key], i = arr.findIndex(x => x.id === S.sel.id), j = i + dir; if (i < 0 || j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; });
  }
  // 参数改动要能撤销。但每敲一个字记一步会把 60 步历史瞬间占满，
  // 所以同一字段连续改动合并成一步（500 毫秒内算同一次编辑）。
  function patchField(key, value) {
    const item = findSel(S.project); if (!item) return;
    const now = Date.now();
    const sameEdit = key === S.lastPatchKey && now - S.lastPatchAt < 500;
    if (!sameEdit) pushHistory();
    S.lastPatchKey = key; S.lastPatchAt = now;
    if (key === '__start' || key === '__end') {
      const v = clamp(value, 0, 600);
      if (key === '__start') item.start = Math.min(v, item.end - 0.2); else item.end = Math.max(v, item.start + 0.2);
    } else item.params[key] = value;
    save(); repaint();
    const b = $('#v_' + key); if (b) b.textContent = value;
  }
  function importFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result);
        if (/\.srt$|\.txt$/i.test(file.name) || text.includes('-->')) {
          const p = srtToProject(text, S.project);
          commit(() => { S.project = Object.assign({}, p, { _picks: undefined }); S.time = 0; S.sel = null; S.tab = 'make'; setPlaying(false); });
          // 把挑卡结果和工程构成都说清楚，用户才知道画面里有什么。
          const picks = p._picks || [];
          const kinds = [...new Set(picks.map(x => (CARDS[x.card] || {}).name || x.card))];
          const sc = p.scenes.length;
          toast('字幕已编排：' + p.overlays.length + ' 张卡，按内容挑了 ' + kinds.length + ' 种（'
            + kinds.slice(0, 3).join('、') + (kinds.length > 3 ? ' 等' : '') + '），原文和时间没改。'
            + (sc ? '工程里还有 ' + sc + ' 段场景——完整成片只出场景，这些卡要用「透明动效层」单独导出。' : ''));
        } else {
          const p = validateProject(JSON.parse(text));
          commit(() => { S.project = p; S.time = 0; S.sel = null; S.tab = 'make'; setPlaying(false); });
          void restoreStoredMedia(p);
          toast('工程已导入：' + p.scenes.length + ' 个场景 / ' + p.overlays.length + ' 张卡');
        }
      } catch (e) { toast('没能导入：' + e.message, true); }
    };
    reader.readAsText(file);
  }
  async function addAssets(files) {
    const project = S.project;
    let added = 0, failed = [];
    if (!window.LumaMediaStore) return toast('本机素材存储尚未载入', true);
    for (const f of Array.from(files)) {
      try {
        const info = await window.LumaMediaStore.put(f);
        if (S.project !== project) { await window.LumaMediaStore.remove(info.id); throw new Error('工程已切换，请重新上传'); }
        const url = URL.createObjectURL(f);
        commit(() => { S.project.assets.unshift({ name: info.name, url, storageId: info.id, size: info.size, type: f.name.split('.').pop() || info.type, kind: info.kind, source: '我的上传' }); });
        added++;
      } catch (e) { failed.push(f.name + '：' + e.message); }
    }
    cacheImages();
    if (failed.length) toast('已保存 ' + added + ' 份；未保存：' + failed.join('；'), true);
    else toast('已保存 ' + added + ' 份素材到本机浏览器');
  }
  async function restoreStoredMedia(project) {
    if (!window.LumaMediaStore || !project) return;
    const missing = [];
    for (const asset of project.assets || []) {
      if (!asset.storageId) continue;
      try {
        const oldUrl = asset.url, url = await window.LumaMediaStore.restoreUrl(asset.storageId);
        if (S.project !== project) { if (url) URL.revokeObjectURL(url); return; }
        if (!url) { missing.push(asset.name); asset.url = ''; continue; }
        asset.url = url;
        for (const scene of project.scenes || []) if (scene.params && scene.params.mediaUrl === oldUrl) scene.params.mediaUrl = url;
      } catch (_) { missing.push(asset.name); asset.url = ''; }
    }
    if (S.project === project) { cacheImages(); save(); render(); if (missing.length) toast('以下素材未找到，请重新上传：' + missing.join('、'), true); }
  }
  function bindAsset(i) {
    const a = (S.project.assets || [])[i]; if (!a) return;
    if (!S.sel || S.sel.type !== 'scene') return toast('先在时间轴选中一个场景，再点「用于当前场景」', true);
    const s = S.project.scenes.find(x => x.id === S.sel.id); if (!s) return;
    commit(() => { s.params = Object.assign({}, s.params, { mediaName: a.name, mediaKind: a.kind, mediaUrl: a.url }); a.bindStart = layoutScenes(S.project).find(x => x.id === s.id)?.start || 0; a.bindEnd = a.bindStart + s.duration; });
    cacheImages(); toast('「' + a.name + '」已绑到当前场景');
  }
  function toProjectFromShowcase() {
    const id = S.showcaseId || (D.showcase || [])[0]?.id, meta = (D.showcase || []).find(s => s.id === id);
    if (!meta || !CARDS[meta.kind]) return toast('这个示例没有对应的动效卡', true);
    commit(() => { const c = makeCard(meta.kind, S.project.scenes.length ? duration(S.project) : 0, 0, Object.assign(deep(meta.defaults || {}), S.showcaseParams[id] || {})); c.end = c.start + (meta.duration || 6); S.project.overlays.push(c); S.sel = { type: 'overlay', id: c.id }; S.tab = 'make'; S.inspectorOpen = true; });
    toast('示例参数已带进工程');
  }

  /* ══════════ 14. 事件委托 ══════════ */
  function act(name, el) {
    switch (name) {
      case 'home': exitApp(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'save': exportJSON(); break;
      case 'export': S.exportOpen = true; $('#modalHost').innerHTML = modalExport(); paintExport(); break;
      case 'exportClose': S.exportOpen = false; $('#modalHost').innerHTML = ''; break;
      case 'assetClose': $('#modalHost').innerHTML = ''; break;
      case 'toggleDemo': S.useDemoMedia = !S.useDemoMedia; localStorage.setItem('lumaUseDemo', S.useDemoMedia ? '1' : '0'); paintExport(); toast(S.useDemoMedia ? '出片时会用演示图片补齐缺少的媒体位' : '出片时不会自动补图，缺素材会明确报错'); break;
      case 'confirmClip': S.textIssues = null; renderFull({ textPolicy: 'clip' }); break;
      case 'localClose': $('#modalHost').innerHTML = ''; break;
      case 'localSave': {
        const native = (($('#localNative') || {}).value || '').trim().replace(/\/$/, '');
        if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/.test(native)) return toast('服务地址格式不对，应形如 http://127.0.0.1:18770', true);
        saveLocalConfig({ native });
        $('#modalHost').innerHTML = '';
        renderFull();
        break;
      }
      case 'import': $('#fileImport').click(); break;
      case 'theme': S.theme = isDark() ? 'light' : 'dark'; localStorage.setItem('lumaTheme', S.theme); applyTheme(); render(); toast('外观已切成' + (isDark() ? '暗色' : '亮色')); break;
      case 'play': setPlaying(!S.playing); break;
      case 'framePng': exportFrame(); break;
      case 'addScene': addScene('B1'); break;
      case 'tabTemplates': S.tab = 'templates'; render(); break;
      case 'tabAudio': S.tab = 'audio'; render(); break;
      case 'showAllFields': S.showAllFields = true; render(); break;
      case 'foldFields': S.showAllFields = false; render(); break;
      case 'tabMake': S.tab = 'make'; render(); break;
      case 'lint': S.lintOpen = !S.lintOpen; render(); break;
      case 'lintClose': S.lintOpen = false; render(); break;
      case 'loadDemo': loadDemo(); break;
      case 'clearAll': clearAll(); break;
      case 'inspector': S.inspectorOpen = !S.inspectorOpen; render(); break;
      case 'dup': dupSel(); break;
      case 'remove': removeSel(); break;
      case 'moveLeft': moveSel(-1); break;
      case 'moveRight': moveSel(1); break;
      case 'closeNotice': S.notice = ''; S.error = ''; paintNotices(); break;
      // 载入别的标签存的最新版本，丢掉本页内存里的旧副本。
      case 'reloadStored': {
        const raw = localStorage.getItem(KEY);
        if (!raw) { toast('本机存档是空的', true); break; }
        try {
          S.project = validateProject(JSON.parse(raw));
          S.history.length = 0; S.future.length = 0;
          S.sel = null; S.staleNotice = false; S.time = 0;
          // 刚载入的就是存档内容，不再有待写的改动。
          savePending = false; clearTimeout(saveTimer);
          cacheImages(); render(); toast('已载入最新的工程');
        } catch (e) { toast('存档读不出来：' + e.message, true); }
        break;
      }
      case 'closeStale': S.staleNotice = false; paintNotices(); break;
      // 用户选择不载入别处的版本，继续在这里改。恢复自动保存。
      case 'keepMine': {
        S.staleNotice = false;
        S.notice = '已选择以本页为准，自动保存恢复';
        savePending = true; flushSave(); paintNotices();
        setTimeout(() => { if (S.notice === '已选择以本页为准，自动保存恢复') { S.notice = ''; paintNotices(); } }, 5000);
        break;
      }
      case 'pickAsset': $('#fileAsset').click(); break;
      case 'clearAssets': commit(() => { S.project.assets = []; }); toast('我的上传已清空'); break;
      case 'moreAssets': S.assetLimit += ASSET_PAGE_SIZE; render(); break;
      case 'toggleAudio': S.audioOn = !S.audioOn; render(); toast(S.audioOn ? '播放音效已开' : '播放音效已关'); break;
      case 'toggleGuides': S.showGuides = !S.showGuides; localStorage.setItem('lumaGuides', S.showGuides ? '1' : '0'); render(); toast(S.showGuides ? '安全区参考线已开（只在预览显示，不进成片）' : '安全区参考线已关'); break;
      case 'togglePerson': S.showPerson = !S.showPerson; localStorage.setItem('lumaPerson', S.showPerson ? '1' : '0'); render(); toast(S.showPerson ? '人物占位已开（只在预览显示，提醒别把卡放到脸上）' : '人物占位已关'); break;
      case 'unifyAccent': unifyAccent(el.dataset.hex); break;
      case 'setInk': setInkColor(el.dataset.hex); break;
      case 'setAnimSpeed': setAnimSpeed(el.dataset.speed); break;
      case 'setFxScale': setFxScale(el.dataset.scale); break;
      case 'setFont': setProjectFont(el.dataset.font); break;
      /* 时间轴横向缩放：只改显示宽度，不动任何时间数据。 */
      case 'tlZoomIn': case 'tlZoomOut': case 'tlZoomReset': {
        const cur = Number(S.tlZoom || 1);
        let next = cur;
        if (name === 'tlZoomIn') next = Math.min(8, Math.round((cur + 0.5) * 2) / 2);
        else if (name === 'tlZoomOut') next = Math.max(1, Math.round((cur - 0.5) * 2) / 2);
        else next = 1;
        if (next === cur && name !== 'tlZoomReset') break;
        S.tlZoom = next;
        try { localStorage.setItem('lumaTlZoom', String(next)); } catch { /* 存不下就算了 */ }
        render();
        // 放大后把播放头附近滚到可见位置，不然用户看到的还是最左边
        const track = $('#overlayTrack') || $('#sceneTrack');
        if (track && next > 1) track.scrollLeft = Math.max(0, (S.time / Math.max(0.1, duration(S.project))) * track.scrollWidth - track.clientWidth / 2);
        toast(next === 1 ? '时间轴已回到 1 倍' : '时间轴放大到 ' + next + ' 倍（只改显示，不改时间）');
        break;
      }
      case 'showPlay': S.showcasePlaying = !S.showcasePlaying; prevTs = null; render(); break;
      case 'showReset': { const id = S.showcaseId; delete S.showcaseParams[id]; render(); toast('参数已恢复默认'); break; }
      case 'showToProject': toProjectFromShowcase(); break;
      case 'resetProject': resetProject(); break;
      case 'wipe': localStorage.removeItem(KEY); resetProject(); toast('本机存档已清空'); break;
    }
  }
  document.addEventListener('click', e => {
    // 落地页入口按钮
    const enter = e.target.closest('[data-action="enter-app"]');
    if (enter) { e.preventDefault(); enterApp(); return; }
    const t = e.target;
    const tab = t.closest('[data-tab]'); if (tab) { S.tab = tab.dataset.tab; setPlaying(false); render(); return; }
    const sub = t.closest('[data-sub]'); if (sub) { S.subTab = sub.dataset.sub; paintLib(); paintNav(); return; }
    const lib = t.closest('[data-lib]'); if (lib) { const [type, id] = lib.dataset.lib.split(':'); if (type === 'card') addCard(id); else if (/^B[1-4]$/.test(id)) addScene(id); else previewNative(id); return; }
    const sel = t.closest('[data-sel]'); if (sel) { select(sel.dataset.sel); return; }
    const ac = t.closest('[data-addcard]'); if (ac) { addCard(ac.dataset.addcard); return; }
    const as = t.closest('[data-addscene]'); if (as) { addScene(as.dataset.addscene); return; }
    const ps = t.closest('[data-previewscene]'); if (ps) { previewNative(ps.dataset.previewscene); return; }
    const card = t.closest('[data-card]'); if (card && !t.closest('button')) { addCard(card.dataset.card); return; }
    const sc = t.closest('[data-showcase]'); if (sc) { S.showcaseId = sc.dataset.showcase; S.showcaseTime = 0; S.showcasePlaying = false; S.showcaseParams[S.showcaseId] = S.showcaseParams[S.showcaseId] || {}; render(); return; }
    const af = t.closest('[data-afilter]'); if (af) { S.assetFilter = af.dataset.afilter; S.assetLimit = 60; render(); return; }
    const ar = t.closest('[data-arepo]'); if (ar) { S.assetRepo = ar.dataset.arepo; S.assetLimit = 60; render(); return; }
    const ag = t.closest('[data-agroup]'); if (ag) { S.assetGroup = ag.dataset.agroup; S.assetLimit = 60; render(); return; }
    const ao = t.closest('[data-assetopen]'); if (ao) { openAsset(ao.dataset.assetopen); return; }
    const agt = t.closest('[data-assetget]'); if (agt) { getAsset(agt.dataset.assetget); return; }
    const au = t.closest('[data-assetuse]'); if (au) { useAsset(au.dataset.assetuse); return; }
    const ba = t.closest('[data-bindasset]'); if (ba) { bindAsset(Number(ba.dataset.bindasset)); return; }
    const dl = t.closest('[data-dlasset]'); if (dl) { const a = S.project.assets[Number(dl.dataset.dlasset)]; if (a) { const x = document.createElement('a'); x.href = a.url; x.download = a.name; x.click(); } return; }
    const rm = t.closest('[data-rmasset]'); if (rm) { commit(() => { S.project.assets.splice(Number(rm.dataset.rmasset), 1); }); return; }
    const psf = t.closest('[data-playsfx]'); if (psf) { try { const a = new Audio('./public/sfx-default/' + psf.dataset.playsfx + '.mp3'); a.volume = .6; a.play().catch(() => toast('浏览器拦了这次播放，再点一次', true)); } catch (err) { toast('音频不可用', true); } return; }
    const ssf = t.closest('[data-setsfx]'); if (ssf) { S.sfxOverride = ssf.dataset.setsfx; render(); toast('默认音效已设为「' + (SFX_LABEL[S.sfxOverride] || S.sfxOverride) + '」'); return; }
    const li = t.closest('[data-lint-ignore]'); if (li) { S.lintIgnored[li.dataset.lintIgnore] = 1; render(); toast('这条已忽略，你的决定最大'); return; }
    const q = t.closest('[data-quality]');
    if (q) {
      S.renderQuality = q.dataset.quality === 'high' ? 96 : 80;
      localStorage.setItem('lumaQuality', String(S.renderQuality));
      paintExport();
      toast(S.renderQuality === 80 ? '已切到快速档（质量 80）' : '已切到原版档（质量 96，更慢更大）');
      return;
    }
    const th = t.closest('[data-theme-set]'); if (th) { S.theme = th.dataset.themeSet; localStorage.setItem('lumaTheme', S.theme); applyTheme(); render(); return; }
    const ex = t.closest('[data-export]'); if (ex) {
      const k = ex.dataset.export;
      if (k === 'json') { exportJSON(); S.exportOpen = false; $('#modalHost').replaceChildren(); }
      else if (k === 'frame') { exportFrame(); }
      else if (k === 'frames') exportFrames();
      else if (k === 'prores') exportProRes();
      else if (k === 'webm') exportWebM();
      else if (k === 'render') renderFull();
      else if (k === 'renderMix') renderFull({ mixOverlays: true });
      return;
    }
    const a = t.closest('[data-act]'); if (a) { act(a.dataset.act, a); return; }
    if (t.id === 'exportModal') { S.exportOpen = false; $('#modalHost').replaceChildren(); }
  });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'libSearch') { S.libQuery = t.value; paintLib(); return; }
    if (t.id === 'seek') { S.time = Number(t.value); setPlaying(false); repaint(); return; }
    if (t.id === 'showSeek') { S.showcaseTime = Number(t.value); S.showcasePlaying = false; paintShowcase(); repaint(); return; }
    if (t.id === 'projName') { S.project.name = t.value; save(); return; }
    if (t.dataset.field) {
      const k = t.dataset.field;
      const v = t.type === 'checkbox' ? t.checked : t.type === 'range' || t.type === 'number' ? Number(t.value) : t.value;
      if ($('#pageHost [data-field]') && t.closest('#pageHost')) {
        if (S.tab === 'showcase') { const id = S.showcaseId || (D.showcase || [])[0]?.id; S.showcaseParams[id] = S.showcaseParams[id] || {}; S.showcaseParams[id][k] = v; paintShowcase(); }
        else patchField(k, v);
        const b = $('#v_' + k); if (b) b.textContent = v;
      }
    }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'fileImport' && t.files[0]) { importFile(t.files[0]); t.value = ''; return; }
    if (t.id === 'fileAsset' && t.files.length) { addAssets(t.files); t.value = ''; return; }
    if (t.id === 'customAccent') { unifyAccent(t.value); return; }
    if (t.id === 'customInk') { setInkColor(t.value); return; }
    if (t.id === 'fxScaleRange') { setFxScale(t.value); return; }   // 松手才提交，拖动期间不反复记历史
    if (t.dataset.field && (t.tagName === 'SELECT' || t.type === 'color' || t.type === 'checkbox')) {
      const k = t.dataset.field, v = t.type === 'checkbox' ? t.checked : t.value;
      if (S.tab === 'showcase') { const id = S.showcaseId || (D.showcase || [])[0]?.id; S.showcaseParams[id] = S.showcaseParams[id] || {}; S.showcaseParams[id][k] = v; paintShowcase(); }
      else patchField(k, v);
    }
  });
  document.addEventListener('keydown', e => {
    if (!$('#app') || $('#app').hidden) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    // 有些环境一次按空格会派发两个 keydown：一个 key 为空（异常的那个），一个 key 带空格。
    // 只认带空格的那次；空 key 的那次直接忽略。不去重时间戳——
    // 短时间连按两下是用户真实意图，不该被吞掉。
    if (e.code === 'Space') {
      const isRealKey = e.key === ' ' || e.key === 'Spacebar' || e.key === 'Space';
      if (!isRealKey) return;
      e.preventDefault();
      setPlaying(!S.playing);
      return;
    }
    if (e.key === 'Delete' && S.sel) { e.preventDefault(); removeSel(); }
  });
  // 关页面、切后台、切标签时，把还没落盘的改动立刻写掉，避免白改一次。
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);
  // 另一个标签改了同一个工程：本页内存里的副本已经过期，
  // 继续编辑会把对方的改动盖掉。这里只提示，不自动覆盖——用户可能正在打字。
  window.addEventListener('storage', e => {
    if (e.key !== KEY || e.newValue == null) return;
    try {
      const incoming = JSON.parse(e.newValue);
      // 内容和自己内存里的一样，说明就是自己刚写的那次，不用提示。
      // 不用时间窗口判断——时间窗口会漏掉「刚保存完，别的标签立刻改了」这种真实情况。
      if (JSON.stringify(incoming) === JSON.stringify(S.project)) return;
      S.staleNotice = true;
      paintNotices();
    } catch { /* 存的内容不是工程，忽略 */ }
  });
  // 拖放上传
  document.addEventListener('dragover', e => { if ($('#dropBox')) { e.preventDefault(); $('#dropBox').classList.add('is-over'); } });
  document.addEventListener('dragleave', e => { const b = $('#dropBox'); if (b && !b.contains(e.relatedTarget)) b.classList.remove('is-over'); });
  document.addEventListener('drop', e => { const b = $('#dropBox'); if (b && (b === e.target || b.contains(e.target))) { e.preventDefault(); b.classList.remove('is-over'); if (e.dataTransfer.files.length) addAssets(e.dataTransfer.files); } });

  function findAsset(id) { return (window.LumaAssets || { items: [] }).items.find(i => i.id === id); }
  function getAsset(id) { const a = findAsset(id); if (!a) return; const x = document.createElement('a'); x.href = a.url; x.download = a.name; document.body.appendChild(x); x.click(); x.remove(); toast('已下载「' + a.name + '」'); }
  function useAsset(id) {
    const a = findAsset(id); if (!a) return;
    if (a.kind === 'image' || a.kind === 'video' || a.kind === 'audio') {
      commit(() => { S.project.assets.unshift({ name: a.name, url: a.url, size: a.bytes, type: a.name.split('.').pop(), kind: a.kind, source: a.repoLabel + ' · ' + a.path }); });
      cacheImages(); toast('「' + a.name + '」已加进工程，选中场景后点「用于当前场景」');
    } else if (a.kind === 'font') {
      const fam = 'Luma-' + a.name.replace(/\.[^.]+$/, '').replace(/[^\w-]/g, '');
      const st = document.createElement('style');
      st.textContent = '@font-face{font-family:"' + fam + '";src:url("' + a.url + '") format("' + (a.name.endsWith('.woff2') ? 'woff2' : a.name.endsWith('.woff') ? 'woff' : 'truetype') + '");font-display:swap}';
      document.head.appendChild(st);
      S.loadedFonts = S.loadedFonts || []; S.loadedFonts.push(fam);
      toast('字体「' + fam + '」已载入，可在参数里用这个家族名');
    } else if (/\.json$/i.test(a.name) && /overlay|demo/i.test(a.path)) {
      fetch(a.url).then(r => r.json()).then(raw => {
        try {
          const cards = raw.cards;
          if (!Array.isArray(cards) || !cards.length) throw new Error('里面没有动效卡列表');
          const unsupported = [...new Set(cards.filter(c => !c || !CARDS[c.kind]).map(c => c?.kind || '未知'))];
          if (unsupported.length) throw new Error('有几张卡的样式这个版本还不认识：' + unsupported.join('、'));
          commit(() => { S.project.overlays = cards.map(c => makeCard(c.kind, c.start, c.end, c.params || {})); S.tab = 'make'; S.time = 0; setPlaying(false); });
          toast('示例编排已载入：' + S.project.overlays.length + ' 张卡');
        }
        catch (e) { toast('这个文件不是动效编排：' + e.message, true); }
      }).catch(e => toast('读取失败：' + e.message, true));
    } else getAsset(id);
  }
  function openAsset(id) {
    const a = findAsset(id); if (!a) return;
    const host = $('#modalHost');
    let body;
    if (a.kind === 'image') body = '<img class="luma-asset-view" src="' + esc(a.url) + '" alt="' + esc(a.name) + '">';
    else if (a.kind === 'video') body = '<video class="luma-asset-view" src="' + esc(a.url) + '" controls muted playsinline></video>';
    else if (a.kind === 'audio') body = '<audio class="luma-asset-view" src="' + esc(a.url) + '" controls></audio>';
    else if (a.kind === 'text') body = '<pre class="luma-asset-text" id="assetText">读取中…</pre>';
    else body = '<div class="luma-empty"><strong>' + esc(a.name) + '</strong><p>' + esc(a.group) + ' · ' + fsize(a.bytes) + '，点「下载」取原文件。</p></div>';
    // 和卡片上的按钮保持一致：不能进工程的就不显示「加入工程」。
    const canUse = ['image', 'video', 'audio', 'font'].includes(a.kind) || (/\.json$/i.test(a.name) && /overlay|demo/i.test(a.path));
    host.innerHTML = '<div class="luma-modal-bg" id="assetModal"><div class="luma-modal luma-modal-wide"><div class="luma-modal-head"><strong>' + esc(a.name) + '</strong><button data-act="assetClose">×</button></div>' +
      '<p>' + esc(a.repoLabel + ' / ' + a.path) + ' · ' + fsize(a.bytes) + ' · ' + esc(a.group) + '</p>' + body +
      '<div class="luma-card-actions" style="padding:12px 0 0"><button data-assetget="' + esc(a.id) + '">下载原文件</button>' +
      (canUse ? '<button data-assetuse="' + esc(a.id) + '">加入工程</button>' : '') + '</div></div></div>';
    if (a.kind === 'text') fetch(a.url).then(r => r.text()).then(t => { const el = $('#assetText'); if (el) el.textContent = t.slice(0, 60000); }).catch(e => { const el = $('#assetText'); if (el) el.textContent = '读取失败：' + e.message; });
  }

  function previewNative(id) {
    const g = (D.nativeGroups || []).find(x => x.id === id) || {};
    toast('场景 ' + id + '：' + g.purpose + '，' + (g.end - g.start).toFixed(1) + ' 秒 / ' + g.fieldCount + ' 个字段。B1–B4 可直接加入工程，其余为原版原生单元说明。');
  }

  /* ══════════ 15. 进入 / 退出 ══════════ */
  /* ══════════ 授权协议门 ══════════
     首次使用要先读协议、点同意才能进工作台。
     和原版一致的做法：协议内容取自仓库的 LICENSE 文件，同意的记录按协议文本指纹存，
     协议一改版指纹就变，会重新弹一次。
     取不到协议文件就不拦——不能因为文件缺失把用户挡在门外。 */
  const EULA_KEY = 'lumaEulaAccepted';
  function eulaHash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return String(h >>> 0);
  }
  async function needEula() {
    try {
      const r = await fetch('./public/LICENSE.txt');
      if (!r.ok) return null;                       // 没这个文件就永不弹
      const t = await r.text();
      // 有些静态服务器对不存在的路径会回 index.html，按内容识别
      if (!t.trim() || t.trimStart().startsWith('<!') || t.includes('<html')) return null;
      let seen = '';
      try { seen = localStorage.getItem(EULA_KEY) || ''; } catch { return null; }  // 隐私模式记不住，不拦
      if (seen === eulaHash(t)) return null;
      return { text: t, hash: eulaHash(t) };
    } catch { return null; }                        // 取不到不拦
  }
  function showEula(eula, onAgree) {
    /* 挂在哪里要小心：进工作台之前 #modalHost 还不存在，
       这时候千万不能退到 document.body 再清空 innerHTML——那会把整个页面清掉。
       自己建一个容器，用完删掉自己。 */
    let host = $('#modalHost');
    let temp = null;
    if (!host) {
      temp = document.createElement('div');
      temp.id = 'eulaHost';
      document.body.appendChild(temp);
      host = temp;
    }
    host.innerHTML = '<div class="luma-modal-bg" id="eulaModal"><div class="luma-modal" style="max-width:720px">' +
      '<div class="luma-modal-head"><strong>使用前请阅读授权协议</strong></div>' +
      '<p class="luma-hint" style="margin:0 0 8px">滚动到底部后，点「我已阅读并同意」进入。</p>' +
      '<div id="eulaBody" style="max-height:46vh;overflow:auto;border:1px solid var(--ms-line);border-radius:10px;padding:12px;background:var(--ms-bg2)">' +
      '<pre style="white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;margin:0;font-size:13px;line-height:1.7">' + esc(eula.text) + '</pre></div>' +
      '<div class="luma-card-actions" style="padding:12px 0 0"><button class="ms-primary" id="eulaAgree" disabled>我已阅读并同意</button></div></div></div>';
    const body = $('#eulaBody'), btn = $('#eulaAgree');
    // 协议不满一屏时没有"滚到底"这回事，直接亮按钮
    if (body && body.scrollHeight <= body.clientHeight + 8) btn.disabled = false;
    if (body) body.addEventListener('scroll', () => {
      if (body.scrollTop + body.clientHeight >= body.scrollHeight - 24) btn.disabled = false;
    });
    if (btn) btn.addEventListener('click', () => {
      try { localStorage.setItem(EULA_KEY, eula.hash); } catch { /* 记不住也让他进 */ }
      host.innerHTML = '';
      if (temp) temp.remove();          // 自己建的容器自己收走
      onAgree();
    });
  }

  async function enterApp() {
    // 先过协议门。同意过就直接进；没同意过先弹，同意后继续。
    const eula = await needEula();
    if (eula) { showEula(eula, () => enterAppInner()); return; }
    enterAppInner();
  }
  function enterAppInner() {
    const app = $('#app'), landing = $('#landing');
    if (!app) return;
    if (landing) landing.hidden = true;
    app.hidden = false;
    app.innerHTML = skeleton();
    S.project = load();
    S.showcaseId = (D.showcase || []).find(s => SHOWCASE[s.id])?.id || null;
    location.hash = 'app';
    document.title = '叠光 LumaStack · 工作台';
    applyTheme(); render(); cacheImages(); void restoreStoredMedia(S.project);
    // 工程里存了全局字体就先把它加载好，再重绘一次——不然第一帧会用回落字体
    if (S.project && S.project.font) void loadProjectFont(S.project.font).then(() => render());
    if (!raf) raf = requestAnimationFrame(tick);
    window.scrollTo(0, 0);
  }
  function exitApp() {
    const app = $('#app'), landing = $('#landing');
    setPlaying(false);
    if (app) { app.hidden = true; app.replaceChildren(); }
    if (landing) landing.hidden = false;
    history.replaceState(null, '', location.pathname + location.search);
    document.title = '叠光 LumaStack · 把字幕变成动效层';
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => { if (location.hash === '#app' && $('#app')?.hidden) enterApp(); });

  /* ══════════ 16. 启动 ══════════ */
  /* 刷新或重开页面后，把还没结束的出片任务接回来。
     出片要跑几分钟，用户很可能中途刷新——不接回来就只能重新提交，白等一遍。 */
  async function resumeExportJob() {
    let id = null, at = 0;
    try {
      id = localStorage.getItem('lumaExportJob');
      at = Number(localStorage.getItem('lumaExportAt')) || 0;
    } catch { return; }
    if (!id) return;
    // 超过 6 小时的记录直接丢——服务端早就清理了，问了也是白问。
    if (at && Date.now() - at > 6 * 3600 * 1000) {
      try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
      return;
    }
    const cfg = localConfig();
    if (!cfg || !cfg.native) { S.notice = '上次有个出片任务没跑完，但本机出片服务还没连上。启动服务后重新打开本页可以接着看。'; paintNotices(); return; }
    const base = cfg.native.replace(/\/$/, '');
    try {
      const res = await fetch(base + '/api/job/' + encodeURIComponent(id));
      if (res.status === 404) {
        S.notice = '上次那个出片任务已经找不到了（服务重启过或临时文件被清理）。要的话重新点出片。';
        try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
        paintNotices();
        return;
      }
      const s = await res.json();
      if (s.status === 'running') {
        S.exportJob = id;
        S.exportMsg = '接着上次的任务：' + (s.message || '渲染中') + ' · ' + (s.progress || 0) + '%';
        S.notice = '上次的出片任务还在跑，已经接着等了。不想要可以关掉本页，任务照样在后台跑完。';
        S.exportBusy = true; S.exportOpen = true;
        paintExport();
        // 光显示不算接上——要继续盯着，否则进度会卡在接回时那一刻。
        keepWatching(id, base);
      } else if (s.status === 'done' && s.url) {
        S.exportMsg = '上次的出片任务已经完成';
        S.exportUrl = base + s.url;
        S.notice = '上次的出片任务已经跑完，成片可以下载了。';
        try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
        S.exportOpen = true; paintExport();
      } else if (s.status === 'error') {
        S.notice = '上次的出片任务失败了：' + (s.error || '原因不明') + '。';
        try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
      }
      paintNotices();
    } catch { /* 服务没起来，静默跳过，不打扰用户 */ }
  }

  /* 接回任务后继续盯着它跑完。
     不这么做的话，用户看到的进度会永远停在接回的那一刻。 */
  async function keepWatching(id, base) {
    try {
      for (let i = 0; i < 3600; i++) {
        await new Promise(r => setTimeout(r, 3000));
        const st = await fetch(base + '/api/job/' + encodeURIComponent(id));
        if (st.status === 404) {
          S.exportMsg = '这个出片任务已经找不到了（服务重启过或临时文件被清理）。';
          S.notice = '任务没了，要的话重新点出片。';
          try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
          S.exportBusy = false; paintExport(); paintNotices();
          return;
        }
        const s = await st.json();
        if (s.status === 'error') {
          S.exportMsg = '出片没成功：' + (s.error || '原因不明');
          try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
          S.exportBusy = false; paintExport(); toast(S.exportMsg, true);
          return;
        }
        S.exportMsg = (s.message || '渲染中') + ' · ' + (s.progress || 0) + '%';
        if (s.status === 'done') {
          const extra = s.overlaid ? '（已叠上 ' + s.overlaid.cards + ' 张动效卡）' : '';
          S.exportMsg = '成片已生成' + extra + '，点下面下载或预览';
          S.exportUrl = base + (s.url || '');
          S.exportBusy = false;
          try { localStorage.removeItem('lumaExportJob'); localStorage.removeItem('lumaExportAt'); } catch { /* 无所谓 */ }
          paintExport(); toast('完整成片已生成' + extra);
          return;
        }
        paintExport();
      }
    } catch { /* 服务断了就安静停下，用户下次打开会再问一次 */ }
    S.exportBusy = false; paintExport();
  }

  /* ══════════ 崩溃兜底 ══════════
     任何渲染错误都在这里被接住，页面不整片白屏。
     和原版 CrashGate 同一个初衷：导入坏文件后整页黑屏，崩了却一个字都不说，
     用户只能去重装浏览器。至少要留一句人话 + 一个自救按钮。
     自己绝不能再抛错——所以这里只用最原始的 DOM 操作，不依赖任何框架和页面状态。 */
  let crashShown = false;
  function showCrash(raw) {
    if (crashShown) return;          // 一次崩溃只显示一次，避免连环弹
    crashShown = true;
    try {
      const msg = String((raw && (raw.message || raw.reason && raw.reason.message)) || raw || '未知错误').slice(0, 300);
      const host = document.createElement('div');
      host.id = 'crashGate';
      host.setAttribute('style', 'position:fixed;inset:0;z-index:99999;background:#111317;color:#e8ecf2;'
        + 'font:14px/1.8 system-ui,-apple-system,"Segoe UI",sans-serif;padding:40px 24px;overflow:auto');
      host.innerHTML = '<div style="max-width:640px;margin:0 auto">'
        + '<h1 style="font-size:20px;margin:0 0 12px">页面出错了</h1>'
        + '<p style="margin:0 0 12px;color:#aab3c0">渲染中断了。<b style="color:#e8ecf2">多数情况不是你的工程文件有问题，而是浏览器环境</b>'
        + '（插件、翻译、内存不足）。可以先刷新重试；还是不行就把工程 JSON 导出备份，再清空本机存档重来。</p>'
        + '<pre style="margin:0 0 16px;padding:12px;background:#1a1d24;border-radius:8px;white-space:pre-wrap;'
        + 'font:12px/1.7 ui-monospace,Consolas,monospace;color:#ffb4a2">' + msg.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) + '</pre>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap">'
        + '<button id="crashReload" style="padding:8px 16px;border-radius:8px;border:0;background:#339cff;color:#fff;cursor:pointer">刷新重试</button>'
        + '<button id="crashWipe" style="padding:8px 16px;border-radius:8px;border:1px solid #2c313a;background:transparent;color:#aab3c0;cursor:pointer">清空本机存档再试</button>'
        + '</div>'
        + '<p style="margin:14px 0 0;color:#6f7887;font-size:12px">清空存档只删这台电脑浏览器里存的工程，不会动你导出的 JSON 和视频文件。</p>'
        + '</div>';
      document.body.appendChild(host);
      // 按钮用 onclick 直接绑，不经过任何事件委托（那些可能正是崩掉的环节）
      const b1 = document.getElementById('crashReload');
      if (b1) b1.onclick = () => location.reload();
      const b2 = document.getElementById('crashWipe');
      if (b2) b2.onclick = () => {
        try {
          localStorage.removeItem('lumaProjectV1');
          localStorage.removeItem('lumaExportJob');
          localStorage.removeItem('lumaExportAt');
        } catch { /* 隐私模式下存不了，忽略 */ }
        location.reload();
      };
    } catch { /* 兜底本身失败就彻底放弃，至少不让情况更糟 */ }
  }
  window.addEventListener('error', e => {
    // 图片/媒体加载失败之类的不算崩溃，别打扰用户
    if (e && e.target && e.target !== window && (e.target.tagName === 'IMG' || e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO')) return;
    showCrash(e.error || e.message);
  });
  window.addEventListener('unhandledrejection', e => showCrash(e.reason));

  function boot() {
    // 检查依赖是否都到位，缺了就在页面里明说，不留空壳
    const missing = [];
    if (!window.LumaData) missing.push('bundle.js');
    if (!window.CardRenderers || !Object.keys(window.CardRenderers).length) missing.push('cards.js');
    if (missing.length) { console.error('叠光：缺少资源', missing); document.body.insertAdjacentHTML('afterbegin', '<div style="padding:16px;background:#ba2623;color:#fff;font:14px sans-serif">资源没载入：' + missing.join('、') + '，请确认 assets 目录完整。</div>'); return; }
    // 使用上方统一的点击委托；重复绑定会导致进入工作台两次。
    if (location.hash === '#app') enterApp();
    resumeExportJob();
    // 供能操作此页面的 Agent 调用。它是页面内接口，不是云端 HTTP 或 MCP 服务。
    window.LumaAgent = Object.freeze({
      manifest() {
        const cfg = localConfig();
        return {
          name: '叠光网页工作台', version: 2, transport: 'browser-javascript',
          operations: ['catalog', 'getProject', 'validateProject', 'replaceProject', 'scenes', 'setGlobalStyle', 'renderCheck', 'render', 'renderStatus'],
          nativeRender: {
            available: !!(cfg && cfg.native),
            endpoint: (cfg && cfg.native) || null,
            note: '本机开源出片服务，不需要公子视频屋桌面软件',
          },
          mcpBridge: {
            available: true,
            path: 'agent-bridge/bridge.mjs',
            tools: ['native-health', 'native-scenes', 'native-check', 'native-render', 'native-status'],
            note: '任何支持 MCP 的 Agent 可通过该桥直接出片，见 agent-bridge/README.md',
          },
          limitations: [
            '网页内接口只在本页面打开时可用，需要 Agent 能操作此页面的浏览器连接',
            '云端 Agent 请改用 agent-bridge/bridge.mjs（MCP stdio）',
            '出片较慢，媒体位越多越慢',
          ],
        };
      },
      catalog() {
        return { cards: Object.entries(CARDS).map(([id, def]) => ({ id, name: def.name, group: def.group })), scenes: Object.entries(NATIVE).map(([id, def]) => ({ id, name: def.name })), assets: ((window.LumaAssets || {}).items || []).map(({ id, name, kind, url, repo }) => ({ id, name, kind, url, repo })) };
      },
      /* 27 组原生场景：时长、字段数、是否需要媒体素材。 */
      scenes() {
        // 每个媒体位到底要几张，跟出片服务保持同一份口径。
        const counts = { wall: 62, feedback: 10, banner: 1 };
        const n = p => counts[p] || 1;
        return (D.nativeSceneList || []).map(s => {
          const ports = s.mediaPorts || [];
          const total = ports.reduce((a, p) => a + n(p), 0);
          return {
            id: s.id, name: s.name, duration: s.duration,
            fields: (s.fields || []).length,
            needsMedia: ports.length > 0,
            mediaPorts: ports,
            mediaCounts: Object.fromEntries(ports.map(p => [p, n(p)])),
            mediaTotal: total,
            note: ports.length ? '需要 ' + total + ' 个图片或视频，可用演示素材补齐' : '填文字即可出片',
          };
        });
      },
      getProject() { if (!S.project) throw new Error('请先打开工作台'); return deep(S.project); },
      validateProject(input) { return validateProject(input); },
      /* 出片前预检：能不能被引擎接受，不渲染。 */
      async renderCheck(opts) {
        const cfg = localConfig();
        if (!cfg || !cfg.native) throw new Error('本机出片服务没有配置');
        const project = await nativeRequest();
        // 显式传了就以传入的为准，不许被界面上的开关悄悄盖掉。
        if (opts && typeof opts.useDemoMedia === 'boolean') project.useDemoMedia = opts.useDemoMedia;
        if (opts && (opts.textPolicy === 'strict' || opts.textPolicy === 'clip')) project.textPolicy = opts.textPolicy;
        const res = await fetch(cfg.native.replace(/\/$/, '') + '/api/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project }) }).catch(e => { throw new Error(friendlyNetError(e, cfg.native)); });
        const body = await res.json();
        // 预检时就把"叠卡会怎样"告诉 Agent，免得提交完才发现卡在片子外。
        if (opts && opts.mixOverlays === true) {
          const cards = project.overlays || [];
          const dur = Number(body.duration) || 0;
          const active = cards.filter(c => Number(c.end) > 0 && Number(c.start) < dur);
          body.mixPreview = {
            cards: cards.length,
            willMix: active.length > 0,
            activeCards: active.length,
            note: !cards.length ? '工程里没有动效卡'
              : (!active.length ? '所有卡都在片子时长之外，出片时会被跳过' : '出片时会叠 ' + active.length + ' 张卡'),
          };
        }
        return body;
      },
      /* 提交出片，返回任务号；随后用 renderStatus 查询。 */
      async render(opts) {
        const cfg = localConfig();
        if (!cfg || !cfg.native) throw new Error('本机出片服务没有配置');
        const project = await nativeRequest();
        if (opts && typeof opts.useDemoMedia === 'boolean') project.useDemoMedia = opts.useDemoMedia;
        if (opts && (opts.textPolicy === 'strict' || opts.textPolicy === 'clip')) project.textPolicy = opts.textPolicy;
        // 要带动效卡出片，必须显式说 true——默认不改变原有行为。
        if (opts && opts.mixOverlays === true) project.mixOverlays = true;
        /* 全局样式：Agent 一次调用就能"设好样式顺便出片"。
           注意只影响这次提交的工程，不改工作台里正在编辑的工程——
           Agent 不该偷偷改掉用户手头的东西。 */
        if (opts && opts.style && typeof opts.style === 'object') {
          const st = opts.style;
          if (st.accent) {
            const hex = String(st.accent).trim();
            if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('强调色要用 #RRGGBB 写法');
            // 按"这张卡支不支持强调色"判断，不按 params 里有没有这个字段
            (project.overlays || []).forEach(c => {
              if (c && cardSupportsAccent(c.kind)) { c.params = c.params || {}; c.params.accent = hex; }
            });
          }
          if (st.ink) {
            const hex = String(st.ink).trim();
            if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('文字色要用 #RRGGBB 写法');
            project.inkColor = hex;
          }
          if (st.animSpeed !== undefined && st.animSpeed !== null) {
            const n = Number(st.animSpeed);
            if (!Number.isFinite(n) || n < 0.25 || n > 3) throw new Error('动画速度要在 0.25 到 3 之间');
            project.animSpeed = n;
          }
          if (st.fxScale !== undefined && st.fxScale !== null) {
            const n = Number(st.fxScale);
            if (!Number.isFinite(n) || n < 0.5 || n > 1.6) throw new Error('特效大小要在 0.5 到 1.6 之间');
            project.fxScale = n;
          }
          if (st.font) project.font = String(st.font).trim();
        }
        const res = await fetch(cfg.native.replace(/\/$/, '') + '/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project }) }).catch(e => { throw new Error(friendlyNetError(e, cfg.native)); });
        const body = await res.json();
        // Agent 提交的也要记下来，刷新后能接回来。
        if (body && body.id) {
          try { localStorage.setItem('lumaExportJob', body.id); localStorage.setItem('lumaExportAt', String(Date.now())); } catch { /* 存不下算了 */ }
        }
        // 说清这次会不会叠卡，Agent 不用回头猜。
        if (opts && opts.mixOverlays === true) {
          body.willMixOverlays = (project.overlays || []).length > 0;
          body.overlayCount = (project.overlays || []).length;
          if (!body.willMixOverlays) body.note = '工程里没有动效卡，这次只出场景';
        }
        return body;
      },
      async renderStatus(id) {
        const cfg = localConfig();
        if (!cfg || !cfg.native) throw new Error('本机出片服务没有配置');
        if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(id)) throw new Error('任务号无效');
        const res = await fetch(cfg.native.replace(/\/$/, '') + '/api/job/' + encodeURIComponent(id)).catch(e => { throw new Error(friendlyNetError(e, cfg.native)); });
        const body = await res.json();
        // 把 HTTP 状态一并给出，Agent 才能区分「任务不存在」和「任务正常但还没完成」。
        return Object.assign({ httpStatus: res.status, taskGone: res.status === 404 }, body);
      },
      replaceProject(input) {
        if (!S.project) throw new Error('请先打开工作台');
        const next = validateProject(input);
        commit(() => { S.project = next; S.time = 0; S.sel = null; S.tab = 'make'; setPlaying(false); });
        return { ok: true, name: next.name, scenes: next.scenes.length, overlays: next.overlays.length };
      },
      /* 设置全局样式（强调色/文字色/动画速度/特效大小/字体）。
         Agent 想出一支统一配色的片子，靠逐张改参数太慢；这里一次改全部。
         不传的值保持原样，传 null 表示恢复默认。
         返回实际生效的值，Agent 不用回头猜。 */
      setGlobalStyle(style) {
        if (!S.project) throw new Error('请先打开工作台');
        if (!style || typeof style !== 'object') throw new Error('没有给出要改的样式');
        const applied = {};
        const has = k => Object.prototype.hasOwnProperty.call(style, k);
        commit(() => {
          if (has('accent')) {
            const hex = String(style.accent || '').trim();
            if (hex && !/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('强调色要用 #RRGGBB 写法');
            let n = 0;
            if (hex) n = applyAccentToAll(hex);
            applied.accent = hex; applied.accentCards = n;
          }
          if (has('ink')) {
            const hex = String(style.ink || '').trim();
            if (hex && !/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('文字色要用 #RRGGBB 写法');
            if (hex) S.project.inkColor = hex; else delete S.project.inkColor;
            applied.ink = hex || null;
          }
          if (has('animSpeed')) {
            const n = Number(style.animSpeed);
            if (!Number.isFinite(n) || n < 0.25 || n > 3) throw new Error('动画速度要在 0.25 到 3 之间');
            if (n === 1) delete S.project.animSpeed; else S.project.animSpeed = n;
            applied.animSpeed = n;
          }
          if (has('fxScale')) {
            const n = Number(style.fxScale);
            if (!Number.isFinite(n) || n < 0.5 || n > 1.6) throw new Error('特效大小要在 0.5 到 1.6 之间');
            if (Math.abs(n - 1) < 0.001) delete S.project.fxScale; else S.project.fxScale = n;
            applied.fxScale = n;
          }
          if (has('font')) {
            const f = String(style.font || '').trim();
            if (f && !FONT_CHOICES.some(([k]) => k === f)) throw new Error('字体只能是：' + FONT_CHOICES.map(([k]) => k || '默认').join('、'));
            if (f) S.project.font = f; else delete S.project.font;
            applied.font = f || null;
          }
        });
        return Object.assign({ ok: true }, applied);
      },
    });
    // 暴露给验收脚本
    window.__LumaApp = {
      state: S, enter: enterApp, exit: exitApp, render, repaint, drawFrame, lint, duration,
      addCard, addScene, loadDemo, exportJSON, exportFrame, exportFrames, validateProject, srtToProject,
      // 供 Agent 与验收使用：把当前工程换算成原版可出片的格式
      toOriginalProject, sceneDuration, WEB_TO_ORIGINAL, translateParams, sceneControls, effectDef,
      cardCount: Object.keys(CARDS).length, showcaseCount: Object.keys(SHOWCASE).length,
      nativeCount: Object.keys(NATIVE).length, groups: GROUPS.length,
      version: (D.source || {}).overlayStudio || D.version,
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
