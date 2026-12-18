import { useEffect, useState } from 'react'
import { Download, FileJson, FileSpreadsheet, FileText, PlusCircle } from 'lucide-react'
import { extractApiError, reportsAPI } from '../services/api'
import {
  AcademicDisclaimer,
  EmptyState,
  ErrorBanner,
  LoadingSpinner,
} from '../components/StatusViews'

export default function ReportsPage() {
  const [reports, setReports] = useState([])
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [exporting, setExporting] = useState('')
  const [error, setError] = useState('')

  const [form, setForm] = useState({
    title: '',
    search_query: '',
    selected_gene: '',
    selected_disease: '',
    selected_drug: '',
  })

  const loadReports = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await reportsAPI.list()
      setReports(data.reports || [])
      if (data.reports?.length > 0 && !selected) {
        setSelected(data.reports[0])
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to load saved reports.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadReports()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleGenerate = async (e) => {
    e.preventDefault()
    setGenerating(true)
    setError('')
    try {
      const created = await reportsAPI.generate(form)
      setReports((prev) => [created, ...prev])
      setSelected(created)
      setForm({
        title: '',
        search_query: '',
        selected_gene: '',
        selected_disease: '',
        selected_drug: '',
      })
    } catch (err) {
      setError(extractApiError(err, 'Failed to generate report.'))
    } finally {
      setGenerating(false)
    }
  }

  const handleDownload = async (reportId, format) => {
    setExporting(`${reportId}-${format}`)
    setError('')
    try {
      const blob = await reportsAPI.exportFile(reportId, format)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `biograph-report-${reportId}.${format}`
      link.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(extractApiError(err, `Failed to export ${format.toUpperCase()} report.`))
    } finally {
      setExporting('')
    }
  }

  const updateField = (field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }))
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-navy-900">Research Reports & Exports</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Compile Neo4j entities, relationship evidence, and AI summaries into downloadable CSV, PDF, and JSON reports.
        </p>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {/* Generate New Report Form */}
      <form
        onSubmit={handleGenerate}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-navy-900 flex items-center gap-2">
            <PlusCircle className="w-4 h-4 text-blue-600" /> Generate New Report
          </h2>
          <button
            type="button"
            onClick={() =>
              setForm({
                title: 'EGFR Lung Carcinoma Network Brief',
                search_query: 'EGFR lung carcinoma gefitinib',
                selected_gene: 'EGFR',
                selected_disease: 'Lung carcinoma',
                selected_drug: 'Gefitinib',
              })
            }
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            Fill EGFR Example
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <input
            type="text"
            value={form.title}
            onChange={updateField('title')}
            placeholder="Report title (optional)"
            className="px-3.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <input
            type="text"
            value={form.search_query}
            onChange={updateField('search_query')}
            placeholder="Search query (e.g., EGFR lung cancer)"
            className="px-3.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <input
            type="text"
            value={form.selected_gene}
            onChange={updateField('selected_gene')}
            placeholder="Selected gene (e.g., EGFR, BRCA1)"
            className="px-3.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <input
            type="text"
            value={form.selected_disease}
            onChange={updateField('selected_disease')}
            placeholder="Selected disease (e.g., Lung carcinoma)"
            className="px-3.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <input
            type="text"
            value={form.selected_drug}
            onChange={updateField('selected_drug')}
            placeholder="Selected drug (e.g., Gefitinib)"
            className="px-3.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <button
            type="submit"
            disabled={generating}
            className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white font-medium transition-colors"
          >
            {generating ? 'Compiling Report...' : 'Generate & Save Report'}
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingSpinner label="Loading saved reports..." />
      ) : reports.length === 0 ? (
        <EmptyState
          title="No reports generated yet"
          description="Use the form above to generate an evidence-grounded biomedical network report and export it as CSV, PDF, or JSON."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              Saved Reports ({reports.length})
            </div>
            {reports.map((rep) => (
              <button
                key={rep.id}
                type="button"
                onClick={() => setSelected(rep)}
                className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors ${
                  selected?.id === rep.id ? 'bg-blue-50/70 border-l-4 border-l-blue-600' : ''
                }`}
              >
                <p className="font-semibold text-sm text-navy-900 line-clamp-1">{rep.title}</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {new Date(rep.created_at).toLocaleString()} · {rep.relationships.length} edges
                </p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8">
            {selected && (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <h2 className="text-lg font-bold text-navy-900">{selected.title}</h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Query: {selected.search_query || '—'} · Gene: {selected.selected_gene || '—'} ·
                      Disease: {selected.selected_disease || '—'} · Drug: {selected.selected_drug || '—'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { fmt: 'csv', label: 'CSV', icon: FileSpreadsheet },
                      { fmt: 'pdf', label: 'PDF', icon: FileText },
                      { fmt: 'json', label: 'JSON', icon: FileJson },
                    ].map((btn) => {
                      const Icon = btn.icon
                      const busy = exporting === `${selected.id}-${btn.fmt}`
                      return (
                        <button
                          key={btn.fmt}
                          type="button"
                          disabled={busy}
                          onClick={() => handleDownload(selected.id, btn.fmt)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
                        >
                          {busy ? <Download className="w-3.5 h-3.5 animate-bounce" /> : <Icon className="w-3.5 h-3.5" />}
                          <span>{btn.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    AI-Generated Summary
                  </h3>
                  <p className="text-sm text-slate-800 bg-slate-50 p-3.5 rounded-xl border border-slate-100 leading-relaxed">
                    {selected.ai_summary}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                    Relationships & Evidence ({selected.relationships.length})
                  </h3>
                  {selected.relationships.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No Neo4j relationships were matched for this report query.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {selected.relationships.map((rel, idx) => (
                        <div key={idx} className="p-3 rounded-xl border border-slate-200 text-xs">
                          <p className="font-semibold text-slate-900">{rel.description}</p>
                          <p className="text-slate-500 mt-1">
                            {rel.source} -[{rel.relationship_type}]-&gt; {rel.target} ·{' '}
                            {rel.publication_ref || rel.evidence_source} · {rel.data_origin}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {selected.references.length > 0 && (
                  <div className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Source References: </span>
                    {selected.references.join(', ')}
                  </div>
                )}

                <AcademicDisclaimer text={selected.disclaimer} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
