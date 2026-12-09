import type { EntryRow } from '@/data/types'
import { sectionMonitoringSnapshot } from '@/domain/flow'
import type { CrossSection, ModuleEffects } from '../types'

function buildCrossPanel(rows: EntryRow[]): CrossSection[] {
  const confirmedFlow = rows.find((r) => r.status === '已确认')
  if (!confirmedFlow) {
    return []
  }
  const section = String(confirmedFlow['断面编号'] || '')
  sectionMonitoringSnapshot(section)
  return [
    {
      moduleKey: 'summary',
      label: `断面 ${section} 综合监测`,
      columns: [],
      rows: [],
    },
  ]
}

export default { buildCrossPanel } satisfies ModuleEffects
