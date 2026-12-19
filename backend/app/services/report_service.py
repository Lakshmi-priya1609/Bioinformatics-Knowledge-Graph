import csv
import io
import json
from typing import Any
from xml.sax.saxutils import escape as xml_escape

from fastapi import HTTPException, status
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.config import Settings
from app.database.app_store import AppDataStore, ReportRecord
from app.database.neo4j_db import Neo4jDatabase
from app.models.ai import AISummarizeRequest
from app.models.graph import GraphEdgeResponse, GraphNodeResponse
from app.models.reports import (
    ExportFormat,
    ReportDetailResponse,
    ReportGenerateRequest,
    ReportRelationshipItem,
)
from app.services.ai_service import AIService
from app.services.graph_service import GraphService


def _describe_relationship(
    src_label: str, rel_type: str, dst_label: str, evidence_source: str, score: float | None
) -> str:
    """Create a plain-English relationship description strictly from retrieved fields."""
    score_part = f" (confidence score: {score})" if score is not None else ""
    source_part = f" reported by {evidence_source}" if evidence_source else ""
    if rel_type == "ASSOCIATED_WITH":
        return f"Gene {src_label} is associated with {dst_label}{score_part}{source_part}."
    if rel_type == "TARGETS":
        return f"Drug {src_label} targets gene {dst_label}{score_part}{source_part}."
    if rel_type == "INDICATED_FOR":
        return f"Drug {src_label} has clinical indication evidence for {dst_label}{score_part}{source_part}."
    return f"{src_label} {rel_type} {dst_label}{score_part}{source_part}."


