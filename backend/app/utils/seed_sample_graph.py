"""CLI utility to test Neo4j connectivity, create constraints, and load sample CSVs."""

import asyncio
from pathlib import Path

from app.config import get_settings
from app.database.neo4j_db import Neo4jDatabase
from app.services.graph_service import GraphService

DATASETS_DIR = Path(__file__).resolve().parent.parent.parent.parent / "datasets"


async def main() -> None:
    settings = get_settings()
    db = Neo4jDatabase(settings)

    print(f"Connecting to Neo4j at {settings.neo4j_uri} (database='{settings.neo4j_database}')...")
    connected = await db.connect()
    if not connected:
        print(
            "ERROR: Could not connect to Neo4j.\n"
            "Make sure Neo4j is running and NEO4J_URI / NEO4J_USER / NEO4J_PASSWORD "
            "are configured in backend/.env."
        )
        return

    try:
        service = GraphService(db)
        result = await service.seed_from_csv_directory(DATASETS_DIR)
        stats = await service.get_graph_stats()
        print("Sample CSV dataset merged successfully:")
        print(f"  - Genes merged:         {result.genes_merged}")
        print(f"  - Diseases merged:      {result.diseases_merged}")
        print(f"  - Drugs merged:         {result.drugs_merged}")
        print(f"  - Relationships merged: {result.relationships_merged}")
        print("Live Neo4j counts:")
        print(f"  - Total Genes:         {stats.genes}")
        print(f"  - Total Diseases:      {stats.diseases}")
        print(f"  - Total Drugs:         {stats.drugs}")
        print(f"  - Total Relationships: {stats.relationships}")
        print(f"  - Sample Nodes:        {stats.sample_nodes}")
        print(f"  - Live API Nodes:      {stats.live_nodes}")
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(main())
