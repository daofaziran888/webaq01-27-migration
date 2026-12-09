import type { EntryRow } from '@/data/types'
import { generateHandoverPatrolReminder, handoverSummaryForPerson } from '@/domain/handover'
import type { CrossSection, ModuleEffects } from '../types'

// 班次交班确认 → 生成巡检提醒
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '确认交班') {
    const { message } = generateHandoverPatrolReminder(row)
    notes.push(message)
  }
  return notes.join('；')
}

function buildCrossPanel(rows: EntryRow[]): CrossSection[] {
  const handover = rows[rows.length - 1]
  if (!handover) {
    return []
  }
  const person = String(handover['交班人员'] || '')
  const summary = handoverSummaryForPerson(person)
  return [
    {
      moduleKey: 'summary',
      label: `交班汇总：待处理 ${summary.totalPendingItems} 项`,
      columns: [],
      rows: [],
    },
  ]
}

export default { applySideEffect, buildCrossPanel } satisfies ModuleEffects
