import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Clock,
  Dna,
  FlaskConical,
  Network,
  RefreshCw,
  Stethoscope,
} from 'lucide-react'
import { dashboardAPI, extractApiError } from '../services/api'
import {
  AcademicDisclaimer,
  EmptyState,
  ErrorBanner,
  LoadingSpinner,
} from '../components/StatusViews'

function FrequencyBarList({ title, items, emptyText, accentClass, routePrefix }) {
  const maxCount = Math.max(...items.map((item) => item.count), 1)
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
      <h3 className="text-sm font-semibold text-navy-900 mb-3">{title}</h3>
      {items.length === 0 ? (
        <p className="text-xs text-slate-500 py-4">{emptyText}</p>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const pct = Math.round((item.count / maxCount) * 100)
            return (
              <div key={`${item.label}-${item.entity_id}`}>
                <div className="flex items-center justify-between text-xs mb-1">
                  <Link
                    to={`${routePrefix}?q=${encodeURIComponent(item.entity_id || item.label)}`}
                    className="font-medium text-slate-800 hover:text-blue-600 truncate"
                  >
                    {item.label}
                  </Link>
                  <span className="text-slate-500 font-semibold ml-2">{item.count}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div className={`h-full rounded-full ${accentClass}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function DashboardPage() {
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadStats = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await dashboardAPI.stats()
      setStats(data)
    } catch (err) {
      setError(extractApiError(err, 'Failed to load dashboard statistics.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadStats()
  }, [])

  if (loading) {
    return <LoadingSpinner label="Loading live Neo4j & PostgreSQL metrics..." />
  }

  const statCards = [
    {
      label: 'Total Genes Collected',
      value: stats?.total_genes ?? 0,
      icon: Dna,
      badge: 'text-blue-700 bg-blue-50 border-blue-100',
    },
    {
      label: 'Total Diseases Collected',
      value: stats?.total_diseases ?? 0,
      icon: Stethoscope,
      badge: 'text-rose-700 bg-rose-50 border-rose-100',
    },
    {
      label: 'Total Drugs Collected',
      value: stats?.total_drugs ?? 0,
      icon: FlaskConical,
      badge: 'text-emerald-700 bg-emerald-50 border-emerald-100',
    },
    {
      label: 'Relationships Identified',
      value: stats?.total_relationships ?? 0,
      icon: Network,
      badge: 'text-purple-700 bg-purple-50 border-purple-100',
    },
  ]

  const entityTotal =
    (stats?.total_genes || 0) + (stats?.total_diseases || 0) + (stats?.total_drugs || 0)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Biomedical Research Dashboard</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Live counts calculated directly from Neo4j and PostgreSQL records.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
              stats?.neo4j_connected
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            {stats?.neo4j_connected ? 'Neo4j Connected' : 'Neo4j Offline / Unconfigured'}
          </span>
          <button
            type="button"
            onClick={loadStats}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {/* Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => {
          const Icon = card.icon
          return (
            <div
              key={card.label}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center justify-between"
            >
              <div>
                <p className="text-xs font-medium text-slate-500">{card.label}</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{card.value}</p>
              </div>
              <div className={`p-3 rounded-xl border ${card.badge}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
          )
        })}
      </section>

      {/* Statistical Composition Chart */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-navy-900">Knowledge Graph Composition</h2>
            <p className="text-xs text-slate-500">
              Sample CSV nodes: <span className="font-semibold">{stats?.sample_nodes ?? 0}</span> ·
              Live API nodes: <span className="font-semibold">{stats?.live_nodes ?? 0}</span>
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500">Total Nodes: {entityTotal}</span>
        </div>

        {entityTotal === 0 ? (
          <EmptyState
            title="No nodes stored in Neo4j yet"
            description="Seed the sample dataset or search for a Gene, Disease, or Drug to populate Neo4j with real biomedical records."
            action={
              <Link
                to="/genes?q=EGFR"
                className="inline-flex px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-medium hover:bg-navy-800"
              >
                Explore Gene EGFR
              </Link>
            }
          />
        ) : (
          <div className="space-y-3">
            {[
              { label: 'Genes', count: stats.total_genes, color: 'bg-blue-600' },
              { label: 'Diseases', count: stats.total_diseases, color: 'bg-rose-500' },
              { label: 'Drugs', count: stats.total_drugs, color: 'bg-emerald-600' },
            ].map((bar) => {
              const pct = Math.round((bar.count / entityTotal) * 100)
              return (
                <div key={bar.label}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-medium text-slate-700">{bar.label}</span>
                    <span className="text-slate-500">
                      {bar.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-3 rounded-full bg-slate-100 overflow-hidden">
                    <div className={`h-full rounded-full ${bar.color}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Most Frequently Searched Charts */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <FrequencyBarList
          title="Most Searched Genes"
          items={stats?.top_genes || []}
          emptyText="No gene searches recorded yet."
          accentClass="bg-blue-600"
          routePrefix="/genes"
        />
        <FrequencyBarList
          title="Most Searched Diseases"
          items={stats?.top_diseases || []}
          emptyText="No disease searches recorded yet."
          accentClass="bg-rose-500"
          routePrefix="/diseases"
        />
        <FrequencyBarList
          title="Most Searched Drugs"
          items={stats?.top_drugs || []}
          emptyText="No drug searches recorded yet."
          accentClass="bg-emerald-600"
          routePrefix="/drugs"
        />
      </section>

      {/* Recent Searches & Recently Explored Graphs */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-navy-900 mb-3 flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-600" /> Recent Searches
          </h2>
          {!stats?.recent_searches?.length ? (
            <p className="text-xs text-slate-500 py-4">
              Your recent Gene, Disease, and Drug searches will appear here.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {stats.recent_searches.map((item) => (
                <li key={item.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium mr-2">
                      {item.entity_type}
                    </span>
                    <span className="font-medium text-slate-900">
                      {item.entity_label || item.query_text}
                    </span>
                  </div>
                  <span className="text-slate-400 shrink-0">
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-navy-900 mb-3 flex items-center gap-2">
            <Network className="w-4 h-4 text-purple-600" /> Recently Explored Entities & Graphs
          </h2>
          {!stats?.recent_graphs?.length ? (
            <p className="text-xs text-slate-500 py-4">
              Inspect a Gene, Disease, Drug, or Knowledge Graph to track explored networks.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {stats.recent_graphs.map((item) => (
                <li key={item.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-medium mr-2">
                      {item.entity_type}
                    </span>
                    <span className="font-medium text-slate-900">
                      {item.entity_label || item.entity_id || item.query_text}
                    </span>
                  </div>
                  {item.entity_id && (
                    <Link
                      to={`/graph?type=${encodeURIComponent(item.entity_type)}&id=${encodeURIComponent(
                        item.entity_id
                      )}`}
                      className="text-blue-600 font-semibold hover:underline shrink-0"
                    >
                      Open Graph →
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <AcademicDisclaimer />
    </div>
  )
}
