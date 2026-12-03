# problem.md — Problem Statement

**Project:** Chat with GitHub Codebases
**Category:** AI-powered RAG (Retrieval-Augmented Generation) application
**Status:** Problem definition (pre-implementation)

---

## 1. Executive summary

Developers working on large, existing codebases cannot quickly answer basic
questions about their own code: **what** a feature does, **why** it exists,
**how** it works, and **where** it lives. Documentation is incomplete,
outdated, and rarely explains code at the implementation level.

This project builds a chat interface over one or many GitHub repositories
(a monorepo or a set of microservice repos) that answers those questions using
the **actual source code** as context, with answers grounded in retrieved
code chunks and **cited sources** (repo, file path, line range).

---

## 2. Background

Real teams inherit large codebases. Docs (README, wiki, Confluence, Notion)
are written once and drift away from the code. New developers, and even
existing team members, spend days or weeks rediscovering:

- what a service or module is responsible for,
- why certain logic, retries, flags, or workarounds exist,
- how a request or feature flows end-to-end across services,
- where a specific feature, rule, or constant is implemented.

Keyword search (`grep`, IDE "find in files") only finds text. It does not
understand meaning. A general-purpose LLM chat has no access to the private
code, and pasting files manually hits context limits and leaks code to tools
without control.

---

## 3. The problem in detail

### 3.1 Documentation debt

- Docs are incomplete, outdated, and not updated when code changes.
- They describe **what** a feature does at a high level, not **how** it is
  implemented.
- They are not linked to the code they describe (no internal linking between
  feature descriptions and file/function locations).

### 3.2 No code-level explanation

- No tool answers "which function implements this rule?" or "explain this
  module line by line" with trustworthy, cited output.
- Cross-cutting logic (middleware, interceptors, decorators, shared libraries)
  is especially hard to trace.

### 3.3 Documentation is disconnected from code

- There is no map from feature -> files -> functions -> callers.
- Renames, moved files, and refactors silently invalidate docs.
- Onboarding knowledge lives in senior engineers' heads (tribal knowledge),
  and the same questions get asked repeatedly.

### 3.4 Microservice and monorepo sprawl

- A single feature may span multiple repos (API gateway, auth service,
  billing service, shared libraries).
- In a monorepo, source is co-located but the dependency graph is huge.
- Questions like "how does login work across `web`, `gateway`, and
  `auth-service`?" require reading many files in many places.

### 3.5 Existing approach gaps

| Approach                         | Why it fails                                             |
| -------------------------------- | -------------------------------------------------------- |
| `grep` / IDE search              | Finds text, not meaning; no explanation                   |
| README / wiki / Confluence       | Stale, high-level, not code-linked                        |
| Ask a senior developer           | Expensive, interrupts people, not scalable                |
| General LLM chat (ChatGPT etc.)  | No private repo access; hallucinates; no citations        |
| Manually pasting files into LLM  | Slow, context-window limits, no indexing, privacy risk    |
| Full-repo dump into an LLM      | Too large; costly; exceeds context; answers lack precision|

### 3.6 Trust and security

- Any AI answer must be **verifiable**: it must cite the exact file and lines
  it used, so the developer can confirm it.
- Answers must not invent code that does not exist.
- Sensitive files (`.env`, keys, credentials) must never be ingested or sent
  to an LLM.
- Access must be scoped: a user can only query repositories they connected or
  are allowed to see.

---

## 4. Who faces this problem

| Persona                          | Pain                                                          |
| -------------------------------- | ------------------------------------------------------------- |
| New developer onboarding         | Weeks of reading to understand architecture and features      |
| Backend / full-stack engineer    | "Where is this implemented?" across many services and repos    |
| Tech lead / reviewer             | Explaining legacy logic, tracing cross-service flows           |
| Support / QA engineer            | Mapping reported behavior to the exact code path               |
| Platform / DevOps engineer       | Understanding service boundaries and integrations              |
| Engineering manager              | Slow ramp-up and repeated knowledge-transfer cost              |

---

## 5. Proposed solution

A **chat-with-your-codebase** system:

1. **Connect** a GitHub repository (public or private via token).
2. **Ingest** the repo: clone, filter files, extract code, chunk it,
   generate embeddings, and store vectors with rich metadata.
3. **Ask** natural-language questions scoped to one repo or many repos.
4. **Retrieve** the most relevant code chunks via semantic similarity
   search (optionally filtered by repo, language, or path).
5. **Answer** with Google Gemini using a controlled prompt, returning:
   - a direct explanation,
   - file/line **citations** for every claim,
   - an explicit "not found in the indexed code" response when evidence
     is insufficient (instead of hallucinating).
6. **Remember** conversation history (window + summary) so follow-up
   questions work.
7. **Stay safe and operable**: JWT auth, input validation, rate limiting,
   timeouts, structured logging, centralized error handling, pagination.

### 5.1 Core question types the system must answer

| Type  | Example question                                                                                   |
| ----- | -------------------------------------------------------------------------------------------------- |
| What  | "What does the billing service do?"                                                                |
| Why   | "Why does the payment webhook retry three times before failing?"                                   |
| How   | "How does the JWT refresh flow work end-to-end across the gateway and auth service?"               |
| Where | "Where is the discount calculation implemented?" / "Where is `MAX_RETRY` used?"                    |
| Which | "Which files call the `sendInvoice` function?" (via chunk context, within indexed repos)           |
| Trace | "Trace the request from `POST /orders` to the database write, across all connected repositories."  |

### 5.2 Example end-to-end usage

