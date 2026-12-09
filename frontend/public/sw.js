/* 现场水质工作台 Service Worker：同一生产构建部署到现场工位后离线可用。
   安装时只预缓存应用外壳（入口与共享资源）；各作业页面的脚本在实际进入时
   才由运行缓存记录，未访问页面的资源不会被请求。 */
const CACHE_VERSION = '__CACHE_VERSION__'
const SHELL_CACHE = `enviro-desk-shell-${CACHE_VERSION}`
const PAGE_CACHE = `enviro-desk-pages-${CACHE_VERSION}`
const PRECACHE = __PRECACHE_MANIFEST__

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, PAGE_CACHE])
      const keys = await caches.keys()
      await Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)))
      await self.clients.claim()
    })(),
  )
})

// 页面把已加载的同源资源补进运行缓存（只含实际进入过的页面资源）
self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || data.type !== 'cache-loaded-resources' || !Array.isArray(data.urls)) {
    return
  }
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGE_CACHE)
      for (const url of data.urls) {
        try {
          if (await cache.match(url, { ignoreVary: true })) {
            continue
          }
          const response = await fetch(url)
          if (response && response.ok) {
            await cache.put(url, response)
          }
        } catch {
          /* 离线时跳过，恢复在线后页面会再次补登 */
        }
      }
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') {
    return
  }
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) {
    return
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request))
    return
  }
  event.respondWith(cacheFirstAsset(request))
})

// 页面导航：联网时拿最新发布页并写入缓存；断网时回退到已缓存的应用外壳
async function networkFirstNavigation(request) {
  const cache = await caches.open(PAGE_CACHE)
  try {
    const fresh = await fetch(request)
    if (fresh && fresh.ok) {
      await cache.put(request, fresh.clone())
      await cache.put('/index.html', fresh.clone())
    }
    return fresh
  } catch (error) {
    const cached =
      (await cache.match(request, { ignoreVary: true })) ||
      (await cache.match('/index.html', { ignoreVary: true })) ||
      (await caches.match('/index.html', { ignoreVary: true })) ||
      (await caches.match('/', { ignoreVary: true }))
    if (cached) {
      return cached
    }
    throw error
  }
}

// 静态资源：缓存优先，回源成功后补缓存；断网时只认已访问过的资源
async function cacheFirstAsset(request) {
  const cached = await caches.match(request, { ignoreVary: true })
  if (cached) {
    return cached
  }
  const cache = await caches.open(PAGE_CACHE)
  try {
    const fresh = await fetch(request)
    if (fresh && fresh.ok) {
      await cache.put(request, fresh.clone())
    }
    return fresh
  } catch (error) {
    const fallback = await cache.match(request, { ignoreVary: true })
    if (fallback) {
      return fallback
    }
    throw error
  }
}
