/**
 * 会话内纯内存 SWR 缓存：
 * - 切回主要 Hub 页时立即展示上次已加载数据，并在后台静默刷新，避免页面塌缩成 Skeleton 再跳开
 * - 仅存活于当前标签页内存，不落盘 localStorage/IndexedDB，退出登录/切换账号/切换服务器时立即清空
 */
const cache = new Map<string, unknown>()

export function getPageCache<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined
}

export function setPageCache<T>(key: string, value: T): void {
  cache.set(key, value)
}

export function deletePageCache(key: string): void {
  cache.delete(key)
}

export function clearPageCache(): void {
  cache.clear()
}
