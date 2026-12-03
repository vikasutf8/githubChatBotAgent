# scope.md — Project Scope and Roadmap

**Project:** Chat with GitHub Codebases<br>
**Document status:** Living scope, current as of 2026-12-03<br>
**Backend root:** repository root (`src/`)

This document separates what is already built from what is planned. When code
and this document disagree, fix the code or this document in the same change.

---

## 1. Product goal

Let a user connect GitHub repositories, index their source code, and ask
grounded questions with file/line citations.

The long-term product experience is ChatGPT-like:

1. Connect one or more repositories.
2. Open a new chat.
3. Ask a question immediately.
4. Receive a cited answer.
5. See all previous chats in a sidebar.

The current implementation is the **single-repository backend** for that
experience. It does not yet provide automatic chat creation, LLM-generated
titles, a global chat list, multi-repo retrieval, or a frontend.

---

## 2. Scope completed

### 2.1 Authentication and users

| Capability | Status | Notes |
| --- | --- | --- |
| Signup | Done | Email + password, bcrypt hashing |
| Signin | Done | JWT access token |
| Signout | Done | Redis JWT denylist |
| Auth middleware | Done | Protected routes by default |
| Ownership checks | Done | Repo/session/message ownership in services |

### 2.2 Repository connection and indexing

| Capability | Status | Notes |
| --- | --- | --- |
| Connect GitHub repo | Done | URL parsing, metadata lookup, duplicate protection |
| Per-user workspace | Done | `repo_workspaces` document |
| Shallow clone | Done | Temporary clone with timeout |
| File filtering | Done | Allow-list, deny-list, size/count caps |
| Secret-file denial | Done | `.env*`, keys, credentials never ingested |
| Line-aware chunking | Done | Stable line ranges for citations |
| Document embeddings | Done | `gemini-embedding-001`, `RETRIEVAL_DOCUMENT`, 768 dimensions |
| Per-repo Pinecone index | Done | `<repoName>-<cryptoId>`, cosine |
| Vector upsert/delete | Done | Deterministic IDs, re-sync replaces stale vectors |
| Background sync | Done | `syncing -> ready` / `failed` lifecycle |
| Per-repo sync lock | Done | Prevents concurrent syncs |
| Re-sync | Done | Retry after failure; refreshes vectors |
| Delete cascade | Done | Workspace, index, sessions, messages, clone cleanup |
| Status polling | Done | `GET /repos/:id/status` |

### 2.3 Retrieval and chat

| Capability | Status | Notes |
| --- | --- | --- |
| Query embeddings | Done | `RETRIEVAL_QUERY`, separate from document task |
| Pinecone query | Done | Top-K, metadata, score threshold |
| Retrieval filtering | Done | Threshold, metadata validation, dedupe, ranking |
| Session CRUD | Done | Create/list/get/delete, owner-only |
| Manual session naming | Done | `repoSessionName` required, 1–120 chars |
| Message history | Done | Paginated, chronological |
| RAG prompt | Done | Numbered context, untrusted-data block, version `query-v1` |
| Token budget | Done | Input/output reserve, history trim, context trim |
| Gemini answer generation | Done | Low temperature, timeout, bounded retries |
| Citation validation | Done | Every `[n]` must map to a prompt source |
| Fail-closed not-found | Done | No evidence or invalid citations returns safe response |
| Message persistence | Done | User + assistant messages, sources, token usage |
| Recent-message memory | Done | `CHAT_HISTORY_WINDOW` (default 10) |
| AI rate limiting | Done | Session create and ask endpoints |

Current chat flow is deliberately manual:

```text
POST /repos/:repoId/sessions { repoSessionName }
  -> POST /sessions/:sessionId/messages { content }
```

A session is bound to exactly one repository workspace.

### 2.4 API, security, and operations

