import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Database, Dna, ExternalLink, Network } from 'lucide-react'
import { extractApiError, genesAPI } from '../services/api'
import EntitySearchShell from '../components/EntitySearchShell'
import { AcademicDisclaimer } from '../components/StatusViews'

export default function GeneSearchPage() {
  const [searchParams] = useSearchParams()
  const initialQuery = searchParams.get('q') || ''

  const [query, setQuery] = useState(initialQuery)
  const [results, setResults] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState(null)
  const [searching, setSearching] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [error, setError] = useState('')

  const loadDetail = useCallback(async (geneId) => {
    setSelectedId(geneId)
    setLoadingDetail(true)
    setError('')
    try {
      const data = await genesAPI.detail(geneId, true)
      setDetail(data)
    } catch (err) {
      setError(extractApiError(err, 'Failed to fetch gene details.'))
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
        const data = await genesAPI.search(q, 10)
        setResults(data.results)
        if (data.results.length > 0) {
          loadDetail(data.results[0].gene_id)
        }
      } catch (err) {
        setError(extractApiError(err, 'Gene search failed.'))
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
      title="Gene Search & Annotation"
      subtitle="Search by gene symbol, full name, Ensembl ID, or Entrez ID via MyGene.info, Open Targets, and UniProt."
      placeholder="Enter gene symbol or ID (e.g., EGFR, BRCA1, TP53, ENSG00000146648)..."
      suggestions={['EGFR', 'BRCA1', 'TP53', 'BRAF', 'INSR']}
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
          key={hit.gene_id}
          type="button"
          onClick={() => onSelect(hit.gene_id)}
          className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors ${
            activeId === hit.gene_id ? 'bg-blue-50/70 border-l-4 border-l-blue-600' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-sm text-navy-900">{hit.symbol}</span>
            <span className="text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
              {hit.gene_id}
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1 line-clamp-1">{hit.name}</p>
          <p className="text-[11px] text-slate-400 mt-1">
            {hit.organism} · Source: {hit.source}
          </p>
        </button>
      )}
      detailPanel={
        detail && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <Dna className="w-5 h-5 text-blue-600" />
                  <h2 className="text-xl font-bold text-navy-900">{detail.symbol}</h2>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                    {detail.gene_id}
                  </span>
                </div>
                <p className="text-sm text-slate-700 font-medium mt-1">{detail.name}</p>
                <p className="text-xs text-slate-500 mt-1">
                  Organism: {detail.organism}
                  {detail.uniprot_id ? ` · UniProt: ${detail.uniprot_id}` : ''}
                  {detail.entrez_id ? ` · Entrez: ${detail.entrez_id}` : ''}
                </p>
              </div>
              <Link
                to={`/graph?type=Gene&id=${encodeURIComponent(detail.gene_id)}`}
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

            {(detail.description || detail.uniprot_function) && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Gene & Protein Description
                </h3>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                  {detail.description || detail.uniprot_function}
                </p>
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Related Diseases ({detail.related_diseases.length})
              </h3>
              {detail.related_diseases.length === 0 ? (
                <p className="text-xs text-slate-500">No related diseases returned.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {detail.related_diseases.map((dis) => (
                    <div
                      key={dis.disease_id}
                      className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <Link
                          to={`/diseases?q=${encodeURIComponent(dis.disease_id)}`}
                          className="font-semibold text-slate-900 hover:text-blue-600 inline-flex items-center gap-1"
                        >
                          {dis.disease_name} <ExternalLink className="w-3 h-3" />
                        </Link>
                        <p className="text-slate-400 mt-0.5">
                          {dis.disease_id} · {dis.evidence_source}
                        </p>
                      </div>
                      {dis.association_score !== null && (
                        <span className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 font-semibold shrink-0">
                          Score: {dis.association_score}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Associated Drugs & Candidates ({detail.associated_drugs.length})
              </h3>
              {detail.associated_drugs.length === 0 ? (
                <p className="text-xs text-slate-500">No associated drug candidates returned.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                  {detail.associated_drugs.map((dr) => (
                    <Link
                      key={dr.drug_id}
                      to={`/drugs?q=${encodeURIComponent(dr.drug_id)}`}
                      className="p-3 rounded-xl border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/30 transition-colors text-xs"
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
                      <p className="text-slate-400 mt-1">
                        {dr.drug_id} {dr.drug_type ? `· ${dr.drug_type}` : ''}
                      </p>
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
