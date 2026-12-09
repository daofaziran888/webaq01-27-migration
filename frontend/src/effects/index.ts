import type { ModuleEffects } from './types'

// 每个作业页面的效果脚本独立成 chunk：实际进入哪个页面才加载哪个。
const loaders = import.meta.glob<{ default?: ModuleEffects } & ModuleEffects>('./modules/*.ts')

export async function loadEffects(key: string): Promise<ModuleEffects | null> {
  const loader = loaders[`./modules/${key}.ts`]
  if (!loader) {
    return null
  }
  const mod = await loader()
  return mod.default ?? mod
}
