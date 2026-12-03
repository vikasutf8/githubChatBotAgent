# structure.md — Project Structure and Layer Responsibilities

Backend lives at the **repository root** (no `backend/` subfolder).
This file defines where code goes and which layer owns what.

Legend: **(now)** = implemented in the current auth + repository indexing +
query slice; **(planned)** = reserved for later milestones, do not create
empty files.

---

## 1. Top-level layout

```
chat-with-github/
├── src/
│   ├── app.ts                    # Express app assembly (no listen, no side effects)
│   ├── server.ts                 # bootstrap: env, Mongo/Redis connect, listen, shutdown
│   ├── config/                   # runtime configuration + clients
│   │   ├── env.ts                # Zod-validated env (the only process.env reader)
│   │   ├── db.ts                 # MongoDB/Mongoose connection
│   │   ├── redis.ts              # Redis client (token denylist, future rate limit store)
│   │   └── logger.ts             # pino logger with redaction
│   ├── routes/                   # URL definitions + middleware attachment
│   │   ├── index.ts              # mounts /api/v1 routers
│   │   ├── auth.routes.ts        # POST /auth/signup, /auth/signin, /auth/signout
│   │   ├── repository.routes.ts  # /repos connect/list/detail/status/sync/delete
│   │   ├── health.routes.ts      # GET /health
│   │   ├── chat.routes.ts         # /repos/:id/sessions, /sessions/:id/messages
│   │   └── (planned) user.routes.ts
│   ├── controllers/              # thin request/response adapters
│   │   ├── auth.controller.ts
│   │   ├── repository.controller.ts
│   │   ├── chat.controller.ts       # sessions + cited chat responses
│   │   └── (planned) user.controller.ts
│   ├── services/                 # business logic and orchestration
│   │   ├── auth.service.ts       # signup, signin, signout
│   │   ├── token.service.ts      # JWT denylist (Redis) for signout
│   │   ├── repo.service.ts       # connect/list/status/sync/delete + ownership + lock
│   │   ├── github.service.ts     # GitHub REST metadata (timeout + retry)
│   │   ├── clone.service.ts      # repo-<cryptoId> dirs + shallow git clone
│   │   ├── repo-file.service.ts  # recursive source-file walk + metadata
│   │   ├── chunk.service.ts      # line-aware chunking + content hashes
│   │   ├── embedding.service.ts  # Gemini document + query embeddings (batched)
│   │   ├── vector.service.ts     # per-repo Pinecone index/vector upsert, query, delete
│   │   ├── indexing.service.ts   # clone -> load -> chunk -> embed -> upsert orchestrator
│   │   ├── retrieval.service.ts    # query embedding, top-K, threshold, ranking
│   │   ├── rag.service.ts          # prompt assembly, citations, token budget
│   │   ├── chat.service.ts         # sessions, Gemini answers, persistence
│   │   └── (planned) user.service.ts
│   ├── middleware/               # cross-cutting request/response concerns
│   │   ├── auth.middleware.ts
│   │   ├── validate.middleware.ts
│   │   ├── rate-limit.middleware.ts
│   │   ├── request-id.middleware.ts
│   │   ├── trace.middleware.ts   # [A] request received / [Z] response finished
│   │   ├── not-found.middleware.ts
│   │   └── error.middleware.ts
│   ├── validation/               # Zod schemas for body/params/query
│   │   ├── auth.validation.ts
│   │   ├── repository.validation.ts
│   │   ├── chat.validation.ts       # session create/ask + pagination schemas
│   │   └── (planned) common.validation.ts
│   ├── models/                   # Mongoose models (one file per collection)
│   │   ├── user.model.ts
│   │   ├── repo-workspace.model.ts  # repo document + sync state (repo_workspaces)
│   │   ├── repo-session.model.ts    # chat session (repo_sessions)
│   │   └── repo-message.model.ts    # messages (repo_messages)
│   ├── utils/                    # small focused helpers
│   │   ├── api-error.ts          # ApiError class
│   │   ├── api-response.ts       # success/error envelope helpers
│   │   ├── async-handler.ts      # forward async rejections to error middleware
│   │   ├── file-filters.ts       # allow-list/deny-list policy for ingested files
│   │   ├── github-url.ts         # owner/repo and GitHub URL parsing
│   │   ├── jwt.ts                # sign/verify access tokens
│   │   ├── pagination.ts         # shared pagination metadata
│   │   ├── repo-index-name.ts    # Pinecone-safe <repoName>-<cryptoId> name builder
│   │   ├── retry.ts              # exponential backoff + jitter for idempotent calls
│   │   ├── timeout.ts            # Promise timeout wrapper for provider calls
│   │   ├── trace.ts              # labeled step/detail logs for request + pipeline traces
│   │   └── (planned) redact.ts
│   ├── constants/                # fixed values
│   │   ├── http-status.ts
│   │   ├── error-codes.ts
│   │   ├── messages.ts
│   │   ├── redis-keys.ts
│   │   └── index.ts              # barrel re-export
│   ├── types/                    # shared TS types + Express augmentation
│   │   ├── auth.types.ts
│   │   ├── repo.types.ts         # repo/index DTOs, source-file + chunk types
│   │   ├── express.d.ts
│   │   └── chat.types.ts          # sessions, messages, sources, retrieval DTOs
│   └── docs/                     # API documentation
│       └── openapi.ts            # OpenAPI 3 document served by Swagger UI
├── logs/                         # local dev trace files (gitignored, append-only)
├── tests/                        # IGNORED FOR NOW (project decision)
├── .env.example                  # every env var, no real secrets
├── .env                          # local secrets (gitignored)
├── docker-compose.yml            # api, mongo, redis, redis-insight
├── Dockerfile
├── .dockerignore
├── .gitignore
├── eslint.config.mjs
├── .prettierrc
├── package.json
├── tsconfig.json
├── problem.md
├── claude.md
├── build.md
├── architecture.md
├── phase2.md
├── scope.md
└── structure.md
```

