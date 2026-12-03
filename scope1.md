# scope1.md — Revised Single-Repo Project Chat Scope

**Status:** Proposed direction (supersedes the Phase 3/4 assumptions in
`scope.md` until reviewed)  
**Branch:** `scope1`  
**Date:** 2026-12-03

This document records the revised product approach: **one connected repository
is one project with one persistent chat.** The user should not have to create
or name sessions manually.

---

## 1. Core product change

### Previous approach

```text
Connect repo
  -> manually create a named session
  -> ask the first question
  -> manage multiple sessions
  -> later add multi-repo selection
```

### New approach

```text
Paste GitHub link
  -> click Connect
  -> repo is cloned, filtered, chunked, embedded, indexed
  -> repo becomes a project
  -> the project has one chat
  -> user asks the first question
  -> backend creates/names the chat automatically and answers
  -> user continues asking follow-ups in the same chat
```

The repository is the context boundary. There is no repo picker inside a chat
and no multi-repo retrieval in this scope.

---

## 2. Product model

| Concept | Meaning |
| --- | --- |
| Repository project | One connected GitHub repository owned by the user |
| Project chat | One persistent conversation for that repository |
| Message | One user question or one assistant answer |
| Sources | Cited files/lines used for an answer |
| Index | Pinecone vectors for that repository's chunks |

Rules:

- One repo = one project.
- One project = one persistent chat in this scope.
- A chat contains many messages (questions and answers).
- A chat never mixes two repositories.
- The user does not create sessions manually.
- The user does not name sessions manually.
- The user does not choose a repository on every question.

> If multiple chats per repository are needed later, that is a separate scope.
> This document intentionally keeps one chat per repo.

---

## 3. Revised user flow

### 3.1 Connect a repository

1. User copies a GitHub repository URL.
2. User pastes it into the connect field and clicks **Connect**.
3. Backend validates the URL and creates the repository project.
4. Backend clones the repository, filters files, creates chunks, embeds them,
   and upserts vectors into Pinecone.
5. Repository status becomes `ready`.
6. The project is now available with its chat.

The UI can show the chat immediately; the backend may create the persisted
session eagerly or on the first question. The recommended implementation is to
create the session on the first question so empty sessions are not stored.

### 3.2 Ask the first question

Example: `What is the README of this project?`

1. User types the first question.
2. Backend resolves the project's single chat.
3. If the chat does not exist yet, backend creates it.
4. Backend retrieves relevant chunks from that repository's index.
5. Backend generates a grounded answer with citations.
6. Backend generates a short chat title from the first question/answer.
7. Backend persists the user message and assistant message.
8. API returns the chat, answer, sources, and token usage.

The user sees one conversation with a meaningful title such as
`README overview` or `Project purpose`.

### 3.3 Continue the conversation

1. User asks the next question in the same chat.
2. Backend uses the recent messages as conversation memory.
3. Backend retrieves fresh chunks for the new question.
4. Backend answers and appends both messages to the same chat.
5. The chat remains attached to the same repository project.

There is no "new session" step and no repository selection step.

---

## 4. Backend flow

### 4.1 Repository connection and indexing

```text
POST /api/v1/repos { repoUrl }
  -> validate URL
  -> create repo workspace (status = pending)
  -> clone repository
  -> filter allowed files and deny secrets
  -> chunk by lines
  -> embed chunks with RETRIEVAL_DOCUMENT
  -> upsert vectors + chunk metadata to the repo's Pinecone index
  -> status = ready
```

Storage split:

- MongoDB: users, repo workspaces, project chat, messages, sources, token usage.
- Pinecone: embeddings and chunk metadata (repo, path, line range, commit SHA).
- Local temporary clone: deleted after indexing.

### 4.2 First-question flow

```text
POST /api/v1/repos/:repoId/chat/messages { content }
  -> load owned repo workspace
  -> require status = ready
  -> find the repo's single chat
       missing -> create it
  -> load recent messages for memory
  -> embed question with RETRIEVAL_QUERY
  -> query the repo's Pinecone index
  -> apply score threshold, metadata validation, dedupe, ranking
  -> build RAG prompt within the token budget
  -> generate answer with Gemini
  -> validate citations
  -> generate title if this is the first exchange
  -> persist user + assistant messages
  -> touch chat updatedAt
  -> return chat + answer + sources + tokenUsage
```

### 4.3 Follow-up flow

The same endpoint can be used for every question:

```text
POST /api/v1/repos/:repoId/chat/messages { content }
```

Backend resolves the project's single chat internally. The frontend does not
need to know or send a session id.

Existing generic session/message endpoints can remain for backward
compatibility, but the project-chat endpoints are the primary API for this
scope.

---

## 5. Proposed API

### 5.1 Connect repository

Existing endpoint, unchanged:

```http
POST /api/v1/repos
{ "repoUrl": "https://github.com/owner/repo" }
```

### 5.2 Get project chat

```http
GET /api/v1/repos/:repoId/chat?page=1&limit=50
```

Returns:

```json
{
  "success": true,
  "data": {
    "chat": {
      "id": "...",
      "repoWorkspaceId": "...",
      "repoFullName": "owner/repo",
      "title": "README overview",
      "createdAt": "...",
      "updatedAt": "..."
    },
    "messages": {
      "items": [],
      "pagination": { "page": 1, "limit": 50, "totalItems": 0, "totalPages": 0 }
    }
  }
}
```

Before the first question, `chat` may be `null` and `messages.items` empty.

