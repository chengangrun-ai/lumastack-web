# Agent 调用说明

更新日期：2026-11-11。面向任何想调用叠光的 Agent。

## 两条路，先选一条

| 你的情况 | 用哪条 |
|---|---|
| 能操作浏览器页面（本地或远程都行） | **路一：网页内接口** `window.LumaAgent` |
| 只能跑命令 / 走 MCP 协议 | **路二：MCP 桥** `agent-bridge/bridge.mjs` |
| 想真正出片 | 两条路都能出，都靠本机出片服务 |

两条路都在本机跑，都不联网，都不需要登录。

## 前置：启动服务

```bash
cd gongzi-web
node start.mjs --template <模板包目录>
```

会同时起网站（18765）和出片服务（18770），并自检输出：

```
自检：模板包 正常｜python 音频库 正常｜浏览器 正常
可以开始用了。
```

看到这句就说明服务就绪。只用网页内接口时可以不启动出片服务，但那样只能编辑、不能出完整成片。

---

## 路一：网页内接口

打开 `http://127.0.0.1:18765/#app`，在页面里调用 `window.LumaAgent`。

### 读取类（不改任何东西）

```js
// 能力清单：有哪些操作、出片服务在不在、哪些限制
window.LumaAgent.manifest();

// 30 张动效卡 + 27 组场景 + 502 项素材的目录
window.LumaAgent.catalog();

// 27 组场景的时长、字段数、需要几个媒体位
window.LumaAgent.scenes();

// 当前工程的副本（改了不影响原工程）
const project = window.LumaAgent.getProject();
```

`manifest()` 返回的关键信息：

```json
{
  "version": 2,
  "operations": ["catalog","getProject","validateProject","replaceProject","scenes","renderCheck","render","renderStatus"],
  "nativeRender": { "available": true, "endpoint": "http://127.0.0.1:18770" },
  "mcpBridge": { "available": true, "tools": ["native-health","native-scenes","native-check","native-render","native-status"] }
}
```

### 修改类（会真的改工程）

```js
// 校验（不修改）
window.LumaAgent.validateProject(project);

// 替换整个工程（会保存到本机存档）
window.LumaAgent.replaceProject(project);

// 一次设定整支片子的统一样式（会改工程并保存）
window.LumaAgent.setGlobalStyle({
  accent: '#e88686',     // 强调色：批量改写所有卡的 accent 参数
  ink: '#ffd9c9',        // 正文色
  animSpeed: 1.25,       // 动画倍速 0.25~3，1 是原速
  fxScale: 0.9,          // 特效整体大小 0.5~1.6，1 是原样
  font: 'Geist',         // 字族：Geist / PuHuiTi / Anton
});
```

`setGlobalStyle` 只改你传了的项，其余保持原样。传 `null` 表示恢复该项默认。
非法值会直接报错，不会静默改错。

### 出片类

```js
// 预检：能不能被引擎接受，不渲染
await window.LumaAgent.renderCheck({ useDemoMedia: true, textPolicy: 'strict' });

// 提交出片，返回任务号
const job = await window.LumaAgent.render({ useDemoMedia: true });
// → { ok: true, id: '43fd6d09-...', statusUrl: '/api/job/...' }

// 查进度
await window.LumaAgent.renderStatus(job.id);
// → { httpStatus: 200, status: 'running', progress: 42, message: '渲染中 3.2 / 8 秒' }
// → 完成时带 url；任务不存在时 httpStatus: 404, taskGone: true
```

### 五个出片选项

| 选项 | 取值 | 作用 |
|---|---|---|
| `useDemoMedia` | `true` / `false` | 缺媒体素材时，用仓库自带的 264 张品牌帧补齐。默认跟随界面开关 |
| `textPolicy` | `'strict'` / `'clip'` | 文字超限时：`strict` 只报告并给缩短预览；`clip` 明确选择后才按限制缩短出片数据（工程原文不动） |
| `renderQuality` | `50`–`100` | 截图质量。默认 `80`（比原版 96 快约 18%、体积只 56%）；`96` 是原版画质 |
| `mixOverlays` | `true` / `false` | 是否把工程里的动效卡也叠进成片。默认 `false`（只出场景）。设为 `true` 时，画面和卡合成一个 mp4 文件，不用再去剪辑软件对轨 |
| `style` | 对象 | 一次设定这支片子的统一样式（强调色/文字色/倍速/大小/字体）。**只影响这次提交，不改工作台里正在编辑的工程** |

**关于 `style`**：

```js
await window.LumaAgent.render({
  style: { accent: '#e88686', ink: '#ffd9c9', animSpeed: 1.25, fxScale: 0.9, font: 'Geist' },
});
```