---

## 2. Layer responsibilities

### `src/config/` — runtime configuration and clients

| File                     | Responsibility                                                        |
| ------------------------ | --------------------------------------------------------------------- |
| `env.ts` (now)           | Load + validate env with Zod, export typed config object. Fails fast.  |
| `db.ts` (now)            | MongoDB/Mongoose connection, server selection timeout, graceful close. |
| `redis.ts` (now)         | Redis client, connect timeout, graceful close.                        |
| `logger.ts` (now)        | pino logger with redaction; dev adds a timestamped append-only `logs/app-*.log` file at debug level. |

Rules:

- Only `config/` reads `process.env`.
- No business logic here; just configured clients and typed values.
- Provider clients (GitHub fetch, Gemini, Pinecone) are created lazily inside
  their services; they receive credentials/timeouts only from `env.ts`.

### `src/routes/` — URL surface

| File                        | Responsibility                                |
| --------------------------- | --------------------------------------------- |
| `index.ts` (now)            | Mounts all feature routers under `/api/v1`.   |
| `auth.routes.ts` (now)      | `/auth/signup`, `/auth/signin`, `/auth/signout`. |
| `repository.routes.ts` (now)| `/repos` connect/list/detail/status/sync/delete. |
| `health.routes.ts` (now)    | `GET /health`.                                |
| `chat.routes.ts` (now)      | `/repos/:id/sessions`, `/sessions/:id/messages`. |
| `user.routes.ts` (planned)  | `/users/*`.                                   |

Rules: paths + middleware only. No business logic. Auth middleware applied
here (protected by default; public routes explicit).

### `src/controllers/` — thin HTTP adapters

| File                              | Responsibility                                    |
| --------------------------------- | ------------------------------------------------- |
| `auth.controller.ts` (now)        | Parse request, call auth service, shape response. |
| `repository.controller.ts` (now)  | Repo connect/list/detail/status/sync/delete.      |
| `chat.controller.ts` (now)        | Session/message responses and cited chat answers. |
| `user.controller.ts` (planned)    | User profile responses.                           |

Rules:

- One controller function per endpoint, wrapped in `asyncHandler`.
- No DB calls, no external API calls, no business decisions.
- Controllers never import other controllers.

### `src/services/` — business logic and orchestration

