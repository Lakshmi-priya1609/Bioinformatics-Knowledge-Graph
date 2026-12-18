# AI Knowledge Graph for Gene–Disease–Drug Networks (BioGraph AI)

An academic research and educational biomedical knowledge graph platform connecting **Genes**, **Diseases**, and **Drugs** using React, FastAPI, Neo4j, PostgreSQL, Cytoscape.js, live biomedical APIs (**MyGene.info**, **Open Targets Platform**, **ChEMBL**, **UniProt**), and evidence-grounded AI explanations.

> **Disclaimer:** Designed strictly for academic research and educational exploration, not for clinical diagnosis or treatment recommendations. Association scores reflect aggregated evidence strength and do not prove causation.

## Completed Implementation Roadmap
- [x] **Phase 1:** Project architecture, folder structure, React + Vite + Tailwind CSS frontend setup
- [x] **Phase 2:** Python + FastAPI backend setup
- [x] **Phase 3:** Neo4j setup and graph schema (`Gene`, `Disease`, `Drug` + `ASSOCIATED_WITH`, `TARGETS`, `INDICATED_FOR`)
- [x] **Phase 4:** Live biomedical API integrations (`MyGene.info`, `Open Targets Platform`, `ChEMBL`, `UniProt`)
- [x] **Phase 5:** Authentication (PostgreSQL + JWT), live Dashboard stats, and full React search pages
- [x] **Phase 6:** Interactive Cytoscape.js knowledge graph visualization with filters, inspector, and PNG/JSON export
- [x] **Phase 7:** AI-powered natural-language Q&A (`scikit-learn` TF-IDF + optional LLM) and graph summaries
- [x] **Phase 8:** Reports module (CSV, PDF, JSON exports), rate limiting, full test suite, and deployment config

## Project Folder Structure

```text
AI-Gene-Disease-Drug-Knowledge-Graph/
├── backend/
│   ├── app/
│   │   ├── database/        # Neo4j async driver & PostgreSQL SQLAlchemy manager
│   │   ├── models/          # Pydantic & SQLAlchemy ORM models
│   │   ├── routes/          # FastAPI routers (auth, dashboard, genes, diseases, drugs, graph, ai, reports)
│   │   ├── services/        # External biomedical APIs, Neo4j graph, history, AI Q&A, reports
│   │   ├── utils/           # Logging, JWT/bcrypt security, normalization, rate limiting, CSV seeder
│   │   ├── config.py        # Environment settings
│   │   └── main.py          # FastAPI entrypoint
│   ├── tests/               # Pytest suites covering Phases 3–8
│   ├── Dockerfile
│   ├── .env.example
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/      # Layout, ProtectedRoute, CytoscapeGraph, EntitySearchShell, StatusViews
│   │   ├── pages/           # Login, Register, Profile, Dashboard, Gene/Disease/Drug Search, Graph, AI, Reports
│   │   ├── services/        # Axios client & AuthContext
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── .env.example
│   └── package.json
├── datasets/                # Starter sample CSVs (tagged data_origin='sample_csv')
│   ├── genes.csv
│   ├── diseases.csv
│   ├── drugs.csv
│   └── relationships.csv
├── docker-compose.yml
└── README.md
```

## Local Setup in Visual Studio Code

### Prerequisites
- **Node.js** (v18+ LTS) & **npm**
- **Python** (3.11+)
- **Neo4j** (Neo4j AuraDB Free or Neo4j Desktop)
- **PostgreSQL** (local PostgreSQL 15+ or Neon/Supabase free Postgres)

### 1. Configure Backend (`backend/.env`)
Copy `backend/.env.example` to `backend/.env` and set:
- `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD`
- `DATABASE_URL` (e.g., `postgresql+psycopg://postgres:YOUR_PASSWORD@127.0.0.1:5432/biograph_ai`)
- `JWT_SECRET_KEY` (generate via `python -c "import secrets; print(secrets.token_urlsafe(32))"`)
- Optional `LLM_PROVIDER` (`openai_compatible` or `gemini`), `LLM_API_KEY`, `LLM_MODEL`

Install dependencies and run tests:
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -v
```

Optional — seed the starter CSV dataset into Neo4j (`data_origin='sample_csv'`):
```powershell
.\.venv\Scripts\python.exe -m app.utils.seed_sample_graph
```

Start the FastAPI backend:
```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
Interactive API documentation is available at `http://127.0.0.1:8000/docs`.

### 2. Configure & Run Frontend (`frontend/`)
In a second VS Code terminal:
```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```
Open `http://localhost:5173`.

## API Endpoints Overview

- **System:** `GET /`, `GET /api/health`, `GET /api/info`
- **Authentication:** `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/profile`
- **Dashboard:** `GET /api/dashboard/stats`
- **Genes:** `GET /api/genes/search`, `GET /api/genes/{gene_id}`
- **Diseases:** `GET /api/diseases/search`, `GET /api/diseases/{disease_id}`
- **Drugs:** `GET /api/drugs/search`, `GET /api/drugs/{drug_id}`
- **Knowledge Graph:** `GET /api/graph/overview`, `GET /api/graph/stats`, `POST /api/graph/seed-sample`, `GET /api/graph/search`, `GET /api/graph/relationships`, `GET /api/graph/{entity_type}/{entity_id}`
- **AI Analysis:** `POST /api/ai/ask`, `POST /api/ai/summarize`
- **Reports:** `GET /api/reports`, `POST /api/reports/generate`, `GET /api/reports/export?report_id=...&format=csv|pdf|json`

## Deployment

### Option A: Docker Compose (Full Stack)
Set required environment variables (`POSTGRES_PASSWORD`, `NEO4J_PASSWORD`, `JWT_SECRET_KEY`) in a root `.env` or shell, then run:
```bash
docker compose up --build -d
```
- Frontend (Nginx): `http://localhost`
- Backend API: `http://localhost:8000/docs`

### Option B: Cloud Hosting (Vercel + Render / Railway + AuraDB + Neon)
1. **Neo4j AuraDB Free** for Neo4j (`neo4j+s://...`).
2. **Neon / Supabase** for PostgreSQL (`postgresql+psycopg://...`).
3. **Render / Railway** for `backend/` (`uvicorn app.main:app --host 0.0.0.0 --port $PORT`), setting all env vars from `backend/.env.example` and setting `CORS_ORIGINS` to your deployed frontend URL.
4. **Vercel / Netlify** for `frontend/` (`npm run build`, output `dist`), setting `VITE_API_BASE_URL` to your deployed backend `/api` URL.
