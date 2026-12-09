import type { EntryRow } from '@/data/types'

// 领域模块的公共形状：基础校验 + 动作目标 + 可选的动作守卫。
// canAction 用于表达「当前状态下这个动作不允许」的领域规则（例如交班通知的待发不能接手）。
export type DomainModule = {
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  canAction?(
    row: EntryRow,
    action: string,
    ctx: { online: boolean },
  ): string | null | Promise<string | null>
  domainSnapshot?(rows: EntryRow[]): unknown
}

// 每个业务模块的领域逻辑独立成 chunk：进入哪个作业页面，浏览器才加载哪个脚本。
// 未访问页面的领域脚本不会被请求。
const loaders = import.meta.glob<DomainModule>(['./*.ts', '!./index.ts', '!./ledger.ts'])

const cache = new Map<string, DomainModule>()

export async function loadDomain(key: string): Promise<DomainModule> {
  const hit = cache.get(key)
  if (hit) {
    return hit
  }
  const loader = loaders[`./${key}.ts`]
  if (!loader) {
    throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  }
  const mod = await loader()
  cache.set(key, mod)
  return mod
}