### 5.3 Ask a question

```http
POST /api/v1/repos/:repoId/chat/messages
{ "content": "What is the README of this project?" }
```

Returns:

```json
{
  "success": true,
  "data": {
    "chat": {
      "id": "...",
      "title": "README overview"
    },
    "message": {
      "id": "...",
      "role": "assistant",
      "content": "The README describes ... [1]",
      "sources": [
        {
          "repoFullName": "owner/repo",
          "filePath": "README.md",
          "startLine": 1,
          "endLine": 42,
          "commitSha": "...",
          "score": 0.71
        }
      ],
      "tokenUsage": {
        "promptTokens": 1234,
        "completionTokens": 180
      }
    }
  }
}
```

### 5.4 Existing endpoints

Keep these for compatibility until the frontend fully moves to the
project-chat API:

- `POST /api/v1/repos/:repoId/sessions`
- `GET /api/v1/repos/:repoId/sessions`
- `GET /api/v1/sessions/:sessionId`
- `DELETE /api/v1/sessions/:sessionId`
- `GET /api/v1/sessions/:sessionId/messages`
- `POST /api/v1/sessions/:sessionId/messages`

They are no longer the primary UX.

---

## 6. Data model changes

### 6.1 Repo workspace

The repo workspace remains the project. Add only what is needed to resolve the
single chat efficiently.

Recommended:

```text
repo_workspaces
  _id
  userId
  repoFullName
  ...
  activeSessionId?   // optional pointer to the single project chat
```

### 6.2 Session

A session remains the chat. For this scope, enforce one session per repo.

Recommended invariant:

```text
unique (userId, repoWorkspaceId)
```

If existing data already has multiple sessions per repo, migrate to one
default session or add an `isDefault` flag with a partial unique index. Do not
delete user messages without an explicit migration decision.

### 6.3 Message

No schema change required. Messages remain in `repo_messages`, ordered
chronologically for display and reverse-loaded for the recent-memory window.

---

## 7. Automatic chat title

- Trigger: after the first successful answer.
- Input: first question + first answer.
- Output: 3–6 word title.
- Fallback: truncated first question if title generation fails.
- The title must not fail the answer request.
- The title is stored on the session.
- Later questions do not rename the chat automatically.

Example:

```text
Question: "What is the README of this project?"
Title:    "README overview"
```

---

## 8. What changes from the current implementation

| Area | Current | New scope |
| --- | --- | --- |
| Chat creation | Manual | Automatic on first question |
| Session name | User-supplied | LLM-generated, fallback question |
| Chat count | Multiple per repo | One per repo |
| Repo selection | Chosen when creating session | Implicit from connected repo |
| Primary API | `/sessions/:id/messages` | `/repos/:repoId/chat/messages` |
| Chat list | Per-repo session list | Project chat is opened from the repo |
| Multi-repo | Not implemented | Out of scope |
| Frontend | Not in repo | Separate project |

---

## 9. In scope

- One connected repository per project chat.
- Automatic single chat per repository.
- First-question session creation.
- LLM-generated chat title with fallback.
- Follow-up questions in the same chat.
- Grounded answers with file/line citations.
- Recent-message memory.
- Token budgeting and fail-closed not-found behavior.
- Project-chat API endpoints.
- Backward-compatible existing endpoints.
- Documentation and OpenAPI updates.

---

## 10. Out of scope

- Multi-repo chats.
- Choosing repositories per question.
- Multiple chats per repository.
- Global all-chats sidebar.
- Frontend implementation in this repository.
- Streaming responses.
- Rolling summaries.
- Redis chat-context caching.
- Automated test suite.
- Private-repo per-user OAuth tokens.
- GitHub webhooks or incremental indexing.

---

## 11. Acceptance criteria

- User connects a repo and the repo becomes a project.
- The project exposes exactly one chat.
- User asks the first question without creating or naming a session.
- Backend creates the chat automatically and returns a cited answer.
- Chat title is generated or safely falls back.
- User asks a follow-up and it is stored in the same chat.
- Chat messages are returned oldest first for display.
- Session list is not required for the primary UX.
- A user cannot access another user's project chat.
- A non-ready repository returns a clear `409`.
- A question with no evidence returns a safe not-found answer.
- `npm run typecheck`, `npm run lint`, and `npm run build` pass.
- OpenAPI, README, `architecture.md`, `build.md`, `structure.md`, and
  `phase2.md` are updated in the same change.

---

## 12. Open decisions

| Decision | Proposed position |
| --- | --- |
| Create session at connect or first question | First question (avoid empty sessions) |
| Repo-scoped endpoint path | `/repos/:repoId/chat/messages` |
| One-session enforcement | Unique `(userId, repoWorkspaceId)` |
| Existing multiple sessions | Migrate or keep as legacy; decide before implementation |
| Generic session endpoints | Keep for compatibility, deprecate later |
| Chat title timing | After first answer, synchronous with short timeout |
| Empty chat response before first question | `chat: null`, empty messages |
| Multiple chats per repo | Out of scope; revisit later |

---

## 13. Implementation order

1. Confirm this scope and the open decisions.
2. Add the repo-scoped chat API and shared ask pipeline.
3. Add idempotent single-chat resolution/creation.
4. Add automatic title generation.
5. Add tests or manual acceptance checks for first question and follow-ups.
6. Update OpenAPI and docs.
7. Deprecate manual session creation from the primary UX.
8. Only after this is stable, revisit multi-repo or multiple chats.
