import { Search } from 'lucide-react'
import { EmptyState, ErrorBanner, LoadingSpinner } from './StatusViews'

export default function EntitySearchShell({
  title,
  subtitle,
  placeholder,
  suggestions = [],
  query,
  onQueryChange,
  onSearch,
  searching,
  loadingDetail,
  error,
  onClearError,
  results,
  selectedId,
  onSelectResult,
  renderHit,
  detailPanel,
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-navy-900">{title}</h1>
        <p className="text-sm text-slate-500 mt-1">{subtitle}</p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSearch(query)
        }}
        className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3"
      >
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={placeholder}
              className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !query.trim()}
            className="px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 disabled:opacity-50 text-white text-sm font-medium transition-colors"
          >
            {searching ? 'Searching...' : 'Search APIs'}
          </button>
        </div>

        {suggestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Try:</span>
            {suggestions.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  onQueryChange(item)
                  onSearch(item)
                }}
                className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 font-medium transition-colors"
              >
                {item}
              </button>
            ))}
          </div>
        )}
      </form>

      <ErrorBanner message={error} onDismiss={onClearError} />

      {searching ? (
        <LoadingSpinner label="Querying external biomedical APIs..." />
      ) : results === null ? (
        <EmptyState
          title="Search to explore real biomedical records"
          description="Results are fetched live from MyGene.info, Open Targets Platform, ChEMBL, and UniProt, normalized, and saved to Neo4j when connected."
        />
      ) : results.length === 0 ? (
        <EmptyState
          title="No matching records found"
          description="Try a different symbol, full name, or standard identifier (e.g., Ensembl ID, MONDO/EFO ID, or ChEMBL ID)."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              Matching Records ({results.length})
            </div>
            {results.map((hit) => renderHit(hit, selectedId, onSelectResult))}
          </div>

          <div className="lg:col-span-7">
            {loadingDetail ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-6">
                <LoadingSpinner label="Fetching normalized profile, evidence, and relationships..." />
              </div>
            ) : detailPanel ? (
              detailPanel
            ) : (
              <EmptyState
                title="Select a record on the left"
                description="Click any search result to retrieve full annotations, evidence scores, and save its relationships into Neo4j."
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
