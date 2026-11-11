# 叠光 LumaStack

把「公子视频屋」桌面版改造成的纯静态网页工作台。

- 线上：https://chengangrun-ai.github.io/lumastack-web/（**还是旧版，本轮改动尚未部署**）
- 仓库：https://github.com/chengangrun-ai/lumastack-web
- **一条命令启动**：`node start.mjs --template <模板包目录>`（网站 + 出片服务一起起，并自检依赖）
- 本地预览：`node serve.mjs 18765`，打开 `http://127.0.0.1:18765/`
- 本机出片：`node assets/native-render.mjs --template <模板包目录> --chrome <浏览器路径>`
- Agent 接口：`node agent-bridge/bridge.mjs --native http://127.0.0.1:18770`（MCP stdio，11 个工具）

## 依赖

| 需要 | 用途 | 装法 |
|---|---|---|
| Node.js | 网站、出片服务、Agent 桥 | 已装 |
| python + numpy + pyloudnorm | 音轨响度处理 | `pip install numpy pyloudnorm` |
| ffmpeg | 合成 H.264 + AAC | 需在 PATH |
| Chromium 内核浏览器 | 逐帧截图 | 自动查找 Chrome / Edge / ego |

## 出片不依赖桌面软件

开源模板包自带完整出片能力，`adapter.py` + `render.mjs` + `mix.py` 即可出 1080p60 带声音成片。
只需要 node、python（含 numpy / pyloudnorm）、ffmpeg、一个 Chromium 内核浏览器。

实测规格与原桌面软件一致：1920×1080 / 60fps / 480 帧 / H.264 + AAC 48kHz 立体声 / mean −32.0 dB。
详见 `../gongzi-web-test/开源直出验证.md`。

27 组场景实测：**不补素材 12 组可出片**，**用仓库自带演示图片补齐后 27 组全部可出片**。
网页「导出」面板有开关，任务结果会写明用了多少个演示媒体位。详见 `../gongzi-web-test/场景可用状态.md`。

已实测出片的媒体场景：A（62 张图，235 秒）、B（16 个媒体位，1044 秒）、S14（录屏位，1295 秒）。

## 给 Agent 用

| 路 | 入口 | 说明 |
|---|---|---|
| MCP 桥 | `agent-bridge/bridge.mjs` | 11 个工具，其中 5 个 `native-` 前缀走开源引擎，**不需要桌面软件** |
| 网页内接口 | `window.LumaAgent` | 8 个操作，含 `renderCheck` / `render` / `renderStatus` |

`useDemoMedia` 显式传了就以它为准，不会被界面开关盖掉。

**文字超限**：原版画面每个字段有硬字数限制。超了不会偷偷截短，会返回结构化问题（`issues`）和「若缩短会变成什么」（`adjustments`）。确认后把 `project.textPolicy` 设为 `clip` 再提交一次，工程原文不变。详见 `../gongzi-web-test/文字超限处理验证.md`。

**用户自己的素材**：网页绑定图片后，`nativeRequest` 会把字节读成 data URL 放进 `project.userMedia`，服务落地成真实文件再交给模板包。支持 `params.mediaKey`（一份图铺到所有媒体位）和 `params.media[位名]`（精确绑定）。`blob:` 地址在服务端无效，已在网页端转换。详见 `../gongzi-web-test/用户素材端到端验证.md`。

**两种打开方式都能用**：`http://127.0.0.1:18765/` 或直接双击 `index.html`。后者（`file://`）浏览器发的 `Origin` 是 `"null"`，出片服务默认放行；介意的话用 `node start.mjs --no-file` 关掉。详见 `../gongzi-web-test/文件模式可用性.md`。

**改完代码怎么验**：`cd ../gongzi-web-test && node run-all.mjs`，约 9 秒跑完 12 项检查（语法、文字、素材、边界、桥、预检、校验双向、文案、格式提示、Agent 犯错提示等）。加 `--full` 再跑真出片。详见 `../gongzi-web-test/一键回归.md`。详见 `agent-bridge/README.md`。

## 名字

叠光 LumaStack。取「把动效层叠在口播原片上」的意思。原桌面程序与旧工程保持不动，网页版是独立目录。

## 来源（都用最新版）

