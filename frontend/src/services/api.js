import axios from 'axios'

const DEFAULT_API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api'
const API_URL_OVERRIDE_KEY = 'biograph_api_url'
const TOKEN_KEY = 'biograph_token'

export function isNativeMobileApp() {
  return typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.())
}

export function normalizeApiUrl(rawUrl) {
  let clean = String(rawUrl || '').trim().replace(/\/+$/, '')
  if (!clean) return ''
  if (!clean.endsWith('/api')) clean = `${clean}/api`
  return clean
}

export function getApiBaseUrl() {
  if (typeof window !== 'undefined') {
    const custom = localStorage.getItem(API_URL_OVERRIDE_KEY)
    if (custom) return custom
    if (isNativeMobileApp()) {
      return import.meta.env.VITE_MOBILE_API_BASE_URL || 'http://10.0.2.2:8000/api'
    }
    const host = window.location.hostname
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `${window.location.protocol}//${host}:8000/api`
    }
  }
  return DEFAULT_API_BASE_URL
}

export function setApiBaseUrl(rawUrl) {
  const normalized = normalizeApiUrl(rawUrl)
  if (typeof window !== 'undefined') {
    if (normalized) {
      localStorage.setItem(API_URL_OVERRIDE_KEY, normalized)
    } else {
      localStorage.removeItem(API_URL_OVERRIDE_KEY)
    }
  }
  const active = getApiBaseUrl()
  api.defaults.baseURL = active
  return active
}

export function resetApiBaseUrl() {
  if (typeof window !== 'undefined') {
    localStorage.removeItem(API_URL_OVERRIDE_KEY)
  }
  const active = getApiBaseUrl()
  api.defaults.baseURL = active
  return active
}

export const api = axios.create({
  baseURL: getApiBaseUrl(),
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  if (!config.baseURL || config.baseURL === DEFAULT_API_BASE_URL) {
    config.baseURL = getApiBaseUrl()
  }
  const token = typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

export function extractApiError(err, fallback = 'An unexpected request error occurred.') {
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    return detail
      .map((item) => String(item.msg || JSON.stringify(item)).replace(/^Value error,\s*/i, ''))
      .join('; ')
  }
  return err?.message || fallback
}

export const authAPI = {
  register: (payload) => api.post('/auth/register', payload).then((r) => r.data),
  login: (payload) => api.post('/auth/login', payload).then((r) => r.data),
  profile: () => api.get('/auth/profile').then((r) => r.data),
}

export const dashboardAPI = {
  stats: () => api.get('/dashboard/stats').then((r) => r.data),
  health: () => api.get('/health').then((r) => r.data),
}

export const genesAPI = {
  search: (q, limit = 10) => api.get('/genes/search', { params: { q, limit } }).then((r) => r.data),
  detail: (geneId, saveToGraph = true) =>
    api.get(`/genes/${encodeURIComponent(geneId)}`, { params: { save_to_graph: saveToGraph } }).then((r) => r.data),
}

export const diseasesAPI = {
  search: (q, limit = 10) => api.get('/diseases/search', { params: { q, limit } }).then((r) => r.data),
  detail: (diseaseId, saveToGraph = true) =>
    api
      .get(`/diseases/${encodeURIComponent(diseaseId)}`, { params: { save_to_graph: saveToGraph } })
      .then((r) => r.data),
}

export const drugsAPI = {
  search: (q, limit = 10) => api.get('/drugs/search', { params: { q, limit } }).then((r) => r.data),
  detail: (drugId, saveToGraph = true) =>
    api.get(`/drugs/${encodeURIComponent(drugId)}`, { params: { save_to_graph: saveToGraph } }).then((r) => r.data),
}

export const graphAPI = {
  stats: () => api.get('/graph/stats').then((r) => r.data),
  overview: (limit = 60) => api.get('/graph/overview', { params: { limit } }).then((r) => r.data),
  seedSample: () => api.post('/graph/seed-sample').then((r) => r.data),
  search: (q, entityType = null) =>
    api.get('/graph/search', { params: { q, ...(entityType ? { entity_type: entityType } : {}) } }).then((r) => r.data),
  subgraph: (entityType, entityId) =>
    api.get(`/graph/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`).then((r) => r.data),
}

export const aiAPI = {
  ask: (question, limit = 25) => api.post('/ai/ask', { question, limit }).then((r) => r.data),
  summarize: (payload = {}) => api.post('/ai/summarize', payload).then((r) => r.data),
}

export const reportsAPI = {
  list: () => api.get('/reports').then((r) => r.data),
  generate: (payload) => api.post('/reports/generate', payload).then((r) => r.data),
  exportFile: (reportId, format) =>
    api
      .get('/reports/export', {
        params: { report_id: reportId, format },
        responseType: 'blob',
      })
      .then((r) => r.data),
}