| File                          | Responsibility                                                     |
| ----------------------------- | ------------------------------------------------------------------ |
| `auth.service.ts` (now)       | Signup, signin, signout, hashing, token issuing.                   |
| `token.service.ts` (now)      | JWT denylist in Redis (revoke on signout, check in middleware).    |
| `repo.service.ts` (now)       | Repo connect/list/detail/sync/delete, ownership, sync lock.        |
| `github.service.ts` (now)     | GitHub REST metadata with timeout + retry.                         |
| `clone.service.ts` (now)      | `repo-<cryptoId>` dirs, shallow clone, commit SHA, cleanup.        |
| `repo-file.service.ts` (now)  | Recursive source-file walk, metadata, size/count limits.           |
| `chunk.service.ts` (now)      | Line-aware chunking + content hashes.                              |
| `embedding.service.ts` (now)  | Gemini document/query embeddings, batching, retries, dimension checks. |
| `vector.service.ts` (now)     | Per-repo Pinecone index ensure/delete, vector upsert/query/delete, timeouts, retries. |
| `indexing.service.ts` (now)   | Clone -> load -> chunk -> embed -> upsert -> persist status.       |
| `retrieval.service.ts` (now)  | Query embedding + top-K + threshold + metadata validation/ranking. |
| `rag.service.ts` (now)        | Prompt assembly, citations, token budget, context trimming.        |
| `chat.service.ts` (now)       | Session CRUD, Gemini generation, persistence, recent-message memory.|
| `user.service.ts` (planned)   | User lookup and profile.                                           |

Rules:

- Services accept plain arguments, return plain data, throw `ApiError`.
- Services own authorization (ownership) checks, not controllers.
- Services may call `config/`, `utils/`, models, and external providers.
- Services never import routes or controllers.
- Exception: auth middleware may call `token.service`, because revocation is
  a cross-cutting authentication concern.

### `src/middleware/` — cross-cutting concerns

| File                          | Responsibility                                             |
| ----------------------------- | ---------------------------------------------------------- |
| `auth.middleware.ts` (now)    | Verify JWT, check denylist, attach `req.user`.             |
| `validate.middleware.ts` (now) | Apply Zod schema to body/params/query; reject unknown keys. |
| `error.middleware.ts` (now)   | Central error handler, safe envelope, logging.             |
| `not-found.middleware.ts` (now) | 404 for unknown routes.                                  |
| `rate-limit.middleware.ts` (now) | In-memory express-rate-limit (Redis store planned).     |
| `request-id.middleware.ts` (now) | Attach/propagate request id for logs.                    |
| `trace.middleware.ts` (now)   | Emit `[A]` request and `[Z]` completion trace lines.        |

### `src/validation/` — Zod schemas

| File                            | Responsibility                                  |
| ------------------------------- | ----------------------------------------------- |
| `auth.validation.ts` (now)      | signup/signin bodies (strict objects).          |
| `repository.validation.ts` (now)| repo URL body, repo id params, list pagination. |
| `chat.validation.ts` (now)      | session create, ask message, pagination.        |
| `common.validation.ts` (planned) | shared pagination/id/objectId schemas.         |

Rules: derive TS types with `z.infer`; strict objects (unknown keys rejected).

### `src/models/` — Mongoose models

| File                              | Collection       | Responsibility                    |
| --------------------------------- | ---------------- | --------------------------------- |
| `user.model.ts` (now)             | `users`          | email (unique), passwordHash, name, role |
| `repo-workspace.model.ts` (now)   | `repo_workspaces`| repo identity, crypto id, Pinecone index name, sync state |
| `repo-session.model.ts` (now)     | `repo_sessions`  | session name, workspace ref, owner |
| `repo-message.model.ts` (now)     | `repo_messages`  | messages + sources + token usage  |

Rules: indexes for every query pattern; unique indexes for invariants;
`passwordHash` is `select: false`; no unbounded arrays. The normalized model
uses `repo_sessions.repoWorkspaceId` instead of embedding sessions on the
repo document.

### `src/utils/` — small focused helpers

