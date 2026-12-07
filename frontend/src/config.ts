const viteApiUrl = import.meta.env?.VITE_API_URL
const viteStaticData = String(import.meta.env?.VITE_STATIC_DATA ?? '').toLowerCase()
const isNetlifyHost =
  typeof window !== 'undefined' && /\.netlify\.app$/i.test(window.location.hostname)

export const API_BASE = viteApiUrl || 'http://localhost:8000'
export const STATIC_DATA_BASE = import.meta.env?.VITE_STATIC_DATA_BASE || '/data'
export const STATIC_DATA_MODE =
  viteStaticData === '1' || viteStaticData === 'true' || (!viteApiUrl && isNetlifyHost)
