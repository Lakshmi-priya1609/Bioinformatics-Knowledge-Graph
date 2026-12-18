import { useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  Dna,
  FileText,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Search,
  Sparkles,
  Stethoscope,
  UserCircle,
  X,
} from 'lucide-react'
import { useAuth } from '../services/AuthContext'

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/genes', label: 'Gene Search', icon: Dna },
  { to: '/diseases', label: 'Disease Search', icon: Stethoscope },
  { to: '/drugs', label: 'Drug Search', icon: FlaskConical },
  { to: '/graph', label: 'Knowledge Graph', icon: Network },
  { to: '/ai', label: 'AI Analysis', icon: Sparkles },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/profile', label: 'Profile', icon: UserCircle },
]

export default function Layout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [quickType, setQuickType] = useState('genes')
  const [quickQuery, setQuickQuery] = useState('')

  const handleQuickSearch = (e) => {
    e.preventDefault()
    const q = quickQuery.trim()
    if (!q) return
    navigate(`/${quickType}?q=${encodeURIComponent(q)}`)
    setQuickQuery('')
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-800">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-slate-900/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 bg-navy-900 text-white flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-blue-500/20 text-blue-300">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <p className="font-semibold text-sm tracking-wide">BioGraph AI</p>
              <p className="text-[11px] text-blue-200/80">Gene–Disease–Drug</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-300 hover:text-white"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            )
          })}
        </nav>

        <div className="p-4 m-3 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300 space-y-2">
          <p className="font-semibold text-white">Academic Research Only</p>
          <p className="leading-relaxed text-slate-300/90">
            For educational exploration only. Not for clinical diagnosis or treatment.
          </p>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-10">
          <div className="flex items-center gap-3 flex-1 max-w-2xl">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <form onSubmit={handleQuickSearch} className="flex flex-1 gap-2">
              <select
                value={quickType}
                onChange={(e) => setQuickType(e.target.value)}
                aria-label="Entity search type"
                className="text-xs sm:text-sm bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-2 text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="genes">Gene</option>
                <option value="diseases">Disease</option>
                <option value="drugs">Drug</option>
              </select>
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  placeholder="Quick search (e.g., EGFR, melanoma, gefitinib)..."
                  className="w-full pl-9 pr-4 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                className="hidden sm:inline-flex px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-medium transition-colors"
              >
                Search
              </button>
            </form>
          </div>

          <div className="flex items-center gap-3">
            <NavLink
              to="/profile"
              className="hidden md:flex items-center gap-2 text-xs font-medium text-slate-700 hover:text-navy-900"
            >
              <UserCircle className="w-4 h-4 text-blue-600" />
              <span>{user?.full_name || 'Researcher'}</span>
            </NavLink>
            <button
              type="button"
              onClick={() => {
                logout()
                navigate('/login')
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
