import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

// ============================================================
// 离线台账：水质确认 → 交班通知 → 班次交班待办
//
// 通知状态机（只允许前进，不允许回退）：
//   待发 ──正式发出(需联网)──▶ 已发出 ──┐
//   当地可办 ───────────────────────────┼─接手办理─▶ 已接手(终态)
//
// 不变量：
//   1. 同一原记录重复提交只能生效一次（按来源标识幂等）。
//   2. 没有正式发出的通知不能冒充已经交班（待发不可接手）。
//   3. 已经接手的有效通知不能被恢复操作改成未办（recoverLedger 不动通知状态）。
// ============================================================

export const NOTICE_MODULE = 'notice'
export const HANDOVER_MODULE = 'handover'

export type NoticeMode = 'local' | 'defer'

export type CreateNoticeResult = {
  notice: EntryRow
  created: boolean
  message: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function nextId(key: string): number {
  return Math.max(0, ...listRows(key).map((row) => Number(row.id) || 0)) + 1
}

function pad(id: number): string {
  return String(id).padStart(4, '0')
}

/** 原记录来源标识：同一原记录只生效一次 */
export function sourceKeyForWater(waterRow: EntryRow): string {
  return `water:${Number(waterRow.id)}`
}

export function findNoticeBySource(sourceKey: string): EntryRow | undefined {
  return listRows(NOTICE_MODULE).find((row) => String(row['来源标识'] ?? '') === sourceKey)
}

function handoverMarker(notice: EntryRow): string {
  return `关联通知#${String(notice['登记编号'] ?? '')}`
}

function findHandoverTodo(notice: EntryRow): EntryRow | undefined {
  const marker = handoverMarker(notice)
  return listRows(HANDOVER_MODULE).find((row) => String(row['附注'] ?? '').includes(marker))
}

/** 确认结果落到班次交班待办；同一通知只落一次 */
function ensureHandoverTodo(notice: EntryRow, done: boolean): EntryRow {
  const existing = findHandoverTodo(notice)
  if (existing) {
    return existing
  }
  const rows = listRows(HANDOVER_MODULE)
  const id = nextId(HANDOVER_MODULE)
  const todo: EntryRow = {
    id,
    status: done ? '已确认' : '草稿',
    pending: !done,
    abnormal: false,
    交班人员: String(notice['负责人'] || '当前班次'),
    接班人员: String(notice['通知对象'] || '下一班次'),
    待办事项: String(notice['通知事项'] || ''),
    登记编号: `HAND-${pad(id)}`,
    负责人: String(notice['通知对象'] || '值班员'),
    生效版本: `v1.${id}`,
    附注: `${handoverMarker(notice)}；原记录${String(notice['原记录编号'] ?? '')}`,
  }
  saveRows(HANDOVER_MODULE, [...rows, todo])
  return todo
}

/**
 * 从原水质确认后登记交班通知。
 * mode = 'local'：在离线台账先产生一条当地接班员能办的通知；
 * mode = 'defer'：先记为待发，等网络恢复后首次正式发出。
 * 同一原记录重复提交只生效一次。
 */
export function createNoticeFromWater(
  waterRow: EntryRow,
  mode: NoticeMode,
  operator?: string,
  createdOffline?: boolean,
): CreateNoticeResult {
  const sourceKey = sourceKeyForWater(waterRow)
  const existing = findNoticeBySource(sourceKey)
  if (existing) {
    return {
      notice: existing,
      created: false,
      message: `同一原记录已生效（通知#${existing.id}），未重复登记`,
    }
  }
  const offline =
    createdOffline ?? (typeof navigator !== 'undefined' ? navigator.onLine === false : false)
  const rows = listRows(NOTICE_MODULE)
  const id = nextId(NOTICE_MODULE)
  const handler = operator || String(waterRow['负责人'] || '当前班次')
  const notice: EntryRow = {
    id,
    status: mode === 'local' ? '当地可办' : '待发',
    pending: true,
    abnormal: false,
    通知事项: `水质超标交接：${String(waterRow['采样点位'] ?? '未知点位')} 溶解氧${String(
      waterRow['溶解氧值'] ?? '',
    )}`,
    原记录编号: String(waterRow['登记编号'] || `W-${id}`),
    通知对象: '下一班次',
    登记编号: `NOTIF-${pad(id)}`,
    负责人: handler,
    生效版本: `v1.${id}`,
    附注: `由水质记录#${Number(waterRow.id)}确认产生`,
    来源标识: sourceKey,
    离线登记: offline ? '1' : '',
    发出时间: '',
    接手人: '',
    接手时间: '',
  }
  saveRows(NOTICE_MODULE, [...rows, notice])
  ensureHandoverTodo(notice, false)
  return {
    notice,
    created: true,
    message:
      mode === 'local'
        ? `已在离线台账登记可办通知 #${id}，并落到班次交班待办`
        : `已记为待发通知 #${id}，网络恢复后首次正式发出`,
  }
}

/**
 * 真实连通性探测：navigator.onLine 在多标签下不可靠（断网重开的标签仍可能显示在线），
 * 正式发出前必须确认网络真的恢复。探测地址带一次性参数，不会命中任何缓存。
 */
export async function detectOnline(hint?: boolean): Promise<boolean> {
  if (hint === false) {
    return false
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false
  }
  if (typeof fetch !== 'function') {
    return true
  }
  try {
    await fetch(`/sw-ping?t=${Date.now()}`, { cache: 'no-store' })
    return true
  } catch {
    return false
  }
}

/**
 * 网络恢复后的首次正式发出：只把「待发」推进到「已发出」。
 * 当地可办、已发出、已接手的通知一律不动；离线时一条也不发。
 * onlyRecovered = true 时只补发断网期间登记的（启动时发现网络已恢复的情形），
 * 在线期间记为待发的不会因为普通页面加载被冒充发出。
 */
export async function formalSendPending(
  online?: boolean,
  onlyRecovered = false,
): Promise<{ sent: number }> {
  const connected = online ?? (await detectOnline())
  if (!connected) {
    return { sent: 0 }
  }
  const rows = listRows(NOTICE_MODULE)
  let sent = 0
  const next = rows.map((row) => {
    if (row.status !== '待发') {
      return row
    }
    if (onlyRecovered && row['离线登记'] !== '1') {
      return row
    }
    sent += 1
    return { ...row, status: '已发出', 发出时间: nowIso() }
  })
  if (sent > 0) {
    saveRows(NOTICE_MODULE, next)
  }
  return { sent }
}

/** 接班人实际能办理的通知：当地可办 + 已正式发出 */
export function listActionableNotices(): EntryRow[] {
  return listRows(NOTICE_MODULE).filter(
    (row) => row.status === '当地可办' || row.status === '已发出',
  )
}

/** 接手办理生效后的台账登记：补上接手人，并把关联交班待办标成已办 */
export function markNoticeClaimed(noticeRow: EntryRow, operator?: string): void {
  const rows = listRows(NOTICE_MODULE)
  const index = rows.findIndex((row) => Number(row.id) === Number(noticeRow.id))
  if (index < 0) {
    return
  }
  const claimed: EntryRow = {
    ...rows[index],
    status: '已接手',
    pending: false,
    接手人: operator || String(rows[index]['通知对象'] || '接班人员'),
    接手时间: nowIso(),
  }
  const next = [...rows]
  next[index] = claimed
  saveRows(NOTICE_MODULE, next)

  const todo = findHandoverTodo(claimed)
  if (todo) {
    const todos = listRows(HANDOVER_MODULE)
    const todoIndex = todos.findIndex((row) => Number(row.id) === Number(todo.id))
    if (todoIndex >= 0) {
      const nextTodos = [...todos]
      nextTodos[todoIndex] = { ...todos[todoIndex], status: '已确认', pending: false }
      saveRows(HANDOVER_MODULE, nextTodos)
    }
  }
}

/** 正式发出生效后的台账登记：补上发出时间 */
export function markNoticeSent(noticeRow: EntryRow): void {
  const rows = listRows(NOTICE_MODULE)
  const index = rows.findIndex((row) => Number(row.id) === Number(noticeRow.id))
  if (index < 0 || rows[index].status !== '已发出') {
    return
  }
  const next = [...rows]
  next[index] = { ...rows[index], 发出时间: nowIso() }
  saveRows(NOTICE_MODULE, next)
}

/**
 * 恢复核对：补齐缺失的交班待办，但绝不改动通知状态。
 * 已经接手的有效通知保持已办，不能被恢复操作改成未办。
 */
export function recoverLedger(): { recreated: number; kept: number } {
  let recreated = 0
  let kept = 0
  for (const notice of listRows(NOTICE_MODULE)) {
    if (findHandoverTodo(notice)) {
      kept += 1
      continue
    }
    ensureHandoverTodo(notice, notice.status === '已接手')
    recreated += 1
  }
  return { recreated, kept }
}
