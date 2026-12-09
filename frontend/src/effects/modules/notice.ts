import type { EntryRow } from '@/data/types'
import { markNoticeClaimed, markNoticeSent, recoverLedger } from '@/domain/ledger'
import type { EffectAction, ModuleEffects } from '../types'

// 交班通知动作落盘后的台账登记
function applySideEffect(action: string, row: EntryRow): string {
  if (action === '接手办理') {
    markNoticeClaimed(row)
    return `通知 #${row.id} 已接手，关联交班待办已办结`
  }
  if (action === '正式发出') {
    markNoticeSent(row)
    return `通知 #${row.id} 已正式发出`
  }
  return ''
}

function getPageActions(): EffectAction[] {
  return [{ id: 'recover-ledger', label: '恢复核对台账' }]
}

// 恢复操作：补齐缺失的交班待办，但已经接手的有效通知不能被改成未办
function runPageAction(id: string): string {
  if (id === 'recover-ledger') {
    const { recreated, kept } = recoverLedger()
    return `恢复核对完成：保留已办 ${kept} 条，补齐待办 ${recreated} 条`
  }
  return ''
}

export default { applySideEffect, getPageActions, runPageAction } satisfies ModuleEffects
