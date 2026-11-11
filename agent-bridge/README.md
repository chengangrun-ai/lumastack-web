# 本机 Agent 桥（MCP stdio）

让任何支持 MCP 的 Agent（Claude Code、Codex、Cursor 等）通过标准协议调用本机的叠光能力。

## 两条后端

| 后端 | 工具前缀 | 需要什么 |
|---|---|---|
| **开源出片服务** | `native-` | 只要跑一条 `node assets/native-render.mjs`，**不需要桌面软件** |
| 桌面软件 Agent 接口 | 无前缀 | 需要公子视频屋在运行，并给它自己的连接文件 |

只配 `--native` 就能出片；两种一起配也行，桥会按工具名分发。

## 它做什么

桥自己不含渲染能力，只做协议翻译。开源那条把 MCP 调用转给 `assets/native-render.mjs`；桌面那条转给安装版的本机接口。两条都在本机，都不联网，桥不复制也不外传你的工程和素材。

```
MCP Agent ──stdio JSON-RPC──▶ bridge.mjs ──┬─▶ native-render.mjs（开源引擎出片）
                                           └─▶ 公子视频屋（可选，本机 HTTP + 令牌）
```

## 前置条件

- Node.js（桥与出片服务都只用内置模块，桥不需要装依赖）
- 出片需要 python（含 numpy / pyloudnorm）、ffmpeg、一个 Chromium 内核浏览器

## 接入方式

只出片（推荐，不需要桌面软件）：

```json
{
  "mcpServers": {
    "lumastack": {
      "command": "node",
      "args": [
        "C:\\Cami chan\\dsh工作塔台\\gongzi-web\\agent-bridge\\bridge.mjs",
        "--native",
        "http://127.0.0.1:18770"
      ]
    }
  }
}
```

再带上桌面软件（可选）：

```json
{
  "mcpServers": {
    "lumastack": {
      "command": "node",
      "args": [
        "C:\\Cami chan\\dsh工作塔台\\gongzi-web\\agent-bridge\\bridge.mjs",
        "--native", "http://127.0.0.1:18770",
        "--connection", "C:\\Users\\你\\AppData\\Roaming\\GongziVideoStudio\\agent-connection.json"
      ]
    }
  }
}
```

也可以用环境变量 `LUMA_NATIVE_URL` / `GONGZI_AGENT_CONNECTION`。

## 工具

### 开源出片（不需要桌面软件）

| 工具 | 参数 | 说明 |
|---|---|---|
| `native-health` | 无 | 自检模板包、python 音频库、浏览器；同时报并发与磁盘占用 |
| `native-scenes` | 无 | 27 组场景的时长、字段数、每个媒体位要几张 |
| `native-check` | `project`，可选 `useDemoMedia` / `textPolicy` | 预检能否出片，不渲染；缺字段、缺素材、文字超限都会列出 |
| `native-render` | `project`，可选 `useDemoMedia` / `textPolicy` | **提交一次出片**，返回任务号 |
| `native-status` | `id` | 查询进度与成片地址 |

两个可选参数：

| 参数 | 取值 | 作用 |
|---|---|---|
| `useDemoMedia` | `true` / `false` | 缺媒体素材时用仓库自带品牌帧补齐（会明确报告用了几个位） |
| `textPolicy` | `'strict'` / `'clip'` | 文字超限时：`strict` 只报告并给缩短预览；`clip` 明确确认后才按限制缩短出片数据，工程原文不动 |

### 桌面软件（可选）

| 工具 | 参数 | 说明 |
|---|---|---|
| `catalog` | 无 | 读本机资源目录 |
| `resolve` | `query`，可选 `scope` | 按新名、旧名或原编号查资源 |
| `validate` | `project` | 校验工程 |
| `prepare` | `project` | 生成真实预览页 |
| `render` | `project` | 启动一次导出 |
| `status` | `id`（UUID） | 查询导出任务 |

出片与导出每调用一次都真的启动一次任务。失败时桥会明确提醒「任务可能已提交，先查询，勿重复提交」，不会自动重试。同一请求 id 只处理一次。

## 文字超限怎么处理

原版画面每个字段有硬字数限制。超了返回结构化问题：

```json
{
  "ok": false,
  "code": "TEXT_INPUT_INVALID",
  "needsConfirmation": true,
  "issues": [{ "sceneId": "B1", "field": "basic/keyword", "before": "...", "after": "...", "message": "..." }],
  "adjustments": [ /* 若采用 clip 会变成什么 */ ],
  "confirmHint": "确认按限制缩短后，把 textPolicy 设为 clip 再提交一次"
}
```

**Agent 应该把 `issues` 转述给用户，等用户确认，不要自己改成 `clip`。**

## 并发与磁盘

- 同时最多跑 2 个任务（实测这台机器 2 个最快，4 个反而更慢还会崩），超出的排队
- 出片成功后只留最终成片，中间物自动清理
- 只保留最近 10 个任务，更早的删掉（`--keep N` 可调）
- `/api/health` 里的 `disk` 字段可查当前占用

## 安全边界

- 连接文件与出片服务地址都必须显式给出，不扫磁盘、不猜路径。
- 两者地址都必须是 `127.0.0.1` 或 `localhost`。
- 令牌只放在请求头里，不会出现在任何响应、日志或输出中。
- 工具参数白名单校验：未知工具、未知字段、非法任务号都会被拒绝。
- 没配连接文件时，桌面相关工具会明确报错并指向 `native-` 系列，不会静默失败。

## 局限

- 都是**本机**桥。纯云端 Agent 没有你电脑的访问权，接不了，需要另做本机接力，目前没有。
- 桥不启动、不关闭任何服务与软件，只发请求。
- 15 秒的片可能渲染二十多分钟，媒体位越多越慢。

## 测试

```bash
cd gongzi-web
node --test agent-bridge/bridge.test.mjs            # 离线测试，用临时假服务
node agent-bridge/verify-real.mjs <连接文件路径>      # 真机联调（桌面软件那条）
node ../gongzi-web-test/test-agent-chain.mjs         # 完整链路：桥 → 出片服务 → 真视频
```