| 字段 | 取值 | 作用 |
|---|---|---|
| `accent` | `#RRGGBB` | 批量改写所有卡的强调色 |
| `ink` | `#RRGGBB` | 正文颜色 |
| `animSpeed` | `0.25`–`3` | 动画倍速，1 是原速 |
| `fxScale` | `0.5`–`1.6` | 特效整体大小，1 是原样 |
| `font` | `Geist` / `PuHuiTi` / `Anton` | 字族 |

不传的项保持原样，非法值直接报错。**它不会改你手头正在编辑的工程**——Agent 不该偷偷改用户的工程。

**关于 `mixOverlays`**：

- 只对「完整成片」这条路有效（`/api/render`）。透明动效层 PNG 序列本来就是出卡，不受影响。
- 工程里没有 `overlays` 时，设了也没用，会照常只出场景。
- 耗时：叠卡约 **0.1 秒/帧**。18 秒的片子（1080 帧）约多花 2 分钟。完全没卡的帧会复用同一张透明图，能省一截。
- 叠卡失败不会让整条片子白出：已经渲好的场景成片会保留，失败原因写在任务的 `overlayError` 里。
- 成功时任务里会有 `overlaid: { cards, frames, screenshots, seconds }`，说明叠了几张、多少帧、花了多久。
- 卡都在片子时长之外、或类型这个版本不认识时，会**跳过而不报错**，原因写在 `overlaySkipped` 里。

**提交前先预知结果**：`renderCheck({ mixOverlays: true })` 会多返回一个 `mixPreview`：

```json
{
  "mixPreview": {
    "cards": 2,
    "willMix": true,
    "activeCards": 2,
    "note": "出片时会叠 2 张卡"
  }
}
```

`willMix: false` 时 `note` 会说明为什么（没有卡 / 卡都在片子之外）。**建议先用它确认，再提交出片**——免得等几分钟才发现卡没叠上。

**提交后的返回**：

```json
{ "ok": true, "id": "...", "willMixOverlays": true, "overlayCount": 2 }
```

工程里没有卡时会多一个 `note: "工程里没有动效卡，这次只出场景"`。

**显式传的值优先于界面开关**，不会被界面盖掉。

---

## 路二：MCP 桥

```bash
node agent-bridge/bridge.mjs --native http://127.0.0.1:18770
```

只配 `--native` 就能出片，**不需要桌面软件**。要连桌面版再加 `--connection <连接文件路径>`。

MCP 客户端配置示例：

```json
{
  "mcpServers": {
    "lumastack": {
      "command": "node",
      "args": ["<绝对路径>/gongzi-web/agent-bridge/bridge.mjs",
               "--native", "http://127.0.0.1:18770"]
    }
  }
}
```

### 11 个工具

**走开源引擎（不需要桌面软件）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `native-health` | 无 | 自检模板包、python 音频库、浏览器；同时报并发与磁盘占用 |
| `native-scenes` | 无 | 27 组场景，含每组每个媒体位要几张 |
| `native-check` | `project`，可选 `useDemoMedia` / `textPolicy` | 预检，不渲染 |
| `native-render` | 同上 | 提交一次出片，返回任务号 |
| `native-status` | `id` | 查进度与成片地址 |

**走桌面软件（可选，需要连接文件）**

`catalog` / `resolve` / `validate` / `prepare` / `render` / `status`

没配连接文件时这些会明确报错并指向 `native-` 系列，不会静默失败。

### 工程对象长什么样

```js
{
  name: '工程名',                    // 最多 45 字
  useDemoMedia: false,               // 缺素材时是否用演示图补齐
  textPolicy: 'strict',              // 文字超限策略
  renderQuality: 80,                 // 50 到 100

  scenes: [
    {
      id: 's1',                      // 唯一标识，不能重复、不能空
      sceneId: 'B1',                 // 场景类型，见 native-scenes
      name: 'B1',
      duration: 8,                   // 纯文字场景可用源时长；不能自己乱改
      params: {
        keyword: '叠光',              // B1 用 basic 字段
        explanation: '把想法变成清晰的画面',
        // 其他场景用 content/ 前缀：'content/S03.text001': '...'
      }
    }
  ],

  overlays: [                        // 动效卡（网页叠加层，不参与完整成片）
    { id: 'o1', kind: 'ring-metric', start: 1, end: 7, params: { value: 82 } }
  ],

  userMedia: {                       // 用户自己的素材（data URL）
    mine: { data: 'data:image/png;base64,...' }
  }
}
```

**`id` 和 `sceneId` 是两个不同的东西**：`id` 是这条片段的唯一编号（自己起，不能撞），`sceneId` 是场景类型（从 `native-scenes` 里选）。

写错了会报「工程存在空白或重复的片段编号」。

---

## 三条硬规矩

### 0. 两种打开方式都能用