| Capability | Status | Notes |
| --- | --- | --- |
| REST API | Done | `/api/v1`, consistent success/error envelope |
| Zod validation | Done | Body, params, query; unknown keys rejected |
| Pagination | Done | Lists return pagination metadata; max limit enforced |
| OpenAPI/Swagger | Done | Health, auth, repos, sessions, messages |
| Structured logging | Done | pino, request IDs, trace steps |
| Provider timeouts | Done | GitHub, Gemini, Pinecone, Mongo, Redis |
| Retry/backoff | Done | Idempotent provider operations only |
| Docker Compose | Done | API, MongoDB, Redis, Redis Insight |
| Prompt-injection defense | Done | Repository text treated as untrusted data |
| Secret redaction | Done | Tokens/passwords/cookies redacted from logs |

### 2.5 Documentation

| Document | Status | Purpose |
| --- | --- | --- |
| `README.md` | Done | Setup, APIs, architecture, limitations |
| `build.md` | Done | Architecture and delivery plan |
| `architecture.md` | Done | Session flow and Phase 2 runtime flows |
| `structure.md` | Done | Folder/layer responsibilities |
| `phase2.md` | Done | Query-phase design, decisions, acceptance criteria |
| `scope.md` | Done | This scope and roadmap |

### 2.6 Verification status