> **User:** "In `checkout-service`, why is `payment_intent` created before the
> order is persisted, and where does that happen?"
>
> **System:** Explains the ordering and idempotency reason, then cites
> `apps/checkout/src/services/order.service.ts#L120-L168` and
> `packages/payments/src/stripe.adapter.ts#L44-L90`, taken from the synced
> commit SHA.

---

## 6. Goals

| ID  | Goal                                                                                          |
| --- | --------------------------------------------------------------------------------------------- |
| G1  | Answer codebase questions grounded only in indexed source, with citations                    |
| G2  | Provide code-level explanations (file, function, line range), not just high-level summaries   |
| G3  | Support both **multi-repo microservices** and **monorepos**, including cross-repo questions   |
| G4  | Reduce onboarding and knowledge-transfer time from weeks to hours                             |
| G5  | Keep the system secure: JWT auth, per-user repo scope, strict file filtering, no secret leaks  |
| G6  | Be cost-aware and fast: chunking, metadata filters, top-K limits, caching                     |
| G7  | Be operationally solid: validation, rate limiting, logging, timeouts, error handling          |
| G8  | Be understandable and maintainable by a learning developer (clean layered architecture)       |

## 7. Non-goals (for now)

- Not a code generator or replacement for an IDE / Copilot.
- Not auto-generating or auto-updating documentation (possible future step).
- Not executing repository code or running tests.
- Not a PR review bot or security scanner (future).
- Not a full GitHub client (issues, PRs, actions UI).
- No test suite yet — testing is deliberately deferred (see `claude.md`
  checklist item 8), but code must remain testable.

---

## 8. Scope

### In scope (MVP)

- Email/password auth with JWT.
- Connect a GitHub repo by URL (public and private via token).
- Shallow clone, file discovery, file filtering, code chunking.
- Embeddings via Google Gemini, stored in Pinecone with metadata.
- Semantic search with metadata filtering (repo, language, path).
- Conversation-based chat with memory and cited answers.
- Multi-repo selection for a question.
- Repo sync status and re-sync endpoint.
- Rate limiting, request validation, structured logging, pagination,
  centralized error handling.
- Local Docker Compose stack (API, MongoDB, Redis, Redis Insight).

### Later

- Incremental / webhook-driven sync (only changed files).
- Team workspaces and repo sharing.
- Streaming responses in the UI.
- Answer feedback and eval scoring.
- Support for GitLab / Bitbucket.

---

## 9. Assumptions and constraints

| Area              | Constraint                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| GitHub            | REST API rate limits (authenticated ~5,000 req/hour); private repos need a token with `repo` scope |
| Repo size         | Very large repos must be filtered (lockfiles, binaries, vendored code, builds, generated files) |
| Gemini            | API quotas and cost; embedding batch limits; must reserve output tokens                        |
| Pinecone          | Index dimension must match the embedding model; storage cost per vector; deletion by filter     |
| Embeddings        | Query and document embeddings must use matching task types                                     |
| LLM context       | Full repo never fits; only top-K retrieved chunks can be sent                                  |
| Privacy           | Only code from repos the user connected may be retrieved; no cross-user leakage                 |
| Code execution    | Never execute or evaluate repository code                                                      |
| Secrets           | `.env*`, keys, certificates, credential files must be deny-listed during ingestion             |

---

## 10. Risks and mitigations

| Risk                                        | Impact                         | Mitigation                                                                                     |
| ------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Hallucinated answers                        | Wrong guidance, lost trust    | Mandatory citations, "say not found" instruction, low temperature, score threshold             |
| Prompt injection from repository content    | Model follows malicious text  | Treat all retrieved code as untrusted data; system prompt explicitly separates instructions from data |
| Stale index                                 | Answers about old code         | Record commit SHA; show `lastSyncedAt`; provide re-sync; eventually incremental sync            |
| Secret leakage into vectors / logs / LLM    | Security incident              | Deny-list secret files, redact logs, never log prompts with secrets, filter before embedding    |
| Huge repo blows cost or time                | Slow sync, high bill           | File filtering, size caps, batched embeddings, chunk hashing/dedup, sync progress tracking      |
| Cross-user data leakage                     | Privacy violation              | Every query filtered by the authenticated user's repo IDs; authorize conversation/repo ownership      |
| Concurrent sync of the same repo            | Duplicate/partial vectors       | Per-repo lock, job states, delete-then-upsert or versioned `commitSha` metadata                  |
| API rate limits (GitHub / Gemini / Pinecone)| Failed requests                | Timeouts, exponential backoff on retryable errors, queueing, capped concurrency                  |
| Weak retrieval quality                      | Irrelevant context             | Tune chunk size/overlap, top-K, score threshold, metadata filters, task-specific embeddings     |

---

## 11. Success criteria (MVP definition of done)

- A user can register, log in, and receive/refresh a JWT.
- A user can connect a public repo and a private repo (token) and see sync
  status progress to `ready`.
- Ingested data contains **no** deny-listed files (`.env`, keys, binaries).
- A user can create a conversation and ask what/why/how/where questions and receive
  an answer with at least one valid citation (`repo`, `filePath`, line range).
- If the answer is not in the indexed code, the system says so instead of
  inventing an answer.
- Follow-up questions work using conversation memory within the same conversation.
- A question can be scoped to multiple repos and respects per-user access.
- All endpoints validate input and return consistent error envelopes.
- Rate limiting and per-request timeouts are active.
- `docker compose up` starts the local stack (API, MongoDB, Redis, Redis
  Insight); the API health endpoint responds.
- `claude.md` checklist is satisfied for every merged change.
- Documentation matches behavior: `problem.md`, `build.md`, `structure.md`
  are kept up to date.
