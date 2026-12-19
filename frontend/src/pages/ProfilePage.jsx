import { Building2, Calendar, Mail, ShieldCheck, UserCircle } from 'lucide-react'
import { useAuth } from '../services/AuthContext'
import { AcademicDisclaimer } from '../components/StatusViews'
import MobileConnectionPanel from '../components/MobileConnectionPanel'

export default function ProfilePage() {
  const { user, logout } = useAuth()

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-navy-900">Researcher Profile</h1>
        <p className="text-sm text-slate-500 mt-1">
          Authenticated session managed via JWT and PostgreSQL.
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-4 pb-5 border-b border-slate-100">
          <div className="w-14 h-14 rounded-2xl bg-navy-900 text-blue-300 flex items-center justify-center">
            <UserCircle className="w-8 h-8" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{user?.full_name}</h2>
            <p className="text-xs font-medium text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full inline-block mt-1">
              {user?.role || 'Academic Researcher'}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <dt className="text-xs text-slate-500 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5" /> Email
            </dt>
            <dd className="font-medium text-slate-900 mt-1">{user?.email}</dd>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <dt className="text-xs text-slate-500 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" /> Institution
            </dt>
            <dd className="font-medium text-slate-900 mt-1">
              {user?.institution || 'Not specified'}
            </dd>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <dt className="text-xs text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" /> Member Since
            </dt>
            <dd className="font-medium text-slate-900 mt-1">
              {user?.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}
            </dd>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <dt className="text-xs text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" /> Account ID
            </dt>
            <dd className="font-medium text-slate-900 mt-1">#{user?.id}</dd>
          </div>
        </dl>

        <div className="pt-2">
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold transition-colors"
          >
            Sign Out
          </button>
        </div>
      </div>

      <MobileConnectionPanel />

      <AcademicDisclaimer />
    </div>
  )
}
