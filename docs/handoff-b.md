# B 线交付说明：采集与模型接入

> 范围：`electron/**`（main / preload / services）与 `shared/**` 的接口契约。
> 状态：两条链路可在本地跑通，单元测试覆盖关键不变量；真实模型与打包尚未做外网冒烟。

## 一、能力清单

| 能力              | 状态 | 说明                                                            |
| ----------------- | ---- | --------------------------------------------------------------- |
| 对话请求管线      | 完成 | 组装 → 有效选择 → 配对校验 → 流式调用 → 落盘 → 下一轮续接       |
| BYO API 配置      | 完成 | OpenAI 兼容 base URL / model / 温度 / max tokens / 流式开关     |
| API Key 安全存储  | 完成 | Electron `safeStorage` 密文落盘；不可用时仅进程内存，绝不写明文 |
| 反向代理          | 完成 | 只绑 `127.0.0.1`，请求/SSE 原样透传，捕获失败不影响转发         |
| 帧与 sidecar 存储 | 完成 | 会话、帧体、帧索引、标注分离；原子写、索引损坏可重建、容量淘汰  |
| IPC handlers      | 完成 | 统一 `IpcResult`，参数校验，调用来源校验                        |
| 主进程与生命周期  | 完成 | 单实例、窗口安全策略、退出时停止代理并取消在途请求              |
| 导出              | 完成 | Markdown 快照与可重放 seed.json，导出前强制结构校验             |

## 二、目录

```
shared/
  types.ts       领域模型 + IPC 数据契约
  engine.ts      C 线纯函数契约（B 只依赖接口）
  ipc.ts         通道常量、window.api 类型

electron/
  main.ts        生命周期、服务装配、代理帧入库
  ipc.ts         IPC 注册与参数校验
  preload.ts     contextBridge 暴露 window.api
  services/
    config.ts        配置规范化 / 读写 / 连通性测试
    secret-store.ts  FileSecretStore（密文 + 内存降级）
    safe-storage.ts  Electron safeStorage 适配（仅 main 引用）
    session-store.ts 会话 / 帧 / 索引 / 标注 / 移动 / 淘汰
    json-store.ts    原子 JSON 写、损坏隔离、串行化 Mutex
    wire.ts          OpenAI wire <-> 内部模型
    upstream.ts      流式 Chat Completions 客户端
    sse.ts           增量 SSE 解码
    usage-sniffer.ts 旁路嗅探代理响应 usage
    chat-pipeline.ts 对话编排
    proxy.ts         回环反向代理
    engine/          C 引擎注入点 + 临时参考实现
    export.ts        导出内容构建

tests/           B 侧测试（48 个用例）
```

## 三、数据布局

数据目录默认 `app.getPath('userData')`；开发/测试可用环境变量 `ACV_DATA_DIR` 覆盖。

```
sessions.json                      会话元数据（含 frameCount、system）
frames/<sessionId>/index.json      帧摘要，列表页只读这个
frames/<sessionId>/<frameId>.json  完整帧（system / tools / messages / usage / request / response）
sidecar/<sessionId>.json           标注：fingerprint -> keep/drop
config.json                        配置，绝不含凭证
secrets.bin                        API Key 密文（base64）
```

要点：

- 所有写入都是「临时文件 + rename」，避免半截 JSON；同一进程内用 `Mutex` 串行化。
- 索引缺失或损坏时，从帧体重建；损坏文件隔离为 `*.corrupt-<ts>`。
- 帧容量淘汰只删帧体与摘要，**sidecar 标注保留**，符合「标注不因淘汰静默失效」。
- 一条消息的 `id` 只标识本次出现；`fingerprint` 用于跨帧识别，是标注与匹配的键。

## 四、IPC 契约

所有方法返回 `{ ok: true, data }` 或 `{ ok: false, error }`，不跨进程抛异常。
事件统一走 `app:event`，按 `AppEvent.type` 分派。