| 来源 | 版本 | 时间 | 许可 | 取了什么 |
|---|---|---|---|---|
| [jeszhou/overlay-studio](https://github.com/jeszhou/overlay-studio) | v1.2.0，提交 e35e1aff | 2026-10-17 | 自定义免费使用协议 | 20 张动效卡、11 个用途分组、编排体检规则、15 个 CC0 音效、28 秒示例编排、SRT 编排思路 |
| [motiontemplates/385712](https://github.com/motiontemplates/385712) | 0.2.7-open-beta，提交 9dfbe7d7 | 2026-10-19 | MIT | 27 组科技场景结构、B1–B4 四种文字表达、参数契约、字体与音效机制 |
| 本机公子视频屋 | 提交 080a44e9，安装版 v7 | 2026-10-30 | 本机改造 | 7 页工作台骨架、`.ms-app` 视觉令牌、6 张社区扩展卡、6 个官方扩展示例、资源目录、工程 JSON 结构 |
| MotionGit 官网 | 更新于 2026-10-30，25 个版本 | 2026-10-30 | 页面观察 | 确认公开版与官网个人版的差异，官网独有项未搬进网页版 |

REA 静态分析证据：`ev_60d2a81da7ccf6c75966427dd7bd529210939a8a6f20944488e2053d94080493`（39 个文件、22 个 JS、74614 个语法节点），确认 .motion 原版技术栈是 playwright-core 驱动 Chrome 逐帧 `renderAt(t)` 截帧喂 ffmpeg，配 Python 音效合成与 adapter.py 的 JSON Schema 校验。B1–B4 用 Canvas 2D 等价重建，逐帧按时间真实绘制。

详细审计报告在 `../research/gongzi-source-audit.md` 与 `../research/opensource-latest-audit.md`。

## 目录

```
index.html                 落地页 + 工作台容器
serve.mjs                  本地静态服务（多线程，中文路径可用）
assets/
  landing.css              落地页样式，遵守 landing-page-design
  app.css                  工作台样式，沿用改造版 .ms-app 令牌
  app.js                   工作台逻辑：状态、时间轴、渲染、导入、体检、导出、出片
  cards.js                 30 张动效卡 + 6 个官方示例 + 27 组场景的 Canvas 渲染器
  media-storage.js         用户素材的 IndexedDB 持久化，重开页面能恢复
  native-render.mjs        本机出片服务（开源模板包直接渲染，不需要桌面软件）
  local-relay.mjs          可选：转发到桌面软件 Agent 接口（不使用软件时不需要）
  bundle.js                离线数据契约（由 build-bundle.cjs 生成）
  favicon.svg
  fonts/                   Geist / Geist Mono / Noto Sans SC / Anton
public/
  data/                    场景目录、示例元数据、名称表、示例编排
  sfx-default/             15 个 CC0 默认音效
agent-bridge/
  build-contract-from-source.mjs  从 GitHub 源码解析出 27 场景 / 26 卡的契约
  original-contract.json          解析产物（场景时长、字段、媒体位、卡片参数）
  bridge.mjs                      本机 MCP stdio 桥，供任意 MCP Agent 调用
  probe-all-through-engine.mjs    逐个场景验证能否被引擎接受
build-bundle.cjs           重新生成离线数据契约的脚本
```

## 功能清单

打开工作台后左侧 7 个页面：制作、模板库、素材、音效、官方扩展示例、使用流程、设置。

- 30 张动效卡（26 张自有 + 4 张官方扩展示例），16 个用途分组，每张都有真实逐帧动画和可改参数；参数契约与原版一致
- 27 组科技场景全部可加入工程，模板库逐个标出「可直接出片」或「需要素材」
- 6 个官方扩展示例，独立参数面板与独立播放
- 1920×1080 / 60fps 画布，按时间逐帧绘制；空格播放、拖动时间轴、参数改动实时生效
- 场景轨 + 动效层双时间轴，选中、复制、前移后移、删除、撤销重做
- 编排体检规则，可逐条忽略
- SRT 导入：逐句保留原文与时间，不编造数字或结论
- 导入导出工程 JSON；原版 `gongzi-merged` 工程可无损打开，动效层改完仍写回原格式
- 上传素材存入 IndexedDB，重开页面自动恢复
- 15 个默认音效试听与自动配对
- 导出：当前帧 PNG、逐帧透明 PNG 序列 ZIP、无声 WebM 预览、工程 JSON
- **完整成片**：交给本机出片服务，用开源引擎出 1080p60 带声音的视频
- 亮暗跟随系统三档外观，本机自动保存，无账号无上传

## Agent 调用

两层，都只在本机：

1. `window.LumaAgent`：页面内 JavaScript 接口（catalog / getProject / validateProject / replaceProject），需要能操作这个页面。
2. `agent-bridge/bridge.mjs`：MCP stdio 桥，供任意支持 MCP 的 Agent 调用桌面软件的本机接口。用法见 `agent-bridge/README.md`。

## 已知边界

- 27 组场景里 12 组填文字即可出片，15 组必须先绑定你自己的图片或视频（原生场景内嵌媒体位）。
- 出片服务要手动启动一条命令；首次要装 playwright-core、numpy、pyloudnorm。
- 8 秒片约 200 秒出片，长片更慢。
- 官网个人包里的竖屏、人脸自动居中、素材关联 API 需要登录与私有接口，未搬入。
- 正式 ProRes 4444 MOV 需要服务端 ffmpeg，本机版输出 H.264 MP4。
- 云端部署需要把出片链路做成服务端任务队列，目前只是本机服务。


## 许可说明

overlay-studio 上游是自定义「免费使用、禁止转售、禁止作为对外同类服务」协议，不是 MIT；MotionGit 385712 模板包是 MIT；15 个默认音效是 CC0；字体是 OFL。部署前按自身场景核对上游条款。本项目代码为本次重建产物。
