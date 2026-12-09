import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import { storageKey } from '@/data/local-store'
import './styles/global.css'

const app = createApp(App)
app.use(router)
app.mount('#app')

// 离线台账里还有「待发」通知时才需要补发逻辑
function hasPendingNotices(recoveredOnly: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey())
    if (!raw) return false
    const data = JSON.parse(raw) as { notice?: Array<{ status?: string; 离线登记?: string }> }
    return (
      Array.isArray(data?.notice) &&
      data.notice.some(
        (row) => row?.status === '待发' && (!recoveredOnly || row?.['离线登记'] === '1'),
      )
    )
  } catch {
    return false
  }
}

// 网络恢复（offline→online 事件）：全部待发通知首次正式发出
window.addEventListener('online', () => {
  if (!hasPendingNotices(false)) {
    return
  }
  void import('@/domain/ledger').then(({ formalSendPending }) => {
    void formalSendPending()
  })
})
// 启动时发现网络已恢复：只补发断网期间登记的待发通知
if (navigator.onLine && hasPendingNotices(true)) {
  void import('@/domain/ledger').then(({ formalSendPending }) => {
    void formalSendPending(undefined, true)
  })
}

// 生产构建注册 Service Worker：同一构建部署到现场工位后离线可用
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js')
  // SW 接管后，把本页已加载的同源资源补进运行缓存（只含实际进入过的页面资源）
  const backfillLoadedResources = () => {
    const urls = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.startsWith(window.location.origin))
    void navigator.serviceWorker.ready.then((registration) => {
      registration.active?.postMessage({ type: 'cache-loaded-resources', urls })
    })
  }
  void navigator.serviceWorker.ready.then(() => {
    backfillLoadedResources()
    window.setTimeout(backfillLoadedResources, 800)
    window.setTimeout(backfillLoadedResources, 2500)
  })
  router.afterEach(() => backfillLoadedResources())
}
