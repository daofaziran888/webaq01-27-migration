import type { EntryRow } from '@/data/types'
import { createNoticeFromWater } from '@/domain/ledger'
import { submitWaterWithAlertCheck } from '@/domain/water'
import type { EffectAction, ModuleEffects } from '../types'

// 水质记录提交确认 → 触发超标报警检查
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '提交确认') {
    const { alert } = submitWaterWithAlertCheck(row)
    if (alert) notes.push(`自动生成超标报警 #${alert.id}`)
  }
  return notes.join('；')
}

// 从原水质确认后：可在离线台账先产生当地接班员能办的通知，也可先记为待发
function getFollowups(action: string, _row: EntryRow): EffectAction[] {
  if (action !== '提交确认' && action !== '记录水质') {
    return []
  }
  return [
    { id: 'notice-local', label: '离线台账登记可办通知' },
    { id: 'notice-defer', label: '记为待发通知' },
  ]
}

function runFollowup(followupId: string, row: EntryRow): string {
  if (followupId === 'notice-local') {
    return createNoticeFromWater(row, 'local').message
  }
  if (followupId === 'notice-defer') {
    return createNoticeFromWater(row, 'defer').message
  }
  return ''
}

export default { applySideEffect, getFollowups, runFollowup } satisfies ModuleEffects
