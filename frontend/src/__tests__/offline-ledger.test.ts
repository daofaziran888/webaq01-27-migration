/**
 * 离线台账与交班通知的关键不变量：
 * - 同一原记录重复提交只能生效一次
 * - 没有正式发出的不能冒充已经交班；网络恢复后首次正式发出
 * - 已经接手的有效通知不能被恢复操作改成未办
 * - 确认结果落到班次交班待办
 * - 兼容历史水质登记（旧数据没有 notice 键）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createEntry, runAction } from '@/api/local-service'
import { listRows, saveRows, storageKey } from '@/data/local-store'
import { SEED_ROWS } from '@/data/seed'
import type { EntryRow } from '@/data/types'
import {
  createNoticeFromWater,
  formalSendPending,
  listActionableNotices,
  markNoticeClaimed,
  recoverLedger,
  sourceKeyForWater,
} from '@/domain/ledger'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function resetAll() {
  for (const [key, rows] of Object.entries(SEED_ROWS)) {
    saveRows(key, clone(rows))
  }
}

function lowOxygenWaterRow(id: number): EntryRow {
  return {
    id,
    status: '待确认',
    pending: true,
    abnormal: false,
    采样点位: `断面-${id}`,
    溶解氧值: '3.2',
    浊度读数: '4.0',
    登记编号: `W-${id}`,
    负责人: '采样员甲',
    生效版本: 'v1',
    附注: '',
  }
}

function noticesFor(waterRow: EntryRow): EntryRow[] {
  return listRows('notice').filter((row) => String(row['来源标识']) === sourceKeyForWater(waterRow))
}

function handoverTodosFor(notice: EntryRow): EntryRow[] {
  const marker = `关联通知#${String(notice['登记编号'])}`
  return listRows('handover').filter((row) => String(row['附注'] || '').includes(marker))
}

beforeEach(resetAll)

describe('离线台账：通知登记幂等', () => {
  it('同一原记录重复提交只能生效一次', () => {
    const water = lowOxygenWaterRow(101)
    const first = createNoticeFromWater(water, 'local')
    expect(first.created).toBe(true)
    expect(first.notice.status).toBe('当地可办')

    const second = createNoticeFromWater(water, 'local')
    const third = createNoticeFromWater(water, 'defer')
    expect(second.created).toBe(false)
    expect(third.created).toBe(false)
    expect(noticesFor(water)).toHaveLength(1)
    // 状态保持第一次生效的结果，不被后续重复提交改写
    expect(noticesFor(water)[0].status).toBe('当地可办')
  })

  it('确认结果落到班次交班待办，且只落一次', () => {
    const water = lowOxygenWaterRow(102)
    const { notice } = createNoticeFromWater(water, 'defer')
    createNoticeFromWater(water, 'defer')
    const todos = handoverTodosFor(notice)
    expect(todos).toHaveLength(1)
    expect(todos[0].pending).toBe(true)
    expect(String(todos[0]['待办事项'])).toContain('断面-102')
  })
})

describe('离线台账：正式发出与接手', () => {
  it('待发通知离线时不发，恢复联网后首次正式发出', async () => {
    const water = lowOxygenWaterRow(103)
    createNoticeFromWater(water, 'defer')

    expect((await formalSendPending(false)).sent).toBe(0)
    expect(noticesFor(water)[0].status).toBe('待发')

    expect((await formalSendPending(true)).sent).toBe(1)
    const sent = noticesFor(water)[0]
    expect(sent.status).toBe('已发出')
    expect(String(sent['发出时间'])).not.toBe('')
    // 重复恢复联网不重复发出
    expect((await formalSendPending(true)).sent).toBe(0)
  })

  it('在线记为待发的不会被普通页面加载冒充发出，断网期间登记的才会在恢复后补发', async () => {
    const onlineWater = lowOxygenWaterRow(113)
    const offlineWater = lowOxygenWaterRow(114)
    // 在线期间记为待发
    createNoticeFromWater(onlineWater, 'defer', undefined, false)
    // 断网期间记为待发
    createNoticeFromWater(offlineWater, 'defer', undefined, true)

    // 启动时发现网络已恢复：只补发断网期间登记的
    const recovered = await formalSendPending(true, true)
    expect(recovered.sent).toBe(1)
    expect(noticesFor(onlineWater)[0].status).toBe('待发')
    expect(noticesFor(offlineWater)[0].status).toBe('已发出')

    // 网络恢复事件：全部待发首次正式发出
    const all = await formalSendPending(true)
    expect(all.sent).toBe(1)
    expect(noticesFor(onlineWater)[0].status).toBe('已发出')
  })

  it('没有正式发出的不能接手（不能冒充已经交班）', async () => {
    const water = lowOxygenWaterRow(104)
    const { notice } = createNoticeFromWater(water, 'defer')
    const result = await runAction('notice', Number(notice.id), '接手办理')
    expect(result.ok).toBe(false)
    expect(noticesFor(water)[0].status).toBe('待发')
    expect(listActionableNotices().some((row) => Number(row.id) === Number(notice.id))).toBe(false)
  })

  it('离线时不能正式发出', async () => {
    const water = lowOxygenWaterRow(105)
    const { notice } = createNoticeFromWater(water, 'defer')
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true })
    try {
      const result = await runAction('notice', Number(notice.id), '正式发出')
      expect(result.ok).toBe(false)
      expect(noticesFor(water)[0].status).toBe('待发')
    } finally {
      if (original) {
        Object.defineProperty(window.navigator, 'onLine', original)
      }
    }
  })

  it('当地可办的通知能办，已发出的通知能办', async () => {
    const localWater = lowOxygenWaterRow(106)
    const deferWater = lowOxygenWaterRow(107)
    const local = createNoticeFromWater(localWater, 'local').notice
    const defer = createNoticeFromWater(deferWater, 'defer').notice
    await formalSendPending(true)

    expect((await runAction('notice', Number(local.id), '接手办理')).ok).toBe(true)
    markNoticeClaimed(listRows('notice').find((row) => Number(row.id) === Number(local.id))!)
    expect((await runAction('notice', Number(defer.id), '接手办理')).ok).toBe(true)
    markNoticeClaimed(listRows('notice').find((row) => Number(row.id) === Number(defer.id))!)

    const [claimedLocal, claimedDefer] = [noticesFor(localWater)[0], noticesFor(deferWater)[0]]
    expect(claimedLocal.status).toBe('已接手')
    expect(claimedDefer.status).toBe('已接手')
    expect(String(claimedLocal['接手时间'])).not.toBe('')
    // 关联交班待办同步办结
    expect(handoverTodosFor(claimedLocal)[0].status).toBe('已确认')
    expect(handoverTodosFor(claimedLocal)[0].pending).toBe(false)
  })
})

describe('离线台账：已接手不可回退', () => {
  async function claimNotice(water: EntryRow): Promise<EntryRow> {
    const { notice } = createNoticeFromWater(water, 'local')
    expect((await runAction('notice', Number(notice.id), '接手办理')).ok).toBe(true)
    markNoticeClaimed(listRows('notice').find((row) => Number(row.id) === Number(notice.id))!)
    return noticesFor(water)[0]
  }

  it('已接手后任何动作与正式发出都不能改动', async () => {
    const water = lowOxygenWaterRow(108)
    const claimed = await claimNotice(water)

    expect((await runAction('notice', Number(claimed.id), '正式发出')).ok).toBe(false)
    expect((await runAction('notice', Number(claimed.id), '接手办理')).ok).toBe(false)
    await formalSendPending(true)
    expect(noticesFor(water)[0].status).toBe('已接手')
  })

  it('恢复操作不能把已接手改成未办', async () => {
    const water = lowOxygenWaterRow(109)
    const claimed = await claimNotice(water)

    // 模拟数据恢复：交班待办丢失后重建
    const marker = `关联通知#${String(claimed['登记编号'])}`
    saveRows(
      'handover',
      listRows('handover').filter((row) => !String(row['附注'] || '').includes(marker)),
    )
    const report = recoverLedger()

    expect(report.recreated).toBe(1)
    const notice = noticesFor(water)[0]
    expect(notice.status).toBe('已接手')
    expect(notice.pending).toBe(false)
    // 重建的待办保持已办，不冒充未办
    const todo = handoverTodosFor(notice)[0]
    expect(todo.status).toBe('已确认')
    expect(todo.pending).toBe(false)
  })

  it('恢复操作补齐未办通知的待办，且不新建重复待办', () => {
    const water = lowOxygenWaterRow(110)
    const { notice } = createNoticeFromWater(water, 'local')
    const marker = `关联通知#${String(notice['登记编号'])}`
    saveRows(
      'handover',
      listRows('handover').filter((row) => !String(row['附注'] || '').includes(marker)),
    )
    expect(recoverLedger().recreated).toBe(1)
    expect(recoverLedger().recreated).toBe(0)
    const todo = handoverTodosFor(notice)[0]
    expect(todo.pending).toBe(true)
    expect(noticesFor(water)[0].status).toBe('当地可办')
  })
})

describe('水质确认链路幂等', () => {
  it('同一原记录重复提交确认只生成一条报警', async () => {
    const water = lowOxygenWaterRow(111)
    saveRows('water', [...listRows('water'), water])
    const effects = (await import('@/effects/modules/water')).default

    const before = listRows('alert').length
    effects.applySideEffect?.('提交确认', { ...water, status: '草稿' })
    effects.applySideEffect?.('提交确认', { ...water, status: '草稿' })
    expect(listRows('alert').length - before).toBe(1)
  })

  it('水质确认后可通过后续动作登记通知，重复登记只生效一次', async () => {
    const water = lowOxygenWaterRow(112)
    saveRows('water', [...listRows('water'), water])
    const effects = (await import('@/effects/modules/water')).default

    const followups = effects.getFollowups?.('提交确认', water) ?? []
    expect(followups.map((item) => item.id)).toEqual(['notice-local', 'notice-defer'])

    effects.runFollowup?.('notice-local', water)
    effects.runFollowup?.('notice-defer', water)
    expect(noticesFor(water)).toHaveLength(1)
    expect(noticesFor(water)[0].status).toBe('当地可办')
  })
})

describe('历史数据兼容', () => {
  it('旧版本数据没有 notice 键也能打开，历史水质登记保留', async () => {
    const historical = clone(SEED_ROWS) as Record<string, EntryRow[]>
    delete historical['notice']
    historical['water'] = [
      ...historical['water'],
      {
        id: 9001,
        status: '已确认',
        pending: false,
        abnormal: false,
        采样点位: '历史断面',
        溶解氧值: '6.1',
        浊度读数: '2.0',
        登记编号: 'W-9001',
        负责人: '老采样员',
        生效版本: 'v1',
        附注: '历史登记',
      },
    ]
    window.localStorage.setItem(storageKey(), JSON.stringify(historical))

    vi.resetModules()
    const store = await import('@/data/local-store')
    const rows = store.allRows()
    expect(rows['notice']).toEqual([])
    expect(rows['water'].some((row) => Number(row.id) === 9001)).toBe(true)

    // 历史水质记录上仍能走确认→通知链路
    const ledger = await import('@/domain/ledger')
    const water = rows['water'].find((row) => Number(row.id) === 9001)!
    const { notice, created } = ledger.createNoticeFromWater(water, 'defer')
    expect(created).toBe(true)
    expect(notice.status).toBe('待发')

    resetAll()
  })

  it('手动登记的交班通知默认为待发，需正式发出后才能接手', async () => {
    const created = await createEntry('notice', { 通知事项: '手动交接事项', 通知对象: '下一班次' })
    expect(created.ok).toBe(true)
    const rows = listRows('notice')
    const mine = rows[rows.length - 1]
    expect(mine.status).toBe('待发')
    expect((await runAction('notice', Number(mine.id), '接手办理')).ok).toBe(false)
  })

  it('其他标签页写入后本页缓存失效（断网重开标签的提交可见）', () => {
    const before = listRows('notice').length
    // 模拟另一个标签页写入 localStorage 并触发 storage 事件
    const data = JSON.parse(window.localStorage.getItem(storageKey())!) as Record<string, EntryRow[]>
    data['notice'] = [
      ...(data['notice'] ?? []),
      {
        id: 8801,
        status: '待发',
        pending: true,
        abnormal: false,
        通知事项: '另一标签登记',
        原记录编号: 'W-8801',
        通知对象: '下一班次',
        登记编号: 'NOTIF-8801',
        负责人: '采样员乙',
        生效版本: 'v1',
        附注: '',
        来源标识: 'water:8801',
      },
    ]
    window.localStorage.setItem(storageKey(), JSON.stringify(data))
    // 未触发事件前读到的是缓存
    expect(listRows('notice').length).toBe(before)
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey() }))
    // 事件后缓存失效，读到另一标签的提交
    expect(listRows('notice').length).toBe(before + 1)
    expect(listRows('notice').some((row) => Number(row.id) === 8801)).toBe(true)
  })
})
