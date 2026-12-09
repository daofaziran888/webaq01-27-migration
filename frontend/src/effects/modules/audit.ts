import type { EntryRow } from '@/data/types'
import { rejectAuditAndRevert } from '@/domain/audit'
import type { ModuleEffects } from '../types'

// 审核不通过 → 撤回关联记录
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交审核') {
    const { revertCount } = rejectAuditAndRevert(row)
    if (revertCount > 0) notes.push(`审核不通过，已撤回 ${revertCount} 条关联记录`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