| 打开方式 | 出片能否用 | 说明 |
|---|---|---|
| `http://127.0.0.1:18765/` | 能 | 推荐，双击 `start.mjs` 启动后自动打开 |
| 直接双击 `index.html`（`file://`） | 能 | 编辑、预览、出片全可用；出片服务需另外启动 |

`file://` 情况下浏览器发的 `Origin` 是字符串 `null`，出片服务默认接受本机直开的页面。

**想关掉这个放行，用 `node start.mjs --no-file`**（等价于 `--allow-file 0`），代价是双击 html 时出片不可用。启动时报一行「注意：已关闭 file:// 直开调用」。

**安全取舍**：放行 `null` 意味着任何发 `null` Origin 的页面都能调本机服务（极少数远程站点里的沙箱 iframe 会这样）。服务只监听 `127.0.0.1`，且只做渲染，不会读写你的文件。介意的话用 `--allow-file 0`，代价是双击 html 时出片不可用。

### 1. 文字超限不会偷偷改

原版画面每个字段有硬字数限制（关键词 8 字、标题 45 字、要点每行 18 字等）。超了返回：

```json
{
  "ok": false,
  "code": "TEXT_INPUT_INVALID",
  "needsConfirmation": true,
  "issues": [ /* 哪里超了、现在是什么、若缩短是什么 */ ],
  "adjustments": [ /* 采用 clip 后会变成什么 */ ],
  "confirmHint": "确认按限制缩短后，把 textPolicy 设为 clip 再提交一次"
}
```

**Agent 应该把 `issues` 转述给用户，让用户决定，不要自作主张改成 `clip`。**

### 2. 出片很慢，别重复提交

| 片子长度 | 大约要等 |
|---|---|
| 5 秒 | 2 分钟 |
| 15 秒 | 8 分钟 |
| 46 秒 | 10 分钟 |

倍率不是固定的：纯文字场景约 12 倍，含大量媒体位可到 40 倍。

`native-render` / `render` 每调一次都真的启动一次渲染。失败时提示里会写「任务可能已提交，先查询，勿重复提交」。**同一请求 id 只处理一次。**

### 3. 服务只在本机

两条路都只能调 `127.0.0.1`。纯云端 Agent 没有你电脑的访问权，需要本机接力。

---

## 一条命令自检

```bash
# 桥是否可用
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
  | node agent-bridge/bridge.mjs --native http://127.0.0.1:18770
```

正常会返回 `serverInfo.name = "gongzi-agent-bridge"`。

## 出错了怎么读

| 现象 | 含义 | 怎么办 |
|---|---|---|
| `连不上本机出片服务` | 服务没启动 | 跑 `node start.mjs` |
| `来源不被允许` | 页面地址不在白名单 | 用 `http://127.0.0.1:18765/` 打开，或给服务加 `--origin` |
| `code: TEXT_INPUT_INVALID` | 文字超限 | 把 issues 给用户看，等他决定 |
| `needsConfirmation: true` | 需要用户确认 | 同上 |
| `taskGone: true` | 任务被清理或服务重启过 | 重新提交 |
| `场景数量超了：你放了 N 个，最多 30 个` | 超上限 | 删场景 |
| `总时长 X 秒，超过 10 分钟上限` | 超上限 | 删场景或拆两条 |

## 完整示例：从零到出片

```js
const A = window.LumaAgent;

// 1. 看有哪些场景
const scenes = A.scenes();

// 2. 造一个工程（注意 id 和 sceneId 都要给，id 不能重复）
const project = A.getProject();
project.name = '我的片子';
project.scenes = [
  { id: 's1', sceneId: 'B1', name: 'B1', duration: 8, params: { keyword: '开场', explanation: '三分钟讲清楚一件事' } },
  { id: 's2', sceneId: 'S03', name: 'S03', duration: 8.033333333333333, params: {} },
];
project.overlays = [];

// 3. 校验并应用
A.validateProject(project);
A.replaceProject(project);

// 4. 预检
const check = await A.renderCheck({ useDemoMedia: false });
if (!check.ok) return console.log('预检没过：', check.error);

// 5. 出片
const job = await A.render({ useDemoMedia: false });

// 6. 等
for (let i = 0; i < 200; i++) {
  await new Promise(r => setTimeout(r, 5000));
  const st = await A.renderStatus(job.id);
  if (st.taskGone) return console.log('任务丢了，重新提交');
  if (st.status === 'done') return console.log('成片：', st.url);
  if (st.status === 'error') return console.log('失败：', st.error);
}
```

## 已知限制

- 出片只能出 H.264 MP4，没有 ProRes
- 没有云端渲染队列
- 没有人像 / 人脸追踪（原版付费功能）
- 预览 WebM 是按真实时间录的，录 60 秒就要等 60 秒
- 网页内接口只在本页面打开时可用
