import axios from 'axios'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api'
const TOKEN_KEY = 'biograph_token'

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

export function extractApiError(err, fallback = 'An unexpected request error occurred.') {
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    return detail.map((item) => item.msg || JSON.stringify(item)).join('; ')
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
