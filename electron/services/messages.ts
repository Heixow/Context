/**
 * 消息组装与预览 —— 已迁移到 C 线 `@shared/lib`（纯函数）。
 * 这里保留转发，避免 B 侧 import 路径漂移；最终语义以 `@shared/lib/message` 为准。
 */
export { createMessage, messageText, messagePreview } from '@shared/lib/message'
export type { MessageDeps } from '@shared/lib/message'
export { blocksToPlainText } from '@shared/lib/blocks'