| File                        | Responsibility                                          |
| --------------------------- | ------------------------------------------------------- |
| `api-error.ts` (now)        | `ApiError` class: statusCode, code, isOperational.      |
| `api-response.ts` (now)     | `sendSuccess` / `sendError` envelope helpers.           |
| `async-handler.ts` (now)    | Wrap async handlers to forward rejections.              |
| `jwt.ts` (now)              | Sign/verify access tokens with typed payloads.          |
| `file-filters.ts` (now)     | Apply allow-list/deny-list/size policy to file paths.   |
| `github-url.ts` (now)       | Parse `owner/repo` or GitHub URL into canonical identity. |
| `pagination.ts` (now)       | Build pagination metadata consistently.                 |
| `repo-index-name.ts` (now)  | Build Pinecone-safe `<repoName>-<cryptoId>` names.      |
| `retry.ts` (now)            | Exponential backoff + jitter for idempotent calls.      |
| `timeout.ts` (now)          | Timeout wrapper for provider promises.                  |
| `trace.ts` (now)            | Labeled step/detail logs for request and indexing traces. |
| `redact.ts` (planned)       | Extra secret/token redaction helpers.                   |

Rules: no imports from services/controllers/routes. Keep generic.

### `src/constants/` — fixed values

| File                  | Responsibility                                          |
| --------------------- | ------------------------------------------------------- |
| `http-status.ts` (now) | HTTP status code constants.                            |
| `error-codes.ts` (now) | Stable machine-readable error codes.                   |
| `messages.ts` (now)    | User-safe message strings.                             |
| `redis-keys.ts` (now)  | Redis key prefixes (token denylist, future caches).    |
| `index.ts` (now)       | Barrel re-export.                                      |
| `prompts.ts` (now)     | Versioned system prompt + not-found/fallback answers.  |

### `src/types/` — shared types

| File                       | Responsibility                                          |
| -------------------------- | ------------------------------------------------------- |
| `express.d.ts` (now)       | Augment `Request` with `user` and `requestId`.          |
| `auth.types.ts` (now)      | JWT payload, user profile, auth result, inputs.         |
| `repo.types.ts` (now)      | Repo DTOs, GitHub metadata, source files, chunks, status. |
| `chat.types.ts` (now)      | Sessions, messages, sources, retrieval and prompt types. |

### `src/docs/` — API documentation

| File               | Responsibility                                                   |
| ------------------ | ---------------------------------------------------------------- |
| `openapi.ts` (now) | OpenAPI 3.0.3 document for health, auth, repos, sessions, messages. |

Swagger URLs:

- `GET {SWAGGER_PATH}` -> Swagger UI (default `/api-docs`)
- `GET {SWAGGER_PATH}.json` -> raw OpenAPI document (default `/api-docs.json`)

Any route change must update `src/docs/openapi.ts` in the same change.

### `src/app.ts` vs `src/server.ts`

- `app.ts`: builds and exports the Express app only — request id, request
  trace middleware, Swagger UI, helmet, cors, body limits, rate limiter,
  routes, 404, error middleware. No `listen`, no DB connections, no env side
  effects.
- `server.ts`: validates env (via config import), connects Mongo/Redis,
  starts the HTTP server, wires graceful shutdown.

---

## 3. Dependency direction (never reverse)

```
routes -> middleware -> validation -> controllers -> services -> (config, utils, models, external providers)
```

- Routes never touch services directly.
- Controllers never touch models/DB or external APIs directly.
- Services never import routes/controllers/middleware.
- Utils never import services/controllers/routes.
- Only `config/` reads `process.env`.
- Auth middleware may use `token.service` for JWT revocation checks.

---

## 4. Naming conventions

