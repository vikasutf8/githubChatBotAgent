import { env } from '../config/env';

// OpenAPI 3 document for Swagger UI. Paths are built from API_PREFIX so the
// published contract always matches the mounted routes.
const apiPrefix = env.API_PREFIX;

const errorResponse = (description: string) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorEnvelope' },
    },
  },
});

const successResponse = (description: string, dataSchemaRef: string) => ({
  description,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          data: { $ref: dataSchemaRef },
        },
      },
    },
  },
});

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Chat with GitHub Codebases API',
    version: '1.0.0',
    description:
      'RAG backend for chatting with GitHub repositories. ' +
      'Implemented slices: health, authentication, repository indexing, ' +
      'chat sessions, retrieval, and cited answers.',
  },
  servers: [{ url: '/', description: 'Current server' }],
  tags: [
    { name: 'Health', description: 'Service health' },
    { name: 'Auth', description: 'Authentication and session revocation' },
    { name: 'Repositories', description: 'Connect and index GitHub repositories' },
    { name: 'Sessions', description: 'Create and manage repo chat sessions' },
    { name: 'Messages', description: 'Ask cited questions and read chat history' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Health check',
        operationId: 'getHealth',
        responses: {
          '200': {
            description: 'Service is healthy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    data: {
                      type: 'object',
                      properties: {
                        status: { type: 'string', example: 'ok' },
                        uptimeSeconds: { type: 'number', example: 120 },
                        timestamp: { type: 'string', format: 'date-time' },
                      },
                    },
                  },
                },
              },
            },
          },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/auth/signup`]: {
      post: {
        tags: ['Auth'],
        summary: 'Create an account',
        operationId: 'signUp',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/SignUpRequest' } },
          },
        },
        responses: {
          '201': successResponse('Account created and access token issued', '#/components/schemas/AuthData'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '409': { $ref: '#/components/responses/Conflict' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/auth/signin`]: {
      post: {
        tags: ['Auth'],
        summary: 'Sign in',
        operationId: 'signIn',
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/SignInRequest' } },
          },
        },
        responses: {
          '200': successResponse('Access token issued', '#/components/schemas/AuthData'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/auth/signout`]: {
      post: {
        tags: ['Auth'],
        summary: 'Sign out',
        description:
          'Revokes the current access token by storing its jti in the Redis denylist ' +
          'until the token expires.',
        operationId: 'signOut',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': successResponse('Token revoked', '#/components/schemas/MessageData'),
          '401': { $ref: '#/components/responses/Unauthorized' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/repos`]: {
      post: {
        tags: ['Repositories'],
        summary: 'Connect a GitHub repository',
        description:
          'Validates GitHub access, creates a crypto-id workspace, and starts ' +
          'background indexing (clone, chunk, embed, upsert into the per-repo Pinecone index).',
        operationId: 'connectRepo',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ConnectRepoRequest' } },
          },
        },
        responses: {
          '201': successResponse('Workspace created and indexing started', '#/components/schemas/RepoWorkspace'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/UnprocessableEntity' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '502': { $ref: '#/components/responses/BadGateway' },
          '503': { $ref: '#/components/responses/ServiceUnavailable' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
      get: {
        tags: ['Repositories'],
        summary: 'List connected repositories',
        operationId: 'listRepos',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['pending', 'syncing', 'ready', 'failed'] },
          },
        ],
        responses: {
          '200': successResponse('Repository workspaces', '#/components/schemas/RepoWorkspaceListData'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/repos/{id}`]: {
      get: {
        tags: ['Repositories'],
        summary: 'Get a connected repository',
        operationId: 'getRepo',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/RepoId' }],
        responses: {
          '200': successResponse('Repository workspace', '#/components/schemas/RepoWorkspace'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
      delete: {
        tags: ['Repositories'],
        summary: 'Delete a connected repository',
        description: 'Removes the workspace, sessions, messages, vectors, and cloned files.',
        operationId: 'deleteRepo',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/RepoId' }],
        responses: {
          '204': { description: 'Repository workspace deleted' },
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/repos/{id}/status`]: {
      get: {
        tags: ['Repositories'],
        summary: 'Get indexing status',
        operationId: 'getRepoStatus',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/RepoId' }],
        responses: {
          '200': successResponse('Current indexing status', '#/components/schemas/RepoWorkspace'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/repos/{id}/sync`]: {
      post: {
        tags: ['Repositories'],
        summary: 'Re-index a repository',
        description: 'Claims the per-repo sync lock and re-indexes in the background.',
        operationId: 'syncRepo',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/RepoId' }],
        responses: {
          '202': successResponse('Indexing started', '#/components/schemas/RepoWorkspace'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '502': { $ref: '#/components/responses/BadGateway' },
          '503': { $ref: '#/components/responses/ServiceUnavailable' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/repos/{repoId}/sessions`]: {
      post: {
        tags: ['Sessions'],
        summary: 'Create a chat session for a repository',
        description:
          'Creates a session only when the repository workspace is ready. ' +
          'Session ownership is checked in the service layer.',
        operationId: 'createRepoSession',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/RepoIdParam' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateRepoSessionRequest' },
            },
          },
        },
        responses: {
          '201': successResponse('Chat session created', '#/components/schemas/RepoSession'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/RepoNotReady' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
      get: {
        tags: ['Sessions'],
        summary: 'List chat sessions for a repository',
        operationId: 'listRepoSessions',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/RepoIdParam' },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          '200': successResponse('Repository chat sessions', '#/components/schemas/RepoSessionListData'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/sessions/{sessionId}`]: {
      get: {
        tags: ['Sessions'],
        summary: 'Get a chat session',
        operationId: 'getRepoSession',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/SessionId' }],
        responses: {
          '200': successResponse('Chat session', '#/components/schemas/RepoSession'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
      delete: {
        tags: ['Sessions'],
        summary: 'Delete a chat session',
        description: 'Deletes the session and its messages. The repository workspace is unchanged.',
        operationId: 'deleteRepoSession',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/SessionId' }],
        responses: {
          '204': { description: 'Chat session deleted' },
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },
    [`${apiPrefix}/sessions/{sessionId}/messages`]: {
      get: {
        tags: ['Messages'],
        summary: 'List messages in a chat session',
        description: 'Returns messages in chronological order, oldest first.',
        operationId: 'listSessionMessages',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/SessionId' },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 50 } },
        ],
        responses: {
          '200': successResponse('Chat messages', '#/components/schemas/ChatMessageListData'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
      post: {
        tags: ['Messages'],
        summary: 'Ask a question and get a cited answer',
        description:
          'Embeds the question, retrieves chunks from the repository index, ' +
          'generates a grounded answer, validates citations, and persists both messages. ' +
          'If no indexed evidence is found, returns a successful not-found answer with no sources.',
        operationId: 'askRepoQuestion',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/SessionId' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/AskQuestionRequest' } },
          },
        },
        responses: {
          '200': successResponse('Grounded answer with sources', '#/components/schemas/ChatAnswerData'),
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/RepoNotReady' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
          '502': { $ref: '#/components/responses/BadGateway' },
          '503': { $ref: '#/components/responses/ServiceUnavailable' },
          '500': { $ref: '#/components/responses/ServerError' },
        },
      },
    },

  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Send the access token as: Authorization: Bearer <token>',
      },
    },
    parameters: {
      RepoId: {
        name: 'id',
        in: 'path',
        required: true,
        description: 'Repo workspace MongoDB ObjectId',
        schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
      },
      RepoIdParam: {
        name: 'repoId',
        in: 'path',
        required: true,
        description: 'Repo workspace MongoDB ObjectId',
        schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
      },
      SessionId: {
        name: 'sessionId',
        in: 'path',
        required: true,
        description: 'Chat session MongoDB ObjectId',
        schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
      },
    },
    schemas: {
      SignUpRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['email', 'password'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80, example: 'Ada Lovelace' },
          email: { type: 'string', format: 'email', example: 'ada@example.com' },
          password: { type: 'string', minLength: 8, maxLength: 72, example: 'strong-password' },
        },
      },
      SignInRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'ada@example.com' },
          password: { type: 'string', minLength: 1, maxLength: 72, example: 'strong-password' },
        },
      },
      UserProfile: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '665f0c7b8f1b2c3d4e5f6789' },
          email: { type: 'string', format: 'email', example: 'ada@example.com' },
          name: { type: 'string', nullable: true, example: 'Ada Lovelace' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthData: {
        type: 'object',
        properties: {
          user: { $ref: '#/components/schemas/UserProfile' },
          accessToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          tokenType: { type: 'string', enum: ['Bearer'], example: 'Bearer' },
        },
      },
      MessageData: {
        type: 'object',
        properties: {
          message: { type: 'string', example: 'Signed out successfully' },
        },
      },
      ConnectRepoRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['repoUrl'],
        properties: {
          repoUrl: {
            type: 'string',
            maxLength: 300,
            example: 'https://github.com/expressjs/express',
          },
        },
      },
      RepoWorkspace: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '665f0c7b8f1b2c3d4e5f6789' },
          repoCryptoId: { type: 'string', example: '9f1c2d3e4a5b6c7d8e9f001122334455' },
          repoFullName: { type: 'string', example: 'expressjs/express' },
          repoUrl: { type: 'string', example: 'https://github.com/expressjs/express' },
          defaultBranch: { type: 'string', example: 'master' },
          pineconeIndexName: {
            type: 'string',
            example: 'express-9f1c2d3e4a5b6c7d8e9f001122334455',
          },
          status: { type: 'string', enum: ['pending', 'syncing', 'ready', 'failed'] },
          commitSha: { type: 'string', nullable: true },
          fileCount: { type: 'integer', example: 0 },
          chunkCount: { type: 'integer', example: 0 },
          lastSyncedAt: { type: 'string', format: 'date-time', nullable: true },
          lastError: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      PaginationMeta: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          totalItems: { type: 'integer', example: 3 },
          totalPages: { type: 'integer', example: 1 },
          hasNextPage: { type: 'boolean', example: false },
          hasPreviousPage: { type: 'boolean', example: false },
        },
      },
      RepoWorkspaceListData: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/RepoWorkspace' },
          },
          pagination: { $ref: '#/components/schemas/PaginationMeta' },
        },
      },

      CreateRepoSessionRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['repoSessionName'],
        properties: {
          repoSessionName: { type: 'string', minLength: 1, maxLength: 120, example: 'Checkout flow' },
        },
      },
      RepoSession: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '665f0c7b8f1b2c3d4e5f6790' },
          repoWorkspaceId: { type: 'string', example: '665f0c7b8f1b2c3d4e5f6789' },
          repoSessionName: { type: 'string', example: 'Checkout flow' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      RepoSessionListData: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/RepoSession' },
          },
          pagination: { $ref: '#/components/schemas/PaginationMeta' },
        },
      },
      AskQuestionRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['content'],
        properties: {
          content: { type: 'string', minLength: 1, maxLength: 4000 },
        },
      },
      ChatTokenUsage: {
        type: 'object',
        properties: {
          promptTokens: { type: 'integer', minimum: 0, example: 3120 },
          completionTokens: { type: 'integer', minimum: 0, example: 240 },
        },
      },
      ChatSource: {
        type: 'object',
        properties: {
          repoFullName: { type: 'string', example: 'org/payments' },
          filePath: { type: 'string', example: 'src/webhook.controller.ts' },
          startLine: { type: 'integer', minimum: 1, example: 40 },
          endLine: { type: 'integer', minimum: 1, example: 88 },
          commitSha: { type: 'string', example: 'abc123...' },
          score: { type: 'number', example: 0.86 },
        },
      },
      ChatMessage: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '665f0c7b8f1b2c3d4e5f6791' },
          role: { type: 'string', enum: ['user', 'assistant'] },
          content: { type: 'string' },
          sources: {
            type: 'array',
            items: { $ref: '#/components/schemas/ChatSource' },
          },
          tokenUsage: { $ref: '#/components/schemas/ChatTokenUsage' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ChatMessageListData: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/ChatMessage' },
          },
          pagination: { $ref: '#/components/schemas/PaginationMeta' },
        },
      },
      ChatAnswerData: {
        type: 'object',
        properties: {
          answer: { type: 'string' },
          sources: {
            type: 'array',
            items: { $ref: '#/components/schemas/ChatSource' },
          },
          tokenUsage: { $ref: '#/components/schemas/ChatTokenUsage' },
        },
      },
      ErrorEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Request validation failed' },
              details: { type: 'array', items: { type: 'object' } },
              requestId: { type: 'string', example: '8f14e45f-ceea-467a-9e4d-1b2c3d4e5f67' },
            },
          },
        },
      },
    },
    responses: {
      BadRequest: errorResponse('Validation error'),
      Unauthorized: errorResponse('Missing, invalid, expired, or revoked token'),
      NotFound: errorResponse('Resource not found or not owned by the caller'),
      Conflict: errorResponse('Duplicate email/repository or a sync is already running'),
      RepoNotReady: errorResponse('Repository is not ready for chat; wait for indexing or re-sync'),
      UnprocessableEntity: errorResponse('Repository exceeds indexing limits'),
      TooManyRequests: errorResponse('Rate limit exceeded'),
      BadGateway: errorResponse('GitHub, embedding, retrieval, or chat generation failure'),
      ServiceUnavailable: errorResponse('A required provider is not configured'),
      ServerError: errorResponse('Internal server error'),
    },
  },
};
