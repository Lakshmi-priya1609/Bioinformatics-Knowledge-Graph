import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Database, ExternalLink, Network, Stethoscope } from 'lucide-react'
import { diseasesAPI, extractApiError } from '../services/api'
import EntitySearchShell from '../components/EntitySearchShell'
import { AcademicDisclaimer } from '../components/StatusViews'

export default function DiseaseSearchPage() {
  const [searchParams] = useSearchParams()
  const initialQuery = searchParams.get('q') || ''

  const [query, setQuery] = useState(initialQuery)
  const [results, setResults] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState(null)
  const [searching, setSearching] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [error, setError] = useState('')

  const loadDetail = useCallback(async (diseaseId) => {
    setSelectedId(diseaseId)
    setLoadingDetail(true)
    setError('')
    try {
      const data = await diseasesAPI.detail(diseaseId, true)
      setDetail(data)
    } catch (err) {
      setError(extractApiError(err, 'Failed to fetch disease details.'))
    } finally {
      setLoadingDetail(false)
    }
  }, [])

  const runSearch = useCallback(
    async (term) => {
      const q = term.trim()
      if (!q) return
      setSearching(true)
      setError('')
      setDetail(null)
      setSelectedId('')
      try {
        const data = await diseasesAPI.search(q, 10)
        setResults(data.results)
        if (data.results.length > 0) {
          loadDetail(data.results[0].disease_id)
        }
      } catch (err) {
        setError(extractApiError(err, 'Disease search failed.'))
      } finally {
        setSearching(false)
      }
    },
    [loadDetail]
  )

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery)
      runSearch(initialQuery)
    }
  }, [initialQuery, runSearch])

  return (
    <EntitySearchShell
      title="Disease Search & Evidence"
      subtitle="Search by disease name or MONDO / EFO / DOID identifier using the Open Targets Platform."
      placeholder="Enter disease name or ID (e.g., lung carcinoma, breast cancer, MONDO_0005138)..."
      suggestions={['lung carcinoma', 'breast carcinoma', 'melanoma', 'type 2 diabetes']}
      query={query}
      onQueryChange={setQuery}
      onSearch={runSearch}
      searching={searching}
      loadingDetail={loadingDetail}
      error={error}
      onClearError={() => setError('')}
      results={results}
      selectedId={selectedId}
      onSelectResult={loadDetail}
      renderHit={(hit, activeId, onSelect) => (
        <button
          key={hit.disease_id}
          type="button"
          onClick={() => onSelect(hit.disease_id)}
          className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors ${
            activeId === hit.disease_id ? 'bg-rose-50/60 border-l-4 border-l-rose-500' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-sm text-navy-900">{hit.disease_name}</span>
            <span className="text-[11px] px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-medium shrink-0">
              {hit.disease_id}
            </span>
          </div>
          {hit.description && (
            <p className="text-xs text-slate-600 mt-1 line-clamp-2">{hit.description}</p>
          )}
        </button>
      )}
      detailPanel={
        detail && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <Stethoscope className="w-5 h-5 text-rose-600" />
                  <h2 className="text-xl font-bold text-navy-900 capitalize">
                    {detail.disease_name}
                  </h2>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  ID: {detail.disease_id} · Ontology: {detail.ontology_id}
                </p>
              </div>
              <Link
                to={`/graph?type=Disease&id=${encodeURIComponent(detail.disease_id)}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-medium"
              >
                <Network className="w-3.5 h-3.5" /> View in Graph
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
                  detail.saved_to_graph
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                <Database className="w-3 h-3" /> {detail.graph_message}
              </span>
              <span className="text-slate-500">Sources: {detail.sources.join(', ')}</span>
            </div>

            {detail.description && (
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                {detail.description}
              </p>
            )}

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Associated Genes ({detail.associated_genes.length})
              </h3>
              {detail.associated_genes.length === 0 ? (
                <p className="text-xs text-slate-500">No associated genes returned.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {detail.associated_genes.map((g) => (
                    <div
                      key={g.gene_id}
                      className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <Link
                          to={`/genes?q=${encodeURIComponent(g.symbol)}`}
                          className="font-semibold text-slate-900 hover:text-blue-600 inline-flex items-center gap-1"
                        >
                          {g.symbol} — {g.name} <ExternalLink className="w-3 h-3" />
                        </Link>
                        <p className="text-slate-400 mt-0.5">
                          {g.gene_id} · {g.evidence_source}
                        </p>
                      </div>
                      {g.association_score !== null && (
                        <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 font-semibold shrink-0">
                          Score: {g.association_score}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Related Drugs & Clinical Candidates ({detail.related_drugs.length})
              </h3>
              {detail.related_drugs.length === 0 ? (
                <p className="text-xs text-slate-500">No related drugs returned.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                  {detail.related_drugs.map((dr) => (
                    <Link
                      key={dr.drug_id}
                      to={`/drugs?q=${encodeURIComponent(dr.drug_id)}`}
                      className="p-3 rounded-xl border border-slate-200 hover:border-emerald-300 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">{dr.drug_name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            dr.is_approved
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {dr.clinical_stage}
                        </span>
                      </div>
                      <p className="text-slate-400 mt-1">{dr.drug_id}</p>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <AcademicDisclaimer />
          </div>
        )
      }
    />
  )
}
