import type { EntryRow } from '@/data/types'
import { checkCalibrationAndAlert, updateDeviceOnCalibration } from '@/domain/calibration'
import type { ModuleEffects } from '../types'

// 标样核查完成 → 核查结果异常报警 + 设备状态更新
function applySideEffect(action: string, row: EntryRow): string {
  const notes: string[] = []
  if (action === '完成核查') {
    const alert = checkCalibrationAndAlert(row)
    if (alert) notes.push(`核查异常，已生成报警 #${alert.id}`)
    const { message } = updateDeviceOnCalibration(row)
    notes.push(message)
  }
  return notes.join('；')
}

export default { applySideEffect } satisfies ModuleEffects
