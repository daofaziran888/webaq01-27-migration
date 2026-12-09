import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export const MODULE = 'water'
export const ENTITY = '水质记录'
export const NAME = '水质记录'
export const OPERATION_TERM = "记录水质"
export const FIELDS = ["采样点位", "溶解氧值", "浊度读数", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["采样点位", "溶解氧值", "浊度读数"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录水质": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// === 跨模块业务逻辑 ===

// 溶解氧阈值：低于此值视为异常
export const DISSOLVED_OXYGEN_MIN = 5.0
// 浊度阈值：高于此值视为异常
export const TURBIDITY_MAX = 10.0

/** 检查水质记录是否超标（转换者：water→计算域值） */
export function isWaterExceeding(row: EntryRow): { dissolved: boolean; turbidity: boolean; overall: boolean } {
  const dissolved = parseFloat(String(row['溶解氧值'] || '0'))
  const turbidity = parseFloat(String(row['浊度读数'] || '0'))
  const dissLow = !isNaN(dissolved) && dissolved < DISSOLVED_OXYGEN_MIN
  const turbHigh = !isNaN(turbidity) && turbidity > TURBIDITY_MAX
  return { dissolved: dissLow, turbidity: turbHigh, overall: dissLow || turbHigh }
}

/** 获取指定点位名称的所有超标水质记录 */
export function getExceedingWaterRecords(): EntryRow[] {
  return listRows('water').filter((r) => isWaterExceeding(r).overall)
}

/** 触发超标报警（写入者：water→alert）；同一原记录重复提交只生效一次 */
export function triggerAlertForWater(waterRow: EntryRow): EntryRow | null {
  const exceeding = isWaterExceeding(waterRow)
  if (!exceeding.overall) return null

  const alertRows = listRows('alert')
  const marker = `由水质记录#${waterRow.id}自动触发`
  const existing = alertRows.find((r) => String(r['附注'] || '').includes(marker))
  if (existing) return existing

  const id = Math.max(0, ...alertRows.map((r) => Number(r.id) || 0)) + 1
  const reasons: string[] = []
  if (exceeding.dissolved) reasons.push(`溶解氧低于${DISSOLVED_OXYGEN_MIN}`)
  if (exceeding.turbidity) reasons.push(`浊度超过${TURBIDITY_MAX}`)

  const alert: EntryRow = {
    id,
    status: '草稿',
    pending: true,
    abnormal: true,
    监测项目: `水质-${waterRow['采样点位'] || '未知点位'}`,
    超标倍数: reasons.join('；'),
    通知对象: String(waterRow['负责人'] || '监控中心'),
    登记编号: `ALRT-${String(id).padStart(4, '0')}`,
    负责人: String(waterRow['负责人'] || '系统'),
    生效版本: `v1.${id}`,
    附注: `由水质记录#${waterRow.id}自动触发`,
  }
  saveRows('alert', [...alertRows, alert])
  return alert
}

/** 确认水质记录时自动触发报警检测（水质的「提交确认」副作用） */
export function submitWaterWithAlertCheck(waterRow: EntryRow): { confirmed: boolean; alert: EntryRow | null } {
  if (waterRow.status !== '草稿') return { confirmed: false, alert: null }
  const alert = triggerAlertForWater(waterRow)
  return { confirmed: true, alert }
}

/** 计算某个点位的水质趋势（消费者/转换者：water→自身聚合） */
export function waterTrendForPoint(pointName: string): { avgDo: number; avgTurbidity: number; count: number } {
  const recs = listRows('water').filter((r) => String(r['采样点位']).includes(pointName) && r.status === '已确认')
  if (recs.length === 0) return { avgDo: 0, avgTurbidity: 0, count: 0 }
  let totalDo = 0, totalTurbidity = 0, valid = 0
  for (const r of recs) {
    const d = parseFloat(String(r['溶解氧值'] || 'NaN'))
    const t = parseFloat(String(r['浊度读数'] || 'NaN'))
    if (!isNaN(d) && !isNaN(t)) {
      totalDo += d
      totalTurbidity += t
      valid++
    }
  }
  return { avgDo: valid > 0 ? totalDo / valid : 0, avgTurbidity: valid > 0 ? totalTurbidity / valid : 0, count: valid }
}