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
      'Implemented slices: health, authentication, and repository indexing.',
  },
  servers: [{ url: '/', description: 'Current server' }],
  tags: [
    { name: 'Health', description: 'Service health' },
    { name: 'Auth', description: 'Authentication and session revocation' },
    { name: 'Repositories', description: 'Connect and index GitHub repositories' },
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
      UnprocessableEntity: errorResponse('Repository exceeds indexing limits'),
      TooManyRequests: errorResponse('Rate limit exceeded'),
      BadGateway: errorResponse('GitHub, embedding, or vector store failure'),
      ServiceUnavailable: errorResponse('A required provider is not configured'),
      ServerError: errorResponse('Internal server error'),
    },
  },
};
