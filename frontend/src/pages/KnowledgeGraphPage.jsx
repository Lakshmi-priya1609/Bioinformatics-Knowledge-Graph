import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Database,
  Download,
  Expand,
  FileJson,
  Filter,
  Network,
  RotateCcw,
  Search,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import CytoscapeGraph from '../components/CytoscapeGraph'
import {
  AcademicDisclaimer,
  EmptyState,
  ErrorBanner,
  LoadingSpinner,
} from '../components/StatusViews'
import { aiAPI, extractApiError, graphAPI } from '../services/api'

const DEFAULT_NODE_FILTERS = { Gene: true, Disease: true, Drug: true }
const DEFAULT_EDGE_FILTERS = {
  ASSOCIATED_WITH: true,
  TARGETS: true,
  INDICATED_FOR: true,
}

export default function KnowledgeGraphPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const paramType = searchParams.get('type')
  const paramId = searchParams.get('id')

  const graphRef = useRef(null)
  const [nodes, setNodes] = useState([])
  const [edges, setEdges] = useState([])
  const [nodeFilters, setNodeFilters] = useState(DEFAULT_NODE_FILTERS)
  const [edgeFilters, setEdgeFilters] = useState(DEFAULT_EDGE_FILTERS)

  const [searchQuery, setSearchQuery] = useState('')
  const [searchHits, setSearchHits] = useState([])
  const [selectedNode, setSelectedNode] = useState(null)
  const [selectedEdge, setSelectedEdge] = useState(null)

  const [loading, setLoading] = useState(true)
  const [expanding, setExpanding] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [error, setError] = useState('')
  const [activeContextLabel, setActiveContextLabel] = useState('Neo4j Knowledge Graph')
  const [aiSummary, setAiSummary] = useState(null)
  const [summarizing, setSummarizing] = useState(false)

  const mergeSubgraph = useCallback((subgraphData, replace = false) => {
    if (replace) {
      setNodes(subgraphData.nodes || [])
      setEdges(subgraphData.edges || [])
      return
    }
    setNodes((prev) => {
      const map = new Map(prev.map((n) => [n.id, n]))
      for (const n of subgraphData.nodes || []) map.set(n.id, n)
      return Array.from(map.values())
    })
    setEdges((prev) => {
      const map = new Map(prev.map((e) => [e.id, e]))
      for (const e of subgraphData.edges || []) map.set(e.id, e)
      return Array.from(map.values())
    })
  }, [])

  const loadInitialGraph = useCallback(async () => {
    setLoading(true)
    setError('')
    setSelectedNode(null)
    setSelectedEdge(null)
    try {
      if (paramType && paramId) {
        const data = await graphAPI.subgraph(paramType, paramId)
        mergeSubgraph(data, true)
        setSelectedNode(data.center_entity)
        setActiveContextLabel(`${paramType}: ${data.center_entity.label}`)
      } else {
        const data = await graphAPI.overview(60)
        setNodes(data.nodes || [])
        setEdges(data.edges || [])
        setActiveContextLabel('Neo4j Stored Network Overview')
      }
    } catch (err) {
      setError(extractApiError(err, 'Could not load knowledge graph from Neo4j.'))
    } finally {
      setLoading(false)
    }
  }, [paramType, paramId, mergeSubgraph])

  useEffect(() => {
    loadInitialGraph()
  }, [loadInitialGraph])

  const handleNeo4jSearch = async (e) => {
    e.preventDefault()
    const q = searchQuery.trim()
    if (!q) return
    setError('')
    try {
      const res = await graphAPI.search(q)
      setSearchHits(res.results || [])
      if (res.results?.length === 0) {
        setError(`No Neo4j nodes matched "${q}". Search Gene/Disease/Drug pages first to ingest live API data.`)
      }
    } catch (err) {
      setError(extractApiError(err, 'Neo4j node search failed.'))
    }
  }

  const handleSelectEntityFromSearch = async (hit) => {
    setSearchHits([])
    setSearchParams({ type: hit.entity_type, id: hit.id })
  }

  const handleExpandNode = useCallback(
    async (node) => {
      if (!node) return
      setExpanding(true)
      setError('')
      try {
        const data = await graphAPI.subgraph(node.entity_type, node.id)
        mergeSubgraph(data, false)
        setSelectedNode(node)
        setSelectedEdge(null)
        setActiveContextLabel(`Expanded ${node.entity_type}: ${node.label}`)
      } catch (err) {
        setError(extractApiError(err, 'Failed to expand node neighbors from Neo4j.'))
      } finally {
        setExpanding(false)
      }
    },
    [mergeSubgraph]
  )

  const handleSeedSample = async () => {
    setSeeding(true)
    setError('')
    try {
      await graphAPI.seedSample()
      await loadInitialGraph()
    } catch (err) {
      setError(extractApiError(err, 'Failed to seed sample CSV dataset into Neo4j.'))
    } finally {
      setSeeding(false)
    }
  }

  const handleReset = () => {
    setNodeFilters(DEFAULT_NODE_FILTERS)
    setEdgeFilters(DEFAULT_EDGE_FILTERS)
    graphRef.current?.resetView()
  }

  const handleExportPng = () => {
    const dataUrl = graphRef.current?.exportPng()
    if (!dataUrl) return
    const link = document.createElement('a')
    link.href = dataUrl
    link.download = 'biograph-knowledge-graph.png'
    link.click()
  }

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify({ nodes, edges }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'biograph-subgraph.json'
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleSelectNode = useCallback((node) => {
    setSelectedNode(node)
    setSelectedEdge(null)
  }, [])

  const handleSelectEdge = useCallback((edge) => {
    setSelectedEdge(edge)
    setSelectedNode(null)
  }, [])

  const handleSummarizeGraph = async () => {
    if (nodes.length === 0) return
    setSummarizing(true)
    setError('')
    try {
      const visibleNodes = nodes.filter((n) => nodeFilters[n.entity_type])
      const visibleIds = new Set(visibleNodes.map((n) => n.id))
      const visibleEdges = edges.filter(
        (e) =>
          edgeFilters[e.relationship_type] &&
          visibleIds.has(e.source) &&
          visibleIds.has(e.target)
      )
      const res = await aiAPI.summarize({ nodes: visibleNodes, edges: visibleEdges })
      setAiSummary(res)
    } catch (err) {
      setError(extractApiError(err, 'Failed to summarize displayed graph.'))
    } finally {
      setSummarizing(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Interactive Knowledge Graph</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {activeContextLabel} · Drag nodes, zoom, filter, or double-click any node to expand Neo4j neighbors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => graphRef.current?.zoomIn()}
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => graphRef.current?.zoomOut()}
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            disabled={nodes.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700"
          >
            <Download className="w-3.5 h-3.5" /> Export PNG
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            disabled={nodes.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-50 text-white text-xs font-medium"
          >
            <FileJson className="w-3.5 h-3.5" /> Export JSON
          </button>
          <button
            type="button"
            onClick={handleSummarizeGraph}
            disabled={nodes.length === 0 || summarizing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-purple-700 hover:bg-purple-800 disabled:opacity-50 text-white text-xs font-medium"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {summarizing ? 'Summarizing...' : 'AI Summary'}
          </button>
        </div>
      </div>

      {aiSummary && (
        <div className="bg-purple-50/70 border border-purple-200 rounded-2xl p-4 text-xs sm:text-sm text-slate-800 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-purple-900 inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-purple-600" /> AI Summary of Displayed Graph ({aiSummary.mode})
            </span>
            <button
              type="button"
              onClick={() => setAiSummary(null)}
              className="text-xs text-purple-700 hover:underline"
            >
              Hide
            </button>
          </div>
          <p className="leading-relaxed">{aiSummary.summary}</p>
        </div>
      )}

      {/* Neo4j Search + Filters Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
          <form onSubmit={handleNeo4jSearch} className="relative flex-1 max-w-md flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Focus Neo4j node (e.g., EGFR, Lung, Gefitinib)..."
                className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-navy-900 text-white text-xs font-medium hover:bg-navy-800"
            >
              Find in Neo4j
            </button>
          </form>

          {paramType && (
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="text-xs font-medium text-blue-600 hover:underline self-start md:self-center"
            >
              Show Full Overview
            </button>
          )}
        </div>

        {searchHits.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {searchHits.map((hit) => (
              <button
                key={`${hit.entity_type}-${hit.id}`}
                type="button"
                onClick={() => handleSelectEntityFromSearch(hit)}
                className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-xs font-medium text-navy-900"
              >
                {hit.entity_type}: {hit.label} ({hit.id})
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
            <Filter className="w-3.5 h-3.5" /> Nodes:
          </span>
          {[
            { key: 'Gene', label: 'Genes (Blue)', dot: 'bg-blue-600' },
            { key: 'Disease', label: 'Diseases (Red)', dot: 'bg-red-600' },
            { key: 'Drug', label: 'Drugs (Green)', dot: 'bg-green-600' },
          ].map((item) => (
            <label key={item.key} className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={nodeFilters[item.key]}
                onChange={(e) =>
                  setNodeFilters((prev) => ({ ...prev, [item.key]: e.target.checked }))
                }
                className="rounded border-slate-300"
              />
              <span className={`w-2.5 h-2.5 rounded-full ${item.dot}`} />
              <span className="text-slate-700 font-medium">{item.label}</span>
            </label>
          ))}

          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 ml-2">
            Relationships:
          </span>
          {['ASSOCIATED_WITH', 'TARGETS', 'INDICATED_FOR'].map((rel) => (
            <label key={rel} className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={edgeFilters[rel]}
                onChange={(e) =>
                  setEdgeFilters((prev) => ({ ...prev, [rel]: e.target.checked }))
                }
                className="rounded border-slate-300"
              />
              <span className="text-slate-700 font-medium">{rel}</span>
            </label>
          ))}
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {loading ? (
        <LoadingSpinner label="Querying Neo4j knowledge graph..." />
      ) : nodes.length === 0 ? (
        <EmptyState
          title="Your Neo4j knowledge graph has no nodes yet"
          description="Load the starter sample CSV dataset into Neo4j, or search any Gene, Disease, or Drug to automatically populate Neo4j with live biomedical data."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={handleSeedSample}
                disabled={seeding}
                className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-medium"
              >
                {seeding ? 'Seeding Sample CSV...' : 'Load Sample CSV Dataset'}
              </button>
              <Link
                to="/genes?q=EGFR"
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                Ingest Live Gene (EGFR)
              </Link>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-3 shadow-xs">
            <CytoscapeGraph
              ref={graphRef}
              nodes={nodes}
              edges={edges}
              nodeFilters={nodeFilters}
              edgeFilters={edgeFilters}
              onSelectNode={handleSelectNode}
              onSelectEdge={handleSelectEdge}
              onExpandNode={handleExpandNode}
            />
            <div className="mt-2.5 px-1 flex flex-wrap items-center justify-between text-[11px] text-slate-500">
              <span>
                Showing {nodes.length} nodes & {edges.length} directed relationships from Neo4j
              </span>
              <span>Tip: Click a node or edge to inspect · Double-click a node to expand</span>
            </div>
          </div>

          {/* Node / Edge Inspector Panel */}
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
            {selectedNode ? (
              <>
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <span
                      className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full text-white ${
                        selectedNode.entity_type === 'Gene'
                          ? 'bg-blue-600'
                          : selectedNode.entity_type === 'Disease'
                          ? 'bg-red-600'
                          : 'bg-green-600'
                      }`}
                    >
                      {selectedNode.entity_type}
                    </span>
                    <h2 className="text-lg font-bold text-navy-900 mt-1.5">{selectedNode.label}</h2>
                    <p className="text-xs text-slate-500">{selectedNode.id}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    <Database className="w-3 h-3" /> {selectedNode.data_origin}
                  </span>
                </div>

                <dl className="space-y-2.5 text-xs">
                  {Object.entries(selectedNode.properties || {})
                    .filter(([k, v]) => v !== '' && v !== null && k !== 'updated_at')
                    .map(([key, val]) => (
                      <div key={key} className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                        <dt className="font-semibold text-slate-500 uppercase text-[10px]">{key}</dt>
                        <dd className="text-slate-800 mt-0.5 break-words">{String(val)}</dd>
                      </div>
                    ))}
                </dl>

                <button
                  type="button"
                  onClick={() => handleExpandNode(selectedNode)}
                  disabled={expanding}
                  className="w-full py-2 px-3 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Expand className="w-3.5 h-3.5" />
                  {expanding ? 'Querying Neo4j...' : 'Expand Neighbors from Neo4j'}
                </button>
              </>
            ) : selectedEdge ? (
              <>
                <div className="pb-3 border-b border-slate-100">
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-800">
                    Relationship Evidence
                  </span>
                  <h2 className="text-base font-bold text-navy-900 mt-2">
                    {selectedEdge.relationship_type}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {selectedEdge.source} → {selectedEdge.target}
                  </p>
                </div>

                <dl className="space-y-2.5 text-xs">
                  <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    <dt className="font-semibold text-slate-500 uppercase text-[10px]">Evidence Source</dt>
                    <dd className="text-slate-800 mt-0.5">{selectedEdge.evidence_source || '—'}</dd>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    <dt className="font-semibold text-slate-500 uppercase text-[10px]">Evidence Type</dt>
                    <dd className="text-slate-800 mt-0.5">{selectedEdge.evidence_type || '—'}</dd>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    <dt className="font-semibold text-slate-500 uppercase text-[10px]">Confidence / Association Score</dt>
                    <dd className="text-slate-800 mt-0.5">
                      {selectedEdge.confidence_score !== null ? selectedEdge.confidence_score : 'Not scored'}
                    </dd>
                  </div>
                  {selectedEdge.publication_ref && (
                    <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                      <dt className="font-semibold text-slate-500 uppercase text-[10px]">Publication Reference</dt>
                      <dd className="text-slate-800 mt-0.5">{selectedEdge.publication_ref}</dd>
                    </div>
                  )}
                  <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    <dt className="font-semibold text-slate-500 uppercase text-[10px]">Data Origin & Updated</dt>
                    <dd className="text-slate-800 mt-0.5">
                      {selectedEdge.data_origin} · {selectedEdge.last_updated || '—'}
                    </dd>
                  </div>
                </dl>
              </>
            ) : (
              <div className="py-8 text-center space-y-2">
                <Network className="w-8 h-8 text-slate-400 mx-auto" />
                <h3 className="text-sm font-semibold text-slate-800">Node & Edge Inspector</h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Click any blue Gene, red Disease, green Drug node, or connecting arrow to inspect
                  its properties and supporting biomedical evidence.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <AcademicDisclaimer />
    </div>
  )
}
