# C 线交付说明：核心上下文引擎

> 范围：`shared/lib/**`（别名 `@shared`），纯 TS，无 Electron / React 依赖。
> 状态：全部纯函数与单测就绪；`Engine` 契约已由 `createSharedEngine()` 实现并成为默认实现。

## 一、能力清单

| 能力         | 入口                               | 说明                                                             |
| ------------ | ---------------------------------- | ---------------------------------------------------------------- |
| 消息指纹     | `fingerprint`                      | role + 内容块，对象键排序后 SHA-256 截 32 位，跨帧稳定           |
| token 估算   | `estimateTokens` / `usageFromWire` | ASCII 4 字 / 非 ASCII 每字 1 token；usage 解析统一入口           |
| 有效选择合并 | `mergeSelection`                   | 标注稀疏存储，摊平为 `fingerprint -> decision`                   |
| 自动匹配     | `applyMatches`                     | 只作用于 messages；工具调用/结果成对级联删除                     |
| 配对校验     | `validate`                         | 角色交替 / 空消息 / 工具配对，逐条带 `messageId` 与 `path`       |
| 请求体解析   | `parseChatRequestBody`             | OpenAI 兼容 wire ↔ 内部模型                                      |
| 导出         | `buildSeed` / `buildMarkdown`      | 可重放请求体 + 人类可读快照                                      |
| 会话归并     | `mergeAnnotations`                 | 标注冲突策略（newer/target/incoming-wins），由 `moveFrames` 调用 |

## 二、目录

```
shared/
  types.ts       领域模型 + IPC 数据契约（M0 冻结，本线只引用不修改）
  engine.ts      Engine 接口契约（B 只依赖接口）
  lib/
    guards.ts        isRecord（统一类型守卫，消除多份副本）
    blocks.ts        内容块守卫与纯转换
    fingerprint.ts   canonicalize + fingerprint（纯 JS SHA-256，无 node:crypto）
    sha256.ts        纯 TypeScript SHA-256（渲染层/主进程通用）
    tokens.ts        estimateTokens + normalizeUsage + usageFromWire
    message.ts       createMessage / messageText / messagePreview
    selection.ts     mergeSelection + applyMatches
    validate.ts      validate（精确定位）
    parse.ts         OpenAI wire <-> 内部模型
    export.ts        buildSeed + buildMarkdown
    session.ts       会话归并（mergeAnnotations）
    engine.ts        createSharedEngine 组装点
    index.ts         桶导出（`@shared/lib`）
    *.test.ts        每个模块的 Vitest 单测
```

## 三、B 线如何接入

`electron/services/engine/index.ts` 默认即 `createSharedEngine()`，`getEngine()` 返回的就是 C 的实现；如需替换，仍可用 `setEngine()`。

解析与消息组装的原实现已从 B 的目录迁移到 `shared/lib`，`electron/services/wire.ts` 与 `electron/services/messages.ts` 保留为转发层，B 侧 import 路径不变：

```ts
// wire.ts -> shared/lib/parse.ts
// messages.ts -> shared/lib/message.ts + shared/lib/blocks.ts
```

## 四、别名

- `tsconfig.json`：`"@shared/*": ["./shared/*"]`
- `vitest.config.mts` / `electron.vite.config.ts`：`@shared` → `shared/`

## 五、语义要点

- `applyMatches` 是「消息级」级联：一条消息中只要有一处工具调用/结果失去配对，整条消息连带移除；独立的工具往返不受影响。
- `validate` 每个 issue 都尽量带 `path`（如 `messages[1].blocks[0]`），供 UI 精确定位。
- `usageFromWire` 统一解析上游 usage（snake_case），主进程流式客户端与代理嗅探器共用，避免重复。
- `mergeAnnotations` 被 `SessionStore.moveFrames` 调用：移动帧时，只把被移动帧中出现的指纹对应标注并入目标会话（标注跟随消息，且不违反「跨会话不继承」）。

## 六、验证

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

本机验证（2026-12-14）：`tsc` / `eslint` / `prettier` / `vitest`（85 passed，含 shared/lib 单测）/ `electron-vite build` 全绿。

## 七、替换后回归点

对应 `docs/handoff-b.md` 第八节的四类回归：

- `fingerprint` 稳定性：同 role + 内容跨 id 一致、对块字段顺序不敏感；
- `applyMatches` 工具级联：删一方连带另一方，独立对不受影响；
- `validate` 错误定位：`path` + `messageId`；
- `buildSeed` / `buildMarkdown` 输出：seed 不含凭证、system 前置；markdown 含决策摘要。
