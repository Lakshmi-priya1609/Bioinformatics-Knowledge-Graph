import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Database, ExternalLink, FlaskConical, Network } from 'lucide-react'
import { drugsAPI, extractApiError } from '../services/api'
import EntitySearchShell from '../components/EntitySearchShell'
import { AcademicDisclaimer } from '../components/StatusViews'

export default function DrugSearchPage() {
  const [searchParams] = useSearchParams()
  const initialQuery = searchParams.get('q') || ''

  const [query, setQuery] = useState(initialQuery)
  const [results, setResults] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState(null)
  const [searching, setSearching] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [error, setError] = useState('')

  const loadDetail = useCallback(async (drugId) => {
    setSelectedId(drugId)
    setLoadingDetail(true)
    setError('')
    try {
      const data = await drugsAPI.detail(drugId, true)
      setDetail(data)
    } catch (err) {
      setError(extractApiError(err, 'Failed to fetch drug details.'))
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
        const data = await drugsAPI.search(q, 10)
        setResults(data.results)
        if (data.results.length > 0) {
          loadDetail(data.results[0].drug_id)
        }
      } catch (err) {
        setError(extractApiError(err, 'Drug search failed.'))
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
      title="Drug & Bioactivity Search"
      subtitle="Search compounds by name or ChEMBL ID via ChEMBL and Open Targets Platform."
      placeholder="Enter drug name or ChEMBL ID (e.g., gefitinib, olaparib, metformin, CHEMBL939)..."
      suggestions={['gefitinib', 'olaparib', 'vemurafenib', 'metformin']}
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
          key={hit.drug_id}
          type="button"
          onClick={() => onSelect(hit.drug_id)}
          className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors ${
            activeId === hit.drug_id ? 'bg-emerald-50/70 border-l-4 border-l-emerald-600' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-sm text-navy-900">{hit.drug_name}</span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                hit.is_approved
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {hit.clinical_stage}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {hit.drug_id} {hit.molecule_type ? `· ${hit.molecule_type}` : ''} · {hit.source}
          </p>
        </button>
      )}
      detailPanel={
        detail && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <FlaskConical className="w-5 h-5 text-emerald-600" />
                  <h2 className="text-xl font-bold text-navy-900">{detail.drug_name}</h2>
                  <span
                    className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${
                      detail.is_approved
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {detail.approval_status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  ID: {detail.drug_id} {detail.drug_type ? `· Type: ${detail.drug_type}` : ''}
                </p>
              </div>
              <Link
                to={`/graph?type=Drug&id=${encodeURIComponent(detail.drug_id)}`}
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
                Mechanisms of Action ({detail.mechanisms.length})
              </h3>
              {detail.mechanisms.length === 0 ? (
                <p className="text-xs text-slate-500">No curated mechanism of action reported.</p>
              ) : (
                <ul className="list-disc pl-5 text-xs sm:text-sm text-slate-700 space-y-1">
                  {detail.mechanisms.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Molecular Targets ({detail.molecular_targets.length})
              </h3>
              {detail.molecular_targets.length === 0 ? (
                <p className="text-xs text-slate-500">No molecular gene targets returned.</p>
              ) : (
                <div className="space-y-2">
                  {detail.molecular_targets.map((tgt) => (
                    <div
                      key={tgt.gene_id}
                      className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs"
                    >
                      <div>
                        <Link
                          to={`/genes?q=${encodeURIComponent(tgt.symbol)}`}
                          className="font-semibold text-slate-900 hover:text-blue-600 inline-flex items-center gap-1"
                        >
                          {tgt.symbol} — {tgt.name} <ExternalLink className="w-3 h-3" />
                        </Link>
                        <p className="text-slate-400 mt-0.5">
                          {tgt.gene_id} · {tgt.mechanism_of_action}
                        </p>
                      </div>
                      {tgt.action_type && (
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">
                          {tgt.action_type}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Associated Diseases & Indications ({detail.associated_diseases.length})
              </h3>
              {detail.associated_diseases.length === 0 ? (
                <p className="text-xs text-slate-500">No clinical indications returned.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-52 overflow-y-auto pr-1">
                  {detail.associated_diseases.map((ind) => (
                    <Link
                      key={ind.disease_id}
                      to={`/diseases?q=${encodeURIComponent(ind.disease_id)}`}
                      className="p-3 rounded-xl border border-slate-200 hover:border-rose-300 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate capitalize">
                          {ind.disease_name}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            ind.is_approved_indication
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {ind.clinical_stage}
                        </span>
                      </div>
                      <p className="text-slate-400 mt-1">{ind.disease_id}</p>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                ChEMBL Bioactivities ({detail.bioactivities.length})
              </h3>
              {detail.bioactivities.length === 0 ? (
                <p className="text-xs text-slate-500">No ChEMBL bioactivity assays returned.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">Assay</th>
                        <th className="px-3 py-2">Target</th>
                        <th className="px-3 py-2">Measurement</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.bioactivities.slice(0, 6).map((act, idx) => (
                        <tr key={`${act.assay_chembl_id}-${idx}`}>
                          <td className="px-3 py-2 font-medium text-slate-800">
                            {act.assay_chembl_id}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {act.target_pref_name || act.target_chembl_id || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            {act.standard_type
                              ? `${act.standard_type} ${act.standard_relation} ${act.standard_value} ${act.standard_units}`
                              : act.assay_description || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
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
