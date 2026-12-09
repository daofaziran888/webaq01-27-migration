import type { EntryRow } from '@/data/types'

export type CrossSection = {
  moduleKey: string
  label: string
  columns: string[]
  rows: EntryRow[]
}

export type EffectAction = {
  id: string
  label: string
}

// 每个作业页面的专属效果：跨模块副作用、关联面板、后续动作、页面级操作。
// 进入哪个页面才加载哪个文件，未访问页面的脚本不会被请求。
export type ModuleEffects = {
  /** 动作落盘后的跨模块副作用，返回展示用备注 */
  applySideEffect?(action: string, row: EntryRow): string
  /** 关联数据面板 */
  buildCrossPanel?(rows: EntryRow[], data: Record<string, EntryRow[]>): CrossSection[]
  /** 动作完成后的后续可选动作（例如水质确认后的交班通知登记） */
  getFollowups?(action: string, row: EntryRow): EffectAction[]
  runFollowup?(followupId: string, row: EntryRow): string
  /** 页面级操作（例如台账恢复核对） */
  getPageActions?(): EffectAction[]
  runPageAction?(id: string): string
}
