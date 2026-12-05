/**
 * TraceMemo(知否) 严格只读模式。
 * 始终以只读方式访问本地微信数据库，不执行任何写入、消息发送或联网操作。
 */
export const READ_ONLY_ENV = 'TRACEMEMO_READ_ONLY'

export function isReadOnlyMode(): boolean {
  return true
}

export function logReadOnlySkip(operation: string): void {
  console.log(`[ReadOnly] 已跳过 ${operation}`)
}
