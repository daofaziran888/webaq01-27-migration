import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { detectOnline } from './ledger'

export const MODULE = 'notice'
export const ENTITY = '交班通知'
export const NAME = '交班通知'
export const OPERATION_TERM = '正式发出'
export const FIELDS = ['通知事项', '原记录编号', '通知对象', '登记编号', '负责人', '生效版本', '附注']
export const REQUIRED_FIELDS = ['通知事项', '通知对象']
export const STATUS_ORDER = ['待发', '当地可办', '已发出', '已接手']
export const ACTION_RULES: Record<string, string> = { 正式发出: '已发出', 接手办理: '已接手' }

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/**
 * 通知状态机守卫：
 * - 待发：只能等网络恢复后正式发出，不能冒充已经交班（不可接手）；
 * - 当地可办 / 已发出：接班人可接手办理；
 * - 已接手：终态，任何动作都不允许，恢复操作也不能改成未办。
 */
export async function canAction(
  row: EntryRow,
  action: string,
  ctx: { online: boolean },
): Promise<string | null> {
  if (row.status === '已接手') {
    return '通知已接手，不能再改动'
  }
  if (action === '正式发出') {
    if (row.status !== '待发') {
      return '只有待发通知需要正式发出'
    }
    // 必须真实联网才能正式发出：断网重开的标签 navigator.onLine 可能仍是在线
    if (!(await detectOnline(ctx.online))) {
      return '当前离线，等网络恢复后首次正式发出'
    }
    return null
  }
  if (action === '接手办理') {
    if (row.status === '待发') {
      return '通知尚未正式发出，不能冒充已经交班'
    }
    return null
  }
  return null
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

/** 接班人视角：当前实际能办理的通知 */
export function actionableNotices(): EntryRow[] {
  return listRows(MODULE).filter((row) => row.status === '当地可办' || row.status === '已发出')
}
