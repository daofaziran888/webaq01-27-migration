import type { EntryRow } from '@/data/types'
import type { CrossSection, ModuleEffects } from '../types'

function buildCrossPanel(rows: EntryRow[], data: Record<string, EntryRow[]>): CrossSection[] {
  const confirmedPatrol = rows.find((r) => r.status === '已确认')
  if (!confirmedPatrol) {
    return []
  }
  const start = String(confirmedPatrol['起点编号'] || '')
  const end = String(confirmedPatrol['终点编号'] || '')
  return [
    {
      moduleKey: 'water',
      label: '路径覆盖水质记录',
      columns: ['采样点位', '溶解氧值', '浊度读数', 'status'],
      rows: (data['water'] || []).filter((r) => {
        const pt = String(r['采样点位'] || '')
        return pt.includes(start) || pt.includes(end)
      }),
    },
  ]
}

export default { buildCrossPanel } satisfies ModuleEffects
