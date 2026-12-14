# Chart Q&A — Clinical Record Pilot

Standalone browser app and lightweight local server proxy that lets clinicians ask free-text questions across a single fictional patient's chart, inspect conflicting or missing evidence, and open exact supporting passages or structured medication/lab entries side by side.

## Quick Start

```bash
npm install
cp .env.example .env   # optional: defaults to offline "local" mode with zero API keys
npm run dev
```

- **Browser UI:** `http://localhost:5173`
- **Local proxy API:** `http://localhost:3001`

### Using a Live LLM Provider

Set `LLM_PROVIDER` and the matching API key in `.env`:
- `LLM_PROVIDER=openrouter` + `OPENROUTER_API_KEY=...` (default model: `meta/muse-ember-1.1:free`)
- `LLM_PROVIDER=gemini` + `GEMINI_API_KEY=...`
- `LLM_PROVIDER=openai` + `OPENAI_API_KEY=...`
- `LLM_PROVIDER=anthropic` + `ANTHROPIC_API_KEY=...`

When no API key is configured, the proxy runs in deterministic `local` mode so the full UI, citation highlighting, conflict/gap handling, and eval harness work offline.

## Tests & Evaluation

```bash
npm test       # Unit & integration tests (isolation, citations, verifier, SSE API)
npm run eval   # 30-question held-back evaluation suite + p50/p95 latency report
npm run build  # TypeScript check + production Vite build
```

## Architecture

- `src/shared/` — Zod schemas (`PatientChart`, `VerifiedAnswer`, `SseEvent`) and patient-scoped citation reference resolver (`pt-001:note:note-2026-04-04:p2`).
- `src/server/` — Hono SSE proxy, chart store with "last visit" & coverage calculation, SQLite FTS5 + structured hybrid retriever, deterministic provenance verifier, multi-provider/local synthesizer, and JSONL telemetry logger (`logs/`).
- `src/client/` — React + Vite split-pane UI with `AbortController` + request-ID gating on patient switch, preliminary match preview, numbered citation badges, and exact passage/row highlighting.
- `data/charts/` — Three fictional charts (`pt-001`, `pt-002`, `pt-003`) containing conflicts, addenda, copy-forward notes, lookalike drugs/dates across patients, declined plans, missing stop reasons, and longitudinal lab trends.
- `data/eval/questions.json` — 30 held-back evaluation questions.
