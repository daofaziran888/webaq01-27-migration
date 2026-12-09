/// <reference types="vitest" />
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// 构建后把应用外壳（入口 chunk 及其静态依赖）写进 sw.js 的预缓存清单。
// 各作业页面的领域/效果 chunk 不在清单里：只有实际进入页面时才加载，
// 并由 Service Worker 的运行缓存记录，未访问页面的资源不会被请求。
function swPrecachePlugin(): Plugin {
  return {
    name: 'enviro-desk-sw-precache',
    apply: 'build',
    closeBundle() {
      const dist = fileURLToPath(new URL('./dist', import.meta.url))
      const manifestPath = path.join(dist, '.vite/manifest.json')
      const swPath = path.join(dist, 'sw.js')
      if (!fs.existsSync(manifestPath) || !fs.existsSync(swPath)) {
        return
      }
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
        string,
        { file: string; css?: string[]; imports?: string[] }
      >
      const files = new Set<string>(['/', '/index.html', '/manifest.webmanifest', '/icon.svg'])
      const addChunk = (key: string) => {
        const chunk = manifest[key]
        if (!chunk) {
          return
        }
        files.add(`/${chunk.file}`)
        for (const css of chunk.css ?? []) {
          files.add(`/${css}`)
        }
        for (const imported of chunk.imports ?? []) {
          addChunk(imported)
        }
      }
      addChunk('index.html')
      const precache = [...files]
      const version = createHash('sha256').update(JSON.stringify(precache)).digest('hex').slice(0, 12)
      const sw = fs
        .readFileSync(swPath, 'utf8')
        .replace('__PRECACHE_MANIFEST__', JSON.stringify(precache))
        .split('__CACHE_VERSION__')
        .join(version)
      fs.writeFileSync(swPath, sw)
    },
  }
}

// 各页面从本地数据服务读取记录，入口位于 src/api/local-service.ts。
export default defineConfig({
  plugins: [vue(), swPrecachePlugin()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 关掉自动打开页面：起服务时只打印地址，不拉起浏览器
    open: false,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    manifest: true,
    rollupOptions: { input: { app: 'index.html', desk: 'desk.html' } },
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    include: ['src/__tests__/**/*.test.ts'],
  },
})