| Check | Status |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm run build` | Pass |
| Repo connect + index | Verified against `vikasutf8/vikasutf8` |
| Per-repo Pinecone index | Verified |
| Session create/list | Verified |
| Ask + cited answer | Verified |
| Follow-up with recent history | Verified |
| Message list | Verified |
| Score-threshold calibration | Verified: unrelated ~0.49, relevant ~0.60–0.71; default set to `0.55` |
| Cross-user `404` check | Pending final manual check |
| Non-ready workspace `409` check | Pending final manual check |
| Invalid-citation fallback | Pending final manual check |
| No-evidence path after final threshold | Pending final manual check |
| Automated tests | Deliberately deferred by project decision |

---

## 3. Current limitations

- A chat session is single-repository.
- The user must create a session manually and provide its name.
- Session titles are not generated by an LLM.
- There is no global all-chats endpoint for a sidebar.
- There is no frontend in this repository.
- RAG retrieves top-K chunks from one repo index; it never sends all connected
  repositories to the LLM.
- Memory is the recent-message window only; rolling summaries are not
  implemented.
- Responses are non-streaming.
- Redis is used for auth revocation; rate limiting is in-memory. Neither is
  used for chat context caching.
- Automated tests are deferred; verification is manual plus static checks.
- Private repositories require a server-level `GITHUB_TOKEN`; per-user GitHub
  tokens are not stored.
- Pinecone index creation is per repository, so project index limits apply.

---

## 4. Future scope

### 4.1 Phase 3 — ChatGPT-like single-repo flow (next)

Goal: the user clicks "New chat", asks directly, and the backend handles the
session automatically.

Planned backend changes:

1. **New-chat endpoint**
   - `POST /api/v1/sessions`
   - Body: `{ repoIds: ["<workspace-id>"], content: "..." }`
   - `repoIds` is an array with max 1 now, so the contract can grow later.
   - Creates the session, answers the first question, and returns
     `session + answer + sources + tokenUsage` in one call.
   - Existing manual `POST /repos/:id/sessions` remains for compatibility.

2. **LLM-generated title**
   - Generate a 3–6 word title after the first answer.
   - Use the configured Gemini chat model with a small output-token limit and
     short timeout.
   - Treat question/answer as untrusted data.
   - Fall back to a truncated first question if generation fails.
   - Reuse `repoSessionName` as the title field; no migration required.

3. **Global chat list**
   - `GET /api/v1/sessions?page=1&limit=20`
   - Returns all sessions for the authenticated user, newest activity first.
   - Includes session id, title, workspace id, repo full name, timestamps.
   - Add index `{ userId: 1, updatedAt: -1 }`.
   - Existing per-repo session list remains.

4. **Shared answer pipeline**
   - Refactor `askRepoQuestion` so both manual sessions and new chats use the
     same ownership, retrieval, RAG, citation, and persistence logic.

5. **Failure behavior**
   - If first-answer generation fails, delete the just-created session.
   - If title generation fails, keep the fallback title and still return the
     answer.
   - Use the AI rate limiter for new-chat creation.

Acceptance:

- User can ask a question without creating a named session first.
- A session and messages are created exactly once.
- Title is LLM-generated or safely falls back.
- Chat appears in the global list immediately after creation.
- Follow-up messages use the existing message endpoint.
- Cross-user access remains `404`.

### 4.2 Phase 4 — Multi-repo sessions

Goal: one chat can query several selected repositories.

Planned changes:

- Session stores a bounded set of repo workspaces (recommended: max 5) instead
  of one `repoWorkspaceId`; migrate existing sessions.
- New-chat validation accepts `repoIds` with 1..N entries.
- Verify every repo belongs to the user and is `ready`.
- Query each selected index, merge candidates, dedupe by
  repo/path/line-range, apply the global top-K and token budget.
- Bound retrieval concurrency and per-repo top-K to control cost.
- Include all selected repo names in session/list responses.
- Decide how to handle a repo that becomes non-ready or is deleted; recommend
  failing closed rather than silently omitting context.
- Update workspace-delete cascade for sessions that reference multiple repos.

Acceptance:

- A question can retrieve and cite chunks from more than one repo.
- Citations identify the repo, file, line range, commit SHA, and score.
- If any required repo is unavailable, the request fails safely with a clear
  error.
- Single-repo sessions continue to work.

### 4.3 Phase 5 — Conversation quality and operations

- Rolling summary for long conversations.
- Optional Redis cache for hot session context.
- Streaming answer responses.
- Session rename and manual title override.
- Global semantic search across user's repos.
- Better retrieval evaluation and per-repo threshold tuning.
- Automated test suite (currently deferred).
- Optional per-user GitHub token storage for private repositories.
- Incremental/webhook-driven indexing.

### 4.4 Frontend (separate scope)

This repository is backend-only. A ChatGPT-like frontend would need:

- Auth screens and token handling.
- Repo connect/manage screen with indexing status.
- New-chat repo selector.
- Chat transcript with citations.
- Left sidebar backed by `GET /sessions`.
- Optional streaming UI.

The frontend should be a separate project unless the repository scope changes.

---

## 5. Explicitly out of scope for now

- Sending whole repositories to the LLM.
- Training or fine-tuning models on repository code.
- Executing repository code.
- Cross-repo retrieval before Phase 4.
- Multi-user/team workspaces.
- PR review, code generation, or documentation generation.
- GitLab/Bitbucket support.
- Mobile applications.
- Automated test suite in the current milestone.

---

## 6. Open decisions

| Decision | Current position |
| --- | --- |
| New-chat route | Prefer `POST /api/v1/sessions`; `/chats` is the alternative |
| New-chat repo input | `repoIds` array with max 1 now; max N later |
| Session title | LLM after first answer with deterministic fallback |
| Title generation timing | Synchronous after first answer; short timeout |
| Multi-repo storage | Bounded array or join collection; decide in Phase 4 |
| Non-ready repo in multi-repo chat | Prefer fail closed; revisit in Phase 4 |
| Frontend | Separate project |
| Idempotency for new chat | Optional header later; retries may duplicate today |

---

## 7. Definition of done for the next change

- New-chat endpoint and global session list are implemented and documented.
- Existing manual session endpoints remain backward compatible.
- LLM title generation has a safe fallback and does not fail the chat.
- Typecheck, lint, and build pass.
- OpenAPI, README, `build.md`, `architecture.md`, `structure.md`, and
  `phase2.md` are updated in the same change.
- Manual smoke test covers:
  - new chat without manual session creation,
  - cited answer,
  - LLM title,
  - global chat list,
  - follow-up message,
  - not-found answer,
  - cross-user access.
- The 13-point review checklist is reported.