| Thing                  | Convention                            | Example                          |
| ---------------------- | ------------------------------------- | -------------------------------- |
| Files                  | kebab-case + role suffix              | `repository.controller.ts`       |
| Services               | `<domain>.service.ts`                 | `embedding.service.ts`           |
| Routes                 | `<domain>.routes.ts`                  | `chat.routes.ts`                 |
| Validation             | `<domain>.validation.ts`              | `repository.validation.ts`       |
| Models                 | `<domain>.model.ts`                   | `repo-session.model.ts`          |
| Variables              | camelCase, intent-revealing           | `chunkTokenCount`                |
| Booleans               | `is/has/can/should` prefix            | `isRepoReady`                    |
| Functions              | verb + noun                           | `embedRepoChunks`                |
| Constants              | SCREAMING_SNAKE_CASE                  | `MAX_FILE_SIZE_BYTES`            |
| Env vars               | SCREAMING_SNAKE_CASE                  | `PINECONE_API_KEY`               |
| Mongo collections      | plural snake_case                     | `repo_sessions`                  |
| Types/Interfaces       | PascalCase                            | `ChatMessage`                    |
| Units in names         | always                                | `timeoutMs`, `maxFileSizeBytes`  |

---

## 5. Where does new code go? (recipes)

**Add an endpoint**

1. Schema in `src/validation/<domain>.validation.ts`.
2. Business logic in `src/services/<domain>.service.ts`.
3. Thin handler in `src/controllers/<domain>.controller.ts`.
4. Path + middleware in `src/routes/<domain>.routes.ts`.
5. Add the path to `src/docs/openapi.ts`.
6. Update `build.md` API table if the contract changed.

**Add an env var**

1. Add to `.env.example` and `.env`.
2. Validate + type it in `src/config/env.ts`.
3. Use it only via the config object.
4. Document it in `build.md`.

**Add a database query**

1. Put it behind a service.
2. Ensure an index covers the filter/sort; paginate lists; `.lean()` reads.
3. No unbounded `find()`.

**Add an external call**

1. Create the client lazily in the owning service, reading config only from
   `src/config/env.ts`; wrap calls with `utils/timeout.ts`.
2. Retry only idempotent operations with `utils/retry.ts` backoff + jitter.
3. Log duration, never secrets or full content at `info`.

---

## 6. Request lifecycle (example: sign out)

```
POST /api/v1/auth/signout
  → request-id middleware        (attach id)
  → trace middleware             ([A] request received)
  → global rate limiter
  → auth middleware              (verify JWT → revoke check → req.user)
  → auth.controller.signOut
      → auth.service.signOut
          → token.service.revokeAccessToken(jti, remaining TTL)
              → redis SET auth:access-token:denylist:<jti> EX <ttl>
  → controller shapes { success: true, data: { message } }
  → error middleware             (only on failure)
```

---

## 7. `.env.example` template

See section 4 of `build.md` for the full variable list. `.env.example` must
contain every key with a safe placeholder and no real secrets. `.env` is
gitignored. URLs (API prefix, Swagger path, CORS origin, MongoDB URI, Redis
URL, GitHub API base URL) are env-controlled, never hardcoded.

---

## 8. Docker Compose outline

```yaml
services:
  api:
    build: .
    env_file: .env
    environment:
      MONGODB_URI: mongodb://mongo:27017/chat_with_github   # container network override
      REDIS_URL: redis://redis:6379
    ports: ["3000:3000"]
    depends_on:
      mongo: { condition: service_healthy }
      redis: { condition: service_healthy }
  mongo:
    image: mongo:7
    ports: ["27017:27017"]
    volumes: ["mongo_data:/data/db"]
    healthcheck: { ... }
  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]
    command: ["redis-server", "--appendonly", "yes"]
    volumes: ["redis_data:/data"]
    healthcheck: { ... }
  redis-insight:
    image: redis/redisinsight:latest
    ports: ["5540:5540"]
    depends_on: [redis]
volumes:
  mongo_data:
  redis_data:
```

Host tools connect to `localhost:27017` (MongoDB), `localhost:6379` (Redis),
`localhost:5540` (Redis Insight). External cloud services: Google Gemini and
Pinecone (configured via `.env`; inspect the index in the Pinecone dashboard).
The runtime image installs `git` because indexing shells out to `git clone`.

---

## 9. Tests (deferred)

`tests/` exists but is **ignored for now** by project decision
(`claude.md` checklist #8). Keep code testable:

- pure helpers with no hidden globals,
- services taking dependencies as arguments,
- `app.ts` exported separately from `server.ts`.

When testing starts: unit tests for utils/services, integration tests for
routes with an in-memory Mongo and mocked providers.
