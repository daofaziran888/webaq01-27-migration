import type { EntryRow } from '@/data/types'
import { createAuditOnMonthlyConfirm } from '@/domain/monthly'
import type { ModuleEffects } from '../types'

// 监测月报提交 → 触发审核
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交月报') {
    const audit = createAuditOnMonthlyConfirm(row)
    if (audit) notes.push(`已生成审核任务 #${audit.id}`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