| 通道                                          | 入参                                       | 返回 `data`             |
| --------------------------------------------- | ------------------------------------------ | ----------------------- |
| `app:info`                                    | —                                          | `AppInfo`（含 dataDir） |
| `config:read` / `config:update`               | — / `ConfigPatch`                          | `ConfigView`            |
| `config:set-api-key` / `config:clear-api-key` | `string` / —                               | `ConfigView`            |
| `config:test`                                 | —                                          | `{ latencyMs, models }` |
| `sessions:list`                               | —                                          | `Session[]`             |
| `sessions:create`                             | `SessionCreateInput?`                      | `Session`               |
| `sessions:update`                             | `{ sessionId, patch }`                     | `Session`               |
| `sessions:remove`                             | `sessionId`                                | `{ id }`                |
| `frames:list`                                 | `sessionId`                                | `FrameSummary[]`        |
| `frames:get`                                  | `{ sessionId, frameId }`                   | `CapturedFrame`         |
| `frames:move`                                 | `{ sessionId, frameIds, targetSessionId }` | `Session`               |
| `selection:read` / `selection:clear`          | `sessionId`                                | `SelectionFile`         |
| `selection:set`                               | `SelectionSetInput`                        | `SelectionFile`         |
| `chat:preview`                                | `ChatSendInput`                            | `ChatPreview`           |
| `chat:send`                                   | `ChatSendInput`                            | `ChatSendResult`        |
| `chat:cancel`                                 | `requestId`                                | `{ cancelled }`         |
| `proxy:status` / `proxy:start` / `proxy:stop` | — / `Partial<ProxyConfig>` / —             | `ProxyStatus`           |
| `export:markdown` / `export:seed`             | `sessionId`                                | `ExportResult`          |

事件：

```ts
type AppEvent =
  | { type: 'chat:delta'; requestId; sessionId; frameId; delta }
  | { type: 'chat:done'; requestId; sessionId; frameId; message; usage; finishReason? }
  | { type: 'chat:error'; requestId; sessionId; frameId; error }
  | { type: 'proxy:status'; status }
  | { type: 'frames:changed'; sessionId; reason: 'captured' | 'completed' | 'moved' | 'evicted' }
```

渲染层用法：

```ts
const res = await window.api.sessions.list()
if (!res.ok) return showError(res.error)

const unsubscribe = window.api.events.on((event) => {
  if (event.type === 'chat:delta') appendDelta(event.requestId, event.delta)
})
```

## 五、对话链路时序

1. `chat:preview`：创建/读取会话，取最新帧作为历史，拼接本轮输入；返回逐条决策、待丢弃指纹、校验结果。
2. `chat:send`：
   - 组装会话历史 + 本轮用户输入；
   - 合并 sidecar 得到有效选择；`auto` 直接应用，`suggest` 先返回 `needs_confirmation`；
   - `applyMatches` 只作用于历史，**本轮输入永不被自动丢弃**（避免同文误伤）；
   - 工具调用/结果成对级联删除；
   - 结构校验失败直接拒绝，返回精确定位；
   - 帧先以 `pending` 写入，再流式请求上游；
   - 每个 delta 通过 `chat:delta` 推送；
   - 成功写入 `ok` + assistant 消息 + usage；失败/取消写入 `error`/`aborted`，已生成的部分文本保留在帧里。
3. 下一轮以最新帧为基座：若成功则追加 assistant 回复；若失败/取消则保留其中的用户消息，避免输入丢失。
4. 同一会话同时只允许一个在途请求（`CONFLICT`）；`chat:cancel` 可中断。

## 六、代理链路

- `ProxyService.start()` 只监听 `127.0.0.1`，端口支持 `0`（测试时由系统分配）。
- 转发使用 `http`/`https` 原生流：请求 `pipe` 上游，响应 `pipe` 客户端；SSE 只 `flushHeaders`，不缓冲、不改写。
- 仅对 `*/chat/completions` 尝试捕获；请求体有 8MB 上限，超限只转发不捕获。
- usage 从响应尾部 64KB 旁路嗅探（`include_usage` 的最后一个 chunk），拿不到则用本地估算。
- 捕获、解析、落盘的任何异常都被吞掉并记 warning，不影响转发（fail-open）。
- 代理帧按本地日期归入 `ses_proxyYYYYMMDD` 会话；用户可通过 `frames:move` 手动合并到目标会话。

## 七、密钥与安全

- 密钥只在主进程读取，经 `Authorization: Bearer ...` 发往上游；不进入帧、配置、日志、导出。
- `config.provider.headers` 会过滤 `authorization` / `x-api-key` / `api-key` / `cookie` 等敏感头。
- 系统加密不可用时，`FileSecretStore` 仅在内存保存，并删除旧密文，避免下次启动误用。
- 渲染层开启 `contextIsolation`、`sandbox`、关闭 `nodeIntegration`；仅暴露白名单 API。
- IPC 校验调用来源（`file://` 或开发服务器同源）；窗口禁止任意导航，外链交给系统浏览器。

