import type { EntryRow } from '@/data/types'
import { buildSampleTrace, suggestCalibrationForSample } from '@/domain/transfer'
import type { CrossSection, ModuleEffects } from '../types'

// 样品流转确认 → 生成标样核查建议
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交确认') {
    const sampleCode = String(row['样品编号'] || '')
    const cal = suggestCalibrationForSample(sampleCode)
    if (cal) notes.push(`建议标样核查 #${cal.id}`)
  }
  return notes.join('；')
}

function buildCrossPanel(rows: EntryRow[]): CrossSection[] {
  const confirmedTransfer = rows.find((r) => r.status === '已确认')
  if (!confirmedTransfer) {
    return []
  }
  const sampleCode = String(confirmedTransfer['样品编号'] || '')
  const trace = buildSampleTrace(sampleCode)
  return [
    {
      moduleKey: 'trace',
      label: `样品 ${sampleCode} 追溯链路 (${trace.totalTransferSteps}步流转)`,
      columns: [],
      rows: [],
    },
  ]
}

export default { applySideEffect, buildCrossPanel } satisfies ModuleEffects
