import type { EntryRow } from '@/data/types'
import { checkNoiseAndAlert } from '@/domain/noise'
import type { ModuleEffects } from '../types'

// 噪声监测提交确认 → 触发噪声报警
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交确认') {
    const alert = checkNoiseAndAlert(row)
    if (alert) notes.push(`噪声超标，已生成报警 #${alert.id}`)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
