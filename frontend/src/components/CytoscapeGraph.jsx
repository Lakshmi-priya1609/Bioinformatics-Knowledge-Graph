import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import cytoscape from 'cytoscape'

const GRAPH_STYLESHEET = [
  {
    selector: 'node',
    style: {
      label: 'data(label)',
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 6,
      'font-size': 11,
      'font-weight': 600,
      color: '#1e293b',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.85,
      'text-background-padding': '2px',
      width: 38,
      height: 38,
      'border-width': 2,
      'border-color': '#ffffff',
    },
  },
  {
    selector: 'node[entity_type = "Gene"]',
    style: {
      'background-color': '#2563eb',
      'border-color': '#93c5fd',
    },
  },
  {
    selector: 'node[entity_type = "Disease"]',
    style: {
      'background-color': '#dc2626',
      'border-color': '#fca5a5',
    },
  },
  {
    selector: 'node[entity_type = "Drug"]',
    style: {
      'background-color': '#16a34a',
      'border-color': '#86efac',
    },
  },
  {
    selector: 'node:selected',
    style: {
      'border-width': 4,
      'border-color': '#0f2447',
      width: 46,
      height: 46,
    },
  },
  {
    selector: 'edge',
    style: {
      width: 2,
      'line-color': '#94a3b8',
      'target-arrow-color': '#64748b',
      'target-arrow-shape': 'triangle',
      'curve-style': 'bezier',
      label: 'data(relationship_type)',
      'font-size': 9,
      color: '#475569',
      'text-rotation': 'autorotate',
      'text-background-color': '#f8fafc',
      'text-background-opacity': 0.9,
      'text-background-padding': '2px',
    },
  },
  {
    selector: 'edge[relationship_type = "ASSOCIATED_WITH"]',
    style: {
      'line-color': '#f87171',
      'target-arrow-color': '#dc2626',
    },
  },
  {
    selector: 'edge[relationship_type = "TARGETS"]',
    style: {
      'line-color': '#60a5fa',
      'target-arrow-color': '#2563eb',
    },
  },
  {
    selector: 'edge[relationship_type = "INDICATED_FOR"]',
    style: {
      'line-color': '#4ade80',
      'target-arrow-color': '#16a34a',
    },
  },
  {
    selector: 'edge:selected',
    style: {
      width: 3.5,
      'line-color': '#0f2447',
      'target-arrow-color': '#0f2447',
    },
  },
]

const LAYOUT_OPTIONS = {
  name: 'cose',
  animate: true,
  animationDuration: 450,
  nodeRepulsion: () => 8500,
  idealEdgeLength: () => 130,
  padding: 40,
}

const CytoscapeGraph = forwardRef(function CytoscapeGraph(
  { nodes, edges, nodeFilters, edgeFilters, onSelectNode, onSelectEdge, onExpandNode },
  ref
) {
  const containerRef = useRef(null)
  const cyRef = useRef(null)

  const elements = useMemo(() => {
    const visibleNodes = nodes.filter((n) => nodeFilters[n.entity_type])
    const visibleNodeIds = new Set(visibleNodes.map((n) => n.id))
    const visibleEdges = edges.filter(
      (e) =>
        edgeFilters[e.relationship_type] &&
        visibleNodeIds.has(e.source) &&
        visibleNodeIds.has(e.target)
    )

    return [
      ...visibleNodes.map((n) => ({
        data: {
          id: n.id,
          label: n.label,
          entity_type: n.entity_type,
          data_origin: n.data_origin,
          raw: n,
        },
      })),
      ...visibleEdges.map((e) => ({
        data: {
          id: e.id,
          source: e.source,
          target: e.target,
          relationship_type: e.relationship_type,
          raw: e,
        },
      })),
    ]
  }, [nodes, edges, nodeFilters, edgeFilters])

  useImperativeHandle(ref, () => ({
    zoomIn: () => {
      const cy = cyRef.current
      if (!cy) return
      cy.zoom({ level: cy.zoom() * 1.25, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } })
    },
    zoomOut: () => {
      const cy = cyRef.current
      if (!cy) return
      cy.zoom({ level: cy.zoom() * 0.8, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } })
    },
    resetView: () => {
      const cy = cyRef.current
      if (!cy) return
      cy.layout(LAYOUT_OPTIONS).run()
      cy.fit(undefined, 40)
    },
    exportPng: () => {
      const cy = cyRef.current
      if (!cy) return null
      return cy.png({ full: true, bg: '#ffffff', scale: 2 })
    },
  }))

  useEffect(() => {
    if (!containerRef.current) return

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: GRAPH_STYLESHEET,
      layout: LAYOUT_OPTIONS,
      minZoom: 0.25,
      maxZoom: 3,
      wheelSensitivity: 0.2,
    })

    cy.on('tap', 'node', (evt) => {
      const rawNode = evt.target.data('raw')
      onSelectNode?.(rawNode)
    })

    cy.on('dbltap', 'node', (evt) => {
      const rawNode = evt.target.data('raw')
      onExpandNode?.(rawNode)
    })

    cy.on('tap', 'edge', (evt) => {
      const rawEdge = evt.target.data('raw')
      onSelectEdge?.(rawEdge)
    })

    cyRef.current = cy
    return () => {
      cy.destroy()
      cyRef.current = null
    }
  }, [elements, onSelectNode, onSelectEdge, onExpandNode])

  return (
    <div
      ref={containerRef}
      className="w-full h-[540px] bg-slate-50/70 rounded-xl border border-slate-200"
      aria-label="Interactive Gene Disease Drug Knowledge Graph"
    />
  )
})

export default CytoscapeGraph
