import type { EntryRow } from '@/data/types'
import { createAuditForLabReport } from '@/domain/lab'
import type { ModuleEffects } from '../types'

// 分析报告生成 → 触发审核
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '生成报告') {
    const audit = createAuditForLabReport(row)
    if (audit) notes.push(`已生成审核任务 #${audit.id}`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