class ReportService:
    """Generates, stores, and exports biomedical knowledge graph reports."""

    def __init__(
        self, neo4j_db: Neo4jDatabase, settings: Settings
    ) -> None:
        self.neo4j_db = neo4j_db
        self.graph_service = GraphService(neo4j_db)
        self.ai_service = AIService(neo4j_db, settings)

    async def generate_report(
        self, payload: ReportGenerateRequest, user_id: int, store: AppDataStore
    ) -> ReportDetailResponse:
        """Collect Neo4j nodes/edges + AI summary and save a report."""
        nodes_map: dict[str, GraphNodeResponse] = {}
        edges_map: dict[str, GraphEdgeResponse] = {}

        terms = [
            t.strip()
            for t in (
                payload.selected_gene,
                payload.selected_disease,
                payload.selected_drug,
                payload.search_query,
            )
            if t and t.strip()
        ]

        if self.neo4j_db.settings.is_neo4j_configured:
            try:
                for term in terms:
                    hits = await self.graph_service.search_nodes(query=term, limit=4)
                    for hit in hits:
                        nodes_map[hit.id] = hit
                        sub = await self.graph_service.get_entity_subgraph(
                            entity_type=hit.entity_type, entity_id=hit.id, limit=25
                        )
                        for n in sub.nodes:
                            nodes_map[n.id] = n
                        for e in sub.edges:
                            edges_map[e.id] = e

                if not terms:
                    ov = await self.graph_service.get_overview_graph(limit=30)
                    for n in ov.nodes:
                        nodes_map[n.id] = n
                    for e in ov.edges:
                        edges_map[e.id] = e
            except HTTPException:
                raise
            except Exception:
                pass

        nodes = list(nodes_map.values())
        edges = list(edges_map.values())
        node_labels = {n.id: n.label for n in nodes}

        ai_summary_res = await self.ai_service.summarize_graph(
            AISummarizeRequest(nodes=nodes, edges=edges)
        )

        rel_items = [
            ReportRelationshipItem(
                source=node_labels.get(e.source, e.source),
                source_type=e.source_type,
                relationship_type=e.relationship_type,
                target=node_labels.get(e.target, e.target),
                target_type=e.target_type,
                description=_describe_relationship(
                    node_labels.get(e.source, e.source),
                    e.relationship_type,
                    node_labels.get(e.target, e.target),
                    e.evidence_source,
                    e.confidence_score,
                ),
                evidence_source=e.evidence_source,
                evidence_type=e.evidence_type,
                confidence_score=e.confidence_score,
                publication_ref=e.publication_ref,
                data_origin=e.data_origin,
            )
            for e in edges
        ]

        related_entities = [
            {
                "id": n.id,
                "entity_type": n.entity_type,
                "label": n.label,
                "data_origin": n.data_origin,
            }
            for n in nodes
        ]

        title = payload.title.strip() or (
            f"Biomedical Network Report: {', '.join(terms[:3])}"
            if terms
            else "Biomedical Knowledge Graph Overview Report"
        )

        stored_payload = {
            "related_entities": related_entities,
            "relationships": [item.model_dump() for item in rel_items],
            "references": ai_summary_res.references,
        }

        report_row = store.create_report(
            user_id=user_id,
            title=title[:255],
            search_query=payload.search_query.strip()[:255],
            selected_gene=payload.selected_gene.strip()[:120],
            selected_disease=payload.selected_disease.strip()[:120],
            selected_drug=payload.selected_drug.strip()[:120],
            ai_summary=ai_summary_res.summary,
            payload_json=json.dumps(stored_payload),
        )

        return self._row_to_response(report_row)

    def _row_to_response(self, row: ReportRecord) -> ReportDetailResponse:
        parsed: dict[str, Any] = json.loads(row.payload_json or "{}")
        return ReportDetailResponse(
            id=row.id,
            title=row.title,
            search_query=row.search_query,
            selected_gene=row.selected_gene,
            selected_disease=row.selected_disease,
            selected_drug=row.selected_drug,
            related_entities=parsed.get("related_entities", []),
            relationships=[
                ReportRelationshipItem(**r) for r in parsed.get("relationships", [])
            ],
            ai_summary=row.ai_summary,
            references=parsed.get("references", []),
            created_at=row.created_at,
        )

    def list_reports(self, user_id: int, store: AppDataStore) -> list[ReportDetailResponse]:
        """List saved reports belonging to the authenticated user."""
        rows = store.list_reports(user_id=user_id, limit=50)
        return [self._row_to_response(r) for r in rows]

    def export_report(
        self, report_id: int, export_format: ExportFormat, user_id: int, store: AppDataStore
    ) -> tuple[bytes, str, str]:
        """Serialize a saved report to CSV, PDF, or JSON bytes."""
        row = store.get_report(report_id=report_id, user_id=user_id)
        if row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Report {report_id} was not found for your account.",
            )
        report = self._row_to_response(row)

        if export_format == "json":
            content = json.dumps(report.model_dump(mode="json"), indent=2).encode("utf-8")
            return content, "application/json", f"biograph-report-{report.id}.json"

        if export_format == "csv":
            def _csv_safe_cell(value: Any) -> Any:
                """Neutralize CSV formula prefixes (=, +, -, @, tab, CR) on export."""
                if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
                    return f"'{value}"
                return value

            def _csv_safe_row(values: list[Any]) -> list[Any]:
                return [_csv_safe_cell(v) for v in values]

            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(
                [
                    "report_id",
                    "title",
                    "search_query",
                    "selected_gene",
                    "selected_disease",
                    "selected_drug",
                    "source",
                    "relationship_type",
                    "target",
                    "confidence_score",
                    "evidence_source",
                    "publication_ref",
                    "data_origin",
                    "description",
                ]
            )
            if report.relationships:
                for rel in report.relationships:
                    writer.writerow(
                        _csv_safe_row(
                            [
                                report.id,
                                report.title,
                                report.search_query,
                                report.selected_gene,
                                report.selected_disease,
                                report.selected_drug,
                                rel.source,
                                rel.relationship_type,
                                rel.target,
                                rel.confidence_score if rel.confidence_score is not None else "",
                                rel.evidence_source,
                                rel.publication_ref,
                                rel.data_origin,
                                rel.description,
                            ]
                        )
                    )
            else:
                writer.writerow(
                    _csv_safe_row(
                        [
                            report.id,
                            report.title,
                            report.search_query,
                            report.selected_gene,
                            report.selected_disease,
                            report.selected_drug,
                            "",
                            "",
                            "",
                            "",
                            "",
                            "",
                            "",
                            report.ai_summary,
                        ]
                    )
                )
            return buf.getvalue().encode("utf-8"), "text/csv", f"biograph-report-{report.id}.csv"

        # PDF export using reportlab (XML-escape all dynamic strings before Paragraph parsing)
        def _safe_pdf_text(val: Any) -> str:
            return xml_escape(str(val if val is not None else ""))

        pdf_buf = io.BytesIO()
        doc = SimpleDocTemplate(pdf_buf, pagesize=letter, title=_safe_pdf_text(report.title))
        styles = getSampleStyleSheet()
        elements = [
            Paragraph(_safe_pdf_text(report.title), styles["Title"]),
            Spacer(1, 8),
            Paragraph(
                f"<b>Generated:</b> {_safe_pdf_text(report.created_at.strftime('%Y-%m-%d %H:%M UTC'))} | "
                f"<b>Search Query:</b> {_safe_pdf_text(report.search_query or '—')}",
                styles["Normal"],
            ),
            Paragraph(
                f"<b>Gene:</b> {_safe_pdf_text(report.selected_gene or '—')} | "
                f"<b>Disease:</b> {_safe_pdf_text(report.selected_disease or '—')} | "
                f"<b>Drug:</b> {_safe_pdf_text(report.selected_drug or '—')}",
                styles["Normal"],
            ),
            Spacer(1, 12),
            Paragraph("AI-Generated Summary", styles["Heading2"]),
            Paragraph(_safe_pdf_text(report.ai_summary or "No summary generated."), styles["BodyText"]),
            Spacer(1, 12),
            Paragraph(f"Relationships &amp; Evidence ({len(report.relationships)})", styles["Heading2"]),
        ]

        if report.relationships:
            table_data = [["Source", "Relationship", "Target", "Score", "Reference"]]
            for rel in report.relationships[:25]:
                table_data.append(
                    [
                        rel.source,
                        rel.relationship_type,
                        rel.target,
                        str(rel.confidence_score) if rel.confidence_score is not None else "—",
                        rel.publication_ref or rel.evidence_source or "—",
                    ]
                )
            tbl = Table(table_data, repeatRows=1)
            tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0f2447")),
                        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                        ("FONTSIZE", (0, 0), (-1, -1), 8),
                        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
                    ]
                )
            )
            elements.append(tbl)
        else:
            elements.append(Paragraph("No Neo4j relationships retrieved for this report.", styles["Normal"]))

        if report.references:
            elements.extend(
                [
                    Spacer(1, 12),
                    Paragraph("Data Source References", styles["Heading2"]),
                    Paragraph(_safe_pdf_text(", ".join(report.references)), styles["BodyText"]),
                ]
            )

        elements.extend(
            [
                Spacer(1, 14),
                Paragraph(f"<i>Disclaimer: {_safe_pdf_text(report.disclaimer)}</i>", styles["BodyText"]),
            ]
        )
        doc.build(elements)
        return pdf_buf.getvalue(), "application/pdf", f"biograph-report-{report.id}.pdf"
