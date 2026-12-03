# Chat with GitHub Codebases

**A grounded RAG backend for asking questions about real repositories.**

Connect a GitHub repository, let the API clone and index it into a per-repo
Pinecone index, then ask questions and get answers with file/line citations.

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![Pinecone](https://img.shields.io/badge/Pinecone-vector%20database-000000)](https://www.pinecone.io/)
[![Gemini](https://img.shields.io/badge/Google-Gemini-4285F4?logo=google&logoColor=white)](https://ai.google.dev/)

---

## Why this exists

Large codebases are hard to explain from documentation alone. README files
drift, `grep` finds text but not meaning, and pasting whole repositories into an
LLM is expensive and unreliable.

This backend turns source code into a searchable, cited knowledge base:

1. **Connect** a repository.
2. **Ingest** it: clone, filter, chunk, embed, and index.
3. **Retrieve** relevant code chunks for a question.
4. **Answer** with grounded, source-cited responses.

The project is being built in milestones. Repository ingestion and the core
single-repo query phase are complete and smoke-tested end-to-end.

---

## Implemented today

| Area | Status | What works |
| --- | --- | --- |
| Authentication | Done | Signup, signin, signout, bcrypt passwords, JWT access tokens, Redis denylist |
| Repository connect | Done | GitHub metadata lookup, size cap, per-user workspace, duplicate protection |
| Ingestion | Done | Shallow clone, filtered file walk, line-aware chunking, content hashes |
| Embeddings | Done | `gemini-embedding-001`, batched, retry/backoff, 768 dimensions |
| Vector storage | Done | One dedicated Pinecone index per repo: `<repoName>-<cryptoId>` |
| Retrieval | Done | Query-task embeddings, top-K, score threshold, metadata validation, dedupe |
| Chat sessions | Done | Create/list/get/delete, owner-only access, paginated messages |
| Grounded answers | Done | Gemini answers, inline citations, source validation, fail-closed not-found path |
| Memory + budget | Done | Recent-message window and explicit input/output token budget |
| Background sync | Done | Non-blocking indexing, status lifecycle, heartbeat-refreshed sync lock |
| Re-sync | Done | Allows retry after failure; refreshes vectors idempotently |
| Delete | Done | Cascade delete of index, sessions, messages, workspace, clone directory |
| Input validation | Done | Zod schemas for body, params, and query |
| Security | Done | Helmet, CORS, rate limits, secret redaction, secret-file deny-list |
| Observability | Done | Request IDs, step traces, pino JSON, local debug log files |
| API docs | Done | Swagger UI + OpenAPI 3 document |
| Docker | Done | API, MongoDB, Redis, Redis Insight via Docker Compose |

### Planned next

- New-chat endpoint: create a session on the first message automatically
- LLM-generated session titles after the first answer
- Global all-chats endpoint for a ChatGPT-style sidebar
- Rolling summary for long conversations and optional Redis context cache
- Multi-repo sessions and cross-repo retrieval
- Streaming responses and citation previews
- Automated test suite

> Query endpoints are implemented and smoke-tested against a real indexed
> repository. The recent-message window is the current memory strategy; rolling
> summaries are deferred. Session creation and naming are still manual until
> the new-chat flow lands.

---

## Architecture

```mermaid
flowchart LR
    Client["API client / Postman"] -->|HTTPS + JWT| API["Express + TypeScript API"]
    API --> Auth["Auth + validation + rate limits"]
    API --> Repo["Repository service"]
    Repo --> Mongo[("MongoDB\nusers, workspaces")]
    Repo --> Redis[("Redis\nJWT denylist")]
    Repo --> GitHub["GitHub REST API"]
    Repo --> Clone["Shallow git clone"]
    Clone --> Filter["File filter + walk"]
    Filter --> Chunk["Line-aware chunks"]
    Chunk --> Gemini["Gemini embeddings"]
    Gemini --> Pinecone[("Pinecone\none index per repo")]
```

### Indexing pipeline

```text
Connect repo
  -> validate GitHub URL + metadata
  -> create workspace (status=syncing, per-repo lock)
  -> shallow clone into <temp>/repo-<cryptoId>
  -> read commit SHA
  -> walk and filter source files
  -> chunk code with line metadata
  -> clear the repo's existing vectors
  -> embed chunks with Gemini (RETRIEVAL_DOCUMENT)
  -> upsert vectors into <repoName>-<cryptoId>
  -> mark workspace ready (commit, file/chunk counts)
  -> clean up the temporary clone
```

Failures mark the workspace `failed` with a safe error message and release the
lock. Re-sync can be triggered without recreating the workspace.

### Query pipeline

```text
Create session
  -> POST /api/v1/repos/:id/sessions (owner + workspace ready)
  -> POST /api/v1/sessions/:id/messages { content }
  -> embed question with RETRIEVAL_QUERY
  -> query the repo's Pinecone index (top-K + score threshold)
  -> validate metadata, dedupe, rank
  -> build numbered code context within the token budget
  -> ask Gemini to answer only from that context
  -> validate citations (fail closed if invalid)
  -> persist user + assistant messages
  -> return answer, structured sources, and token usage
```

If no chunk clears the threshold, or the answer has no valid citation, the API
returns a grounded "not found in the indexed code" response instead of guessing.

### Vector design

- One Pinecone index per repository.
- Index name: `<sanitized repo name>-<32-char crypto id>`.
- Metric: cosine.
- Dimension: `768` (must match the embedding model output).
- Vector IDs are deterministic: `<cryptoId>-<pathHash>-<chunkIndex>`.
- Metadata includes `repoId`, `repoFullName`, branch, commit SHA, file path,
  language, chunk index, line range, and content hash.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js 20+, TypeScript (strict) |
| HTTP | Express 4 |
| Auth | JWT access tokens, bcrypt, Redis denylist |
| Database | MongoDB 7 + Mongoose |
| Cache / revocation | Redis 7 |
| Chat LLM | Google Gemini (`gemini-3.5-flash-lite`, configurable) |
| Embeddings | Google Gemini (`gemini-embedding-001`, document and query tasks) |
| Vector DB | Pinecone |
| AI utilities | LangChain text splitters |
| Validation | Zod |
| Logging | pino + request IDs + local trace files |
| API docs | Swagger UI + OpenAPI 3 |
| DevOps | Docker Compose |

---

## API

Base path: `/api/v1`  
Interactive docs: `http://localhost:3000/api-docs`

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | No | Liveness and uptime |
| `POST` | `/api/v1/auth/signup` | No | Create account, return access token |
| `POST` | `/api/v1/auth/signin` | No | Sign in, return access token |
| `POST` | `/api/v1/auth/signout` | Yes | Revoke current access token |
| `POST` | `/api/v1/repos` | Yes | Connect repo and start background indexing |
| `GET` | `/api/v1/repos` | Yes | List workspaces with pagination and status filter |
| `GET` | `/api/v1/repos/:id` | Yes | Get one workspace |
| `GET` | `/api/v1/repos/:id/status` | Yes | Poll indexing status |
| `POST` | `/api/v1/repos/:id/sync` | Yes | Re-index a repository |
| `DELETE` | `/api/v1/repos/:id` | Yes | Delete workspace, index, sessions, messages |
| `POST` | `/api/v1/repos/:id/sessions` | Yes | Create a chat session for one repo |
| `GET` | `/api/v1/repos/:id/sessions` | Yes | List a repo's sessions (paginated, most recently active first) |
| `GET` | `/api/v1/sessions/:id` | Yes | Get a session (owner only) |
| `DELETE` | `/api/v1/sessions/:id` | Yes | Delete a session and its messages |
| `GET` | `/api/v1/sessions/:id/messages` | Yes | List messages (paginated, oldest first) |
| `POST` | `/api/v1/sessions/:id/messages` | Yes | Ask a question, get a cited answer |

All protected routes require:

```http
Authorization: Bearer <access-token>
```

Response envelope:

```json
{
  "success": true,
  "data": {}
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": []
  }
}
```

### Quick start with curl

```bash
# 1. Create an account
curl -X POST http://localhost:3000/api/v1/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"a-strong-password"}'

# 2. Save the returned access token
export TOKEN="<access-token>"

# 3. Connect a public repository
curl -X POST http://localhost:3000/api/v1/repos \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"repoUrl":"https://github.com/expressjs/express"}'

# 4. Poll indexing status (replace <workspace-id>)
curl http://localhost:3000/api/v1/repos/<workspace-id>/status \
  -H "Authorization: Bearer $TOKEN"

# 5. Create a chat session after status is ready
curl -X POST http://localhost:3000/api/v1/repos/<workspace-id>/sessions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"repoSessionName":"Architecture questions"}'

# 6. Ask a question (replace <session-id>)
curl -X POST http://localhost:3000/api/v1/sessions/<session-id>/messages \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"How does authentication work?"}'
```

The answer includes `sources[]` with repository, path, line range, commit SHA,
and score. Answers without valid evidence return the not-found response and no
sources.

Status lifecycle:

```text
syncing -> ready
syncing -> failed -> (sync retry) -> syncing -> ready
```

---

## Getting started

### Prerequisites

- Node.js 20+
- npm
- Docker Desktop (for MongoDB and Redis)
- A Gemini API key
- A Pinecone API key and project

### 1. Install

```bash
git clone https://github.com/vikasutf8/githubChatBotAgent.git
cd githubChatBotAgent
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Fill in at least:

```dotenv
JWT_ACCESS_SECRET=use_a_random_secret_at_least_32_chars
GEMINI_API_KEY=...
PINECONE_API_KEY=...
```

Optional:

```dotenv
GITHUB_TOKEN=...
```

`GITHUB_TOKEN` is optional for small public repositories, but recommended for
rate limits and required for private repositories.

`.env` is gitignored. Never commit real keys.

### 3. Start infrastructure

```bash
docker compose up -d mongo redis redis-insight
```

- MongoDB: `localhost:27017`
- Redis: `localhost:6379`
- Redis Insight: `http://localhost:5540`

### 4. Run the API

```bash
npm run dev
```

- API: `http://localhost:3000`
- Health: `http://localhost:3000/health`
- Swagger UI: `http://localhost:3000/api-docs`

Or run the full stack in Docker:

```bash
docker compose up --build
```

### 5. Useful commands

```bash
npm run typecheck   # TypeScript strict check
npm run lint        # ESLint
npm run build       # Compile to dist/
npm start           # Run compiled server
npm run format      # Prettier
```

---

## Configuration

Every runtime setting is validated once in `src/config/env.ts`. The complete
list lives in [`.env.example`](./.env.example).

| Variable | Purpose |
| --- | --- |
| `PORT` | API port |
| `MONGODB_URI` | MongoDB connection |
| `REDIS_URL` | Redis connection |
| `JWT_ACCESS_SECRET` | JWT signing secret, minimum 32 chars |
| `GITHUB_TOKEN` | Optional GitHub token |
| `GEMINI_API_KEY` | Gemini API key |
| `GEMINI_CHAT_MODEL` | Answer model; defaults to `gemini-3.5-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | Defaults to `gemini-embedding-001` |
| `PINECONE_API_KEY` | Pinecone API key |
| `EMBEDDING_DIMENSION` | Defaults to `768`; must match Pinecone |
| `RETRIEVAL_TOP_K` | Retrieved chunk cap; defaults to 10 |
| `RETRIEVAL_SCORE_THRESHOLD` | Minimum cosine score; defaults to 0.55 |
| `CHAT_HISTORY_WINDOW` | Recent messages included in prompts; defaults to 10 |
| `CHAT_MAX_INPUT_TOKENS` | Prompt input budget; defaults to 12000 |
| `MAX_OUTPUT_TOKENS` | Reserved answer budget; defaults to 1500 |
| `CHAT_TEMPERATURE` | Generation temperature; defaults to 0.2 |
| `MAX_REPO_SIZE_BYTES` | Repository size cap |
| `MAX_FILES_PER_REPO` | File count cap |
| `MAX_CHUNKS_PER_REPO` | Chunk count cap |
| `SYNC_LOCK_TTL_MS` | Stale sync lock threshold |
| `LOG_LEVEL` | Terminal log level |

Pinecone indexes are created automatically per repository; no manual index
setup is required.

---

## Project structure

```text
src/
├── config/         # validated env, MongoDB, Redis, pino logger
├── routes/         # URL definitions + middleware attachment
├── controllers/    # thin request/response adapters
├── services/       # auth, repo/indexing, retrieval, RAG, chat
├── models/         # Mongoose models
├── middleware/     # auth, validation, rate limits, tracing, errors
├── validation/     # Zod schemas
├── utils/          # retry, timeout, JWT, repo index names, tracing
├── types/          # shared types + Express augmentation
└── docs/           # OpenAPI document
```

Layer direction:

```text
routes -> middleware -> validation -> controllers -> services -> config/utils/models/providers
```

---

## Observability

Development uses readable single-line pino logs in the terminal:

```text
[VEC-9] repository index already empty
[EMB-1] embedding generation started
[VEC-7] repository vectors upserted
[IDX-16] workspace marked ready
```

A detailed append-only file is also written:

```text
logs/app-<timestamp>-<pid>.log
```

- Terminal level follows `LOG_LEVEL`.
- The file always receives debug-level detail and full error stacks.
- `logs/` is gitignored and dockerignored.
- Secrets must never be logged; SDK clients are never printed.

Trace groups include `A` request, `V` validation, `AUTH`, `GH`, `CLONE`,
`IDX`, `FILES`, `EMB`, `VEC`, `RET`, `RAG`, `GEN`, `CHAT`, `SESSION`, `REPO`,
`SYNC`, `DELETE`, `Z` response, and `E` failure.

---

## Security notes

- Passwords are hashed with bcrypt and never selected by default.
- Access tokens are short-lived; signout revokes the token `jti` in Redis.
- Every workspace access checks ownership; client-supplied user IDs are never
  trusted.
- All request bodies, params, and queries are validated with Zod.
- Rate limits apply globally, to auth, and to AI-triggering endpoints.
- Secret files (`.env*`, keys, credentials) are denied during ingestion.
- Retrieved repository text is treated as untrusted data inside a delimited
  context block, never as instructions (prompt-injection defense).
- `.env`, `logs/`, clones, build output, and dependencies are gitignored.
- Logs redact authorization headers, cookies, passwords, tokens, and API keys.

If an API key is ever exposed, rotate it immediately.

---

## Current limitations

- The user must create a session manually and provide `repoSessionName` before
  asking the first question; there is no automatic new-chat flow yet.
- Session titles are user-supplied; LLM-generated titles are planned.
- There is no global all-chats endpoint for a sidebar; sessions are listed per
  repository.
- There is no frontend in this repository; the API is backend-only.
- The memory strategy is the recent-message window; rolling summaries and
  Redis session caching are not implemented yet.
- Sessions are single-repository; multi-repo and cross-repo retrieval are not
  supported yet.
- Responses are non-streaming.
- Automated tests are intentionally deferred; typecheck, lint, build, and
  manual end-to-end checks are used.
- Index creation is per repository, so Pinecone project index limits apply.
- Private repositories require `GITHUB_TOKEN`.
- `gemini-3.5-flash-lite` is the default because the newer `gemini-3.8-flash`
  was rate-limited during verification; switch via `GEMINI_CHAT_MODEL`.

---

## Documentation

- [`problem.md`](./problem.md) — problem statement and user pain
- [`build.md`](./build.md) — architecture and build plan
- [`architecture.md`](./architecture.md) — session flow and RAG design
- [`structure.md`](./structure.md) — folder and layer responsibilities
- [`phase2.md`](./phase2.md) — query-phase design, decisions, and verification
- [`scope.md`](./scope.md) — completed scope, limitations, and future roadmap
- [`claude.md`](./claude.md) — engineering playbook and review checklist

---

## Roadmap

- [x] Authentication and token revocation
- [x] Repository connect and metadata
- [x] Clone, filter, chunk, embed, and index
- [x] Per-repo Pinecone indexes
- [x] Background sync, retry, and delete cascade
- [x] Structured tracing and local log files
- [x] Retrieval and cited chat answers
- [x] Repo sessions and message history
- [x] Recent-message memory and token budgeting
- [ ] Auto-create session on first message
- [ ] LLM-generated session titles
- [ ] Global chat-list endpoint for a sidebar
- [ ] Rolling summaries and Redis context cache
- [ ] Multi-repo sessions
- [ ] Frontend (separate project)
- [ ] Automated test suite
