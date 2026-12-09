import type { EntryRow } from '@/data/types'
import { createHandoverOnAlertConfirm } from '@/domain/alert'
import type { ModuleEffects } from '../types'

// 超标报警确认 → 生成班次交班
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '发出报警') {
    const todo = createHandoverOnAlertConfirm(row)
    if (todo) notes.push(`已生成交班待办 #${todo.id}`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
