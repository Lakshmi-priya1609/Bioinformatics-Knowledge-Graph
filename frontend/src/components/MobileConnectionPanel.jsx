import { useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronUp, Loader2, Server, Smartphone, XCircle } from 'lucide-react'
import { api, getApiBaseUrl, isNativeMobileApp, resetApiBaseUrl, setApiBaseUrl } from '../services/api'

export default function MobileConnectionPanel() {
  const [open, setOpen] = useState(false)
  const [urlInput, setUrlInput] = useState(() => getApiBaseUrl())
  const [testing, setTesting] = useState(false)
  const [status, setStatus] = useState(null)

  const handleApplyAndTest = async (targetUrl) => {
    const chosen = targetUrl !== undefined ? targetUrl : urlInput
    const activeUrl = chosen ? setApiBaseUrl(chosen) : resetApiBaseUrl()
    setUrlInput(activeUrl)
    setTesting(true)
    setStatus(null)
    try {
      const res = await api.get('/health', { baseURL: activeUrl, timeout: 8000 })
      setStatus({
        ok: true,
        message: `Connected (${res.data?.neo4j?.status || 'neo4j'}, ${res.data?.postgres?.status || 'db'})`,
      })
    } catch (err) {
      setStatus({
        ok: false,
        message: err?.message || 'Unable to reach backend server URL.',
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between text-slate-600 hover:text-slate-900 font-medium"
      >
        <span className="flex items-center gap-2">
          <Smartphone className="w-3.5 h-3.5 text-blue-600" />
          <span>Mobile App & Backend Server Settings</span>
          {isNativeMobileApp() && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-semibold">
              Android App
            </span>
          )}
        </span>
        {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
      </button>

      {open && (
        <div className="px-3.5 pb-3.5 pt-1 border-t border-slate-200 space-y-2.5">
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Active API: <code className="text-slate-800 font-semibold">{getApiBaseUrl()}</code>. Use{' '}
            <code>10.0.2.2:8000</code> in Android Emulator or your PC&apos;s Wi-Fi IP (e.g.{' '}
            <code>http://192.168.1.10:8000/api</code>) on a physical phone.
          </p>

          <div className="flex gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => handleApplyAndTest('http://10.0.2.2:8000/api')}
              className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700"
            >
              Android Emulator
            </button>
            <button
              type="button"
              onClick={() => handleApplyAndTest('http://127.0.0.1:8000/api')}
              className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700"
            >
              Localhost
            </button>
            <button
              type="button"
              onClick={() => handleApplyAndTest('')}
              className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700"
            >
              Auto-Detect
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://192.168.1.10:8000/api"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            <button
              type="button"
              disabled={testing}
              onClick={() => handleApplyAndTest(urlInput)}
              className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Server className="w-3.5 h-3.5" />}
              <span>Save &amp; Test</span>
            </button>
          </div>

          {status && (
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium ${
                status.ok
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {status.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 shrink-0" />}
              <span>{status.message}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
