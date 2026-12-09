import type { EntryRow } from '@/data/types'
import {
  getAirRecordsForStation,
  getAlertSummaryForStation,
  getDevicesForStation,
  getNoiseRecordsForStation,
  getPatrolPathsForStation,
  getWaterRecordsForStation,
} from '@/domain/station'
import type { CrossSection, ModuleEffects } from '../types'

function buildCrossPanel(rows: EntryRow[]): CrossSection[] {
  // 选取第一条已确认站点
  const confirmedStation = rows.find((r) => r.status === '已确认')
  if (!confirmedStation) {
    return []
  }
  const code = String(confirmedStation['站点编号'] || '')
  const sections: CrossSection[] = [
    {
      moduleKey: 'water',
      label: '关联水质记录',
      columns: ['采样点位', '溶解氧值', '浊度读数', 'status'],
      rows: getWaterRecordsForStation(code),
    },
    {
      moduleKey: 'air',
      label: '关联气体分析',
      columns: ['监测点位', '二氧化硫', '氮氧化物', 'status'],
      rows: getAirRecordsForStation(code),
    },
    {
      moduleKey: 'noise',
      label: '关联噪声监测',
      columns: ['监测点位', '分贝读数', '监测时段', 'status'],
      rows: getNoiseRecordsForStation(code),
    },
    {
      moduleKey: 'patrol',
      label: '关联巡查路径',
      columns: ['起点编号', '终点编号', '路径长度', 'status'],
      rows: getPatrolPathsForStation(code),
    },
    {
      moduleKey: 'device',
      label: '关联监测设备',
      columns: ['设备编号', '校准日期', '下次维护', 'status'],
      rows: getDevicesForStation(code),
    },
  ]
  const alertSummary = getAlertSummaryForStation(code)
  if (alertSummary.total > 0) {
    sections.push({
      moduleKey: 'alert',
      label: `超标报警汇总 (共${alertSummary.total}条)`,
      columns: [],
      rows: [],
    })
  }
  return sections
}

export default { buildCrossPanel } satisfies ModuleEffects
