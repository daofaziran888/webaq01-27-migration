import type { EntryRow } from '@/data/types'
import { createHandoverTodoForOverdueDevice } from '@/domain/device'
import type { ModuleEffects } from '../types'

// 设备确认 → 检测过期生成交班
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交确认') {
    createHandoverTodoForOverdueDevice(row)
    const overdue = new Date(String(row['下次维护'] || '')).getTime() < Date.now()
    if (overdue) notes.push(`设备已过期，自动生成交班待办`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
