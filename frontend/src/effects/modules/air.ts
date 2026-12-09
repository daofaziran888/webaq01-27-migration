import type { EntryRow } from '@/data/types'
import { checkAirAndAlert } from '@/domain/air'
import type { ModuleEffects } from '../types'

// 气体分析提交确认 → 触发空气质控报警
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交确认') {
    const alert = checkAirAndAlert(row)
    if (alert) notes.push(`气体超标，已生成报警 #${alert.id}`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