## 八、接 C 线引擎

B 只依赖 `shared/engine.ts` 的 `Engine` 接口，默认实现在
`electron/services/engine/stub.ts`，仅用于 C 交付前跑通链路，**不是最终语义**。

C 的 `shared/lib` 就绪后，在 `electron/main.ts` 启动时注入：

```ts
import { setEngine } from './services/engine'
import { createSharedEngine } from '../shared/lib'

setEngine(createSharedEngine())
```

如果 C 的签名与 `Engine` 不一致，以 `shared/engine.ts` 为准调整适配层，不要把 C 的实现细节散落到 B。
替换后重点回归：`fingerprint` 稳定性、`applyMatches` 的工具级联、`validate` 的错误定位、`buildSeed` / `buildMarkdown` 输出。

## 九、当前假设与限制

- 支持捕获 `POST */chat/completions`（OpenAI 兼容）与 `POST */messages`（Anthropic Messages）；
  两种协议均原样透传，代理只做旁路解析与 usage 嗅探，不做协议翻译。Responses API 尚未适配。
- 代理帧的导出（seed）目前仍按 OpenAI 请求体格式生成，Anthropic 帧导出后需自行转换。
- 工具定义与工具调用会被完整捕获、存储、导出，但应用内**不执行工具**；模型若返回工具调用，下一轮需要外部补齐工具结果，否则校验会拦截。
- 代理只捕获请求体；响应正文与 assistant 消息不入库，usage 为旁路嗅探结果。
- 代理帧按天分组；手动合并复用 `frames:move`，前端尚未提供批量选择 UI。
- 无自动重试、退避、限流；上游超时固定 5 分钟（可在 `HttpChatClient` 选项调整）。
- 配置中的代理端口/上游变更不会热重启，需要 `proxy:stop` 后再 `proxy:start`。
- 会话上下文由「最新帧 + 回复」派生，不做额外的 transcript 持久化；本地 transcript 数据源（README 3.2）属于 A/C 后续工作。
- token 逐条为启发式估算；总量优先使用 API usage。
- 单窗口、单实例；同一会话串行，不同会话可并行。

## 十、验证

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

本机验证（2026-12-03）：`tsc` / `eslint` / `vitest`（48 passed）/ `electron-vite build` 全绿。
本机未下载 Electron 二进制，未做真实窗口与真实模型的冒烟测试。

测试覆盖：

| 文件                          | 覆盖点                                                     |
| ----------------------------- | ---------------------------------------------------------- |
| `tests/sse.test.ts`           | 跨 chunk、CRLF、多字节、事件名/id                          |
| `tests/wire.test.ts`          | 请求解析、system 抽取、图片/工具块、wire 重建、多结果展开  |
| `tests/engine.test.ts`        | 指纹稳定性、估算、选择合并、工具级联、校验                 |
| `tests/upstream.test.ts`      | SSE 增量、usage、工具调用累积、非流式、HTTP 错误、取消     |
| `tests/config.test.ts`        | 配置规范化、敏感头过滤、密文落盘、连通性测试               |
| `tests/session-store.test.ts` | 会话/帧/淘汰/标注保留、会话基座、移动、索引重建            |
| `tests/proxy.test.ts`         | 透传、SSE、usage 嗅探、fail-open、非 chat 路径、base path  |
| `tests/chat-pipeline.test.ts` | 两轮续接、suggest 确认、显式覆盖、输入保护、校验拦截、取消 |
| `tests/export.test.ts`        | seed 过滤、Markdown、非法上下文拒绝、空会话                |

## 十一、下一步

1. 用真实供应商（OpenAI 或本地 Ollama/vLLM）跑一次对话与代理冒烟，校准 base URL 与错误提示。
2. 代理补响应侧捕获：assistant 消息、工具调用增量；仍须保持 fail-open 与不缓冲。
3. 增加重试/退避、超时配置、请求级日志（只记元数据，不记内容）。
4. A 线接入：设置页（Base URL / Key / 策略）、会话列表、帧时间线、keep/drop、suggest 确认、导出入口。
5. 打包验证：`npm run build:win` 需要 Electron 二进制与 NSIS 下载；确认 `safeStorage` 在安装版可用。
