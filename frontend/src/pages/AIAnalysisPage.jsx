import { useState } from 'react'
import { ExternalLink, FileSearch, Network, Send, Sparkles } from 'lucide-react'
import { aiAPI, extractApiError } from '../services/api'
import {
  AcademicDisclaimer,
  EmptyState,
  ErrorBanner,
  LoadingSpinner,
} from '../components/StatusViews'

const EXAMPLE_QUESTIONS = [
  'What diseases are associated with EGFR?',
  'Which drugs target EGFR?',
  'Explain the relationship between BRCA1 and breast carcinoma.',
  'Show genes associated with diabetes.',
  'Which diseases are connected to TP53?',
  'Explain the drug-gene-disease network for BRAF and Vemurafenib.',
]

export default function AIAnalysisPage() {
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [summarizing, setSummarizing] = useState(false)
  const [error, setError] = useState('')
  const [qaResult, setQaResult] = useState(null)
  const [graphSummary, setGraphSummary] = useState(null)

  const handleAsk = async (qText) => {
    const q = (qText ?? question).trim()
    if (!q) return
    setQuestion(q)
    setAsking(true)
    setError('')
    try {
      const res = await aiAPI.ask(q, 25)
      setQaResult(res)
    } catch (err) {
      setError(extractApiError(err, 'AI analysis request failed.'))
    } finally {
      setAsking(false)
    }
  }

  const handleSummarizeOverview = async () => {
    setSummarizing(true)
    setError('')
    try {
      const res = await aiAPI.summarize({})
      setGraphSummary(res)
    } catch (err) {
      setError(extractApiError(err, 'Failed to summarize Neo4j knowledge graph.'))
    } finally {
      setSummarizing(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">AI Knowledge Graph Analysis</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            NLP entity extraction → Neo4j evidence retrieval → TF-IDF ranking → strictly grounded explanations.
          </p>
        </div>
        <button
          type="button"
          onClick={handleSummarizeOverview}
          disabled={summarizing}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 disabled:opacity-60 text-white text-xs font-medium transition-colors"
        >
          <Network className="w-4 h-4" />
          {summarizing ? 'Summarizing Graph...' : 'Summarize Neo4j Graph'}
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {/* Question Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          handleAsk()
        }}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3"
      >
        <label className="block text-xs font-semibold text-slate-700">
          Ask a natural-language biomedical question
        </label>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., What diseases are associated with EGFR? Which drugs target BRAF?"
            className="flex-1 px-4 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500/30 focus:border-purple-500"
          />
          <button
            type="submit"
            disabled={asking || question.trim().length < 3}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 disabled:opacity-50 text-white text-sm font-medium transition-colors"
          >
            <Send className="w-4 h-4" />
            <span>{asking ? 'Analyzing...' : 'Ask AI'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          {EXAMPLE_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => handleAsk(sample)}
              className="text-left text-xs px-3 py-1.5 rounded-full bg-slate-100 hover:bg-purple-50 hover:text-purple-800 text-slate-700 transition-colors"
            >
              {sample}
            </button>
          ))}
        </div>
      </form>

      {/* Graph Summary Output */}
      {summarizing ? (
        <LoadingSpinner label="Summarizing stored Neo4j network..." />
      ) : (
        graphSummary && (
          <section className="bg-white rounded-2xl border border-purple-200 p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-navy-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-600" /> Knowledge Graph Summary
              </h2>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 font-semibold">
                Mode: {graphSummary.mode}
              </span>
            </div>
            <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
              {graphSummary.summary}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <p className="text-slate-500">Nodes in Graph</p>
                <p className="text-lg font-bold text-slate-900">{graphSummary.total_nodes}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <p className="text-slate-500">Relationships</p>
                <p className="text-lg font-bold text-slate-900">{graphSummary.total_edges}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 col-span-2">
                <p className="text-slate-500">Top Hub Entities</p>
                <p className="font-semibold text-slate-800 mt-1">
                  {graphSummary.hub_entities.length > 0
                    ? graphSummary.hub_entities
                        .map((h) => `${h.label} (${h.connections})`)
                        .join(', ')
                    : '—'}
                </p>
              </div>
            </div>
          </section>
        )
      )}

      {/* Q&A Result */}
      {asking ? (
        <LoadingSpinner label="Extracting entities and querying Neo4j evidence..." />
      ) : qaResult ? (
        <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-navy-900">Evidence-Grounded Answer</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Intent: <span className="font-medium text-slate-700">{qaResult.detected_intent}</span>
                {qaResult.extracted_entities.length > 0 && (
                  <>
                    {' '}
                    · Extracted terms:{' '}
                    <span className="font-medium text-slate-700">
                      {qaResult.extracted_entities.join(', ')}
                    </span>
                  </>
                )}
              </p>
            </div>
            <span
              className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold ${
                qaResult.evidence_found
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {qaResult.mode}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-sm text-slate-800 leading-relaxed whitespace-pre-line">
            {qaResult.answer}
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
              <FileSearch className="w-3.5 h-3.5" /> Retrieved Supporting Evidence ({qaResult.evidence.length})
            </h3>
            {qaResult.evidence.length === 0 ? (
              <p className="text-xs text-slate-500">
                No relationship records were retrieved from Neo4j for this query.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {qaResult.evidence.map((ev, idx) => (
                  <div
                    key={`${ev.source_id}-${ev.relationship_type}-${ev.target_id}-${idx}`}
                    className="p-3 rounded-xl border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {ev.source_label}{' '}
                        <span className="text-purple-700 font-mono">-[{ev.relationship_type}]-&gt;</span>{' '}
                        {ev.target_label}
                      </p>
                      <p className="text-slate-500 mt-0.5">
                        Source: {ev.evidence_source || '—'} · Origin: {ev.data_origin}
                        {ev.publication_ref ? ` · ${ev.publication_ref}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {ev.confidence_score !== null && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-semibold">
                          Score: {ev.confidence_score}
                        </span>
                      )}
                      {ev.reference_url && (
                        <a
                          href={ev.reference_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 font-medium hover:underline"
                        >
                          Reference <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <AcademicDisclaimer text={qaResult.disclaimer} />
        </section>
      ) : (
        <EmptyState
          title="Ask a question or summarize your graph"
          description="Every answer is derived strictly from records stored in Neo4j. No targets, disease associations, or publications are ever fabricated."
        />
      )}
    </div>
  )
}
