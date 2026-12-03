import { z } from 'zod';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

export const createRepoSessionSchema = z
  .object({
    repoSessionName: z.string().trim().min(1).max(120),
  })
  .strict();

export const askQuestionSchema = z
  .object({
    content: z.string().trim().min(1).max(4000),
  })
  .strict();

export const repoSessionParamsSchema = z
  .object({
    repoId: objectIdSchema,
  })
  .strict();

export const sessionParamsSchema = z
  .object({
    sessionId: objectIdSchema,
  })
  .strict();

export const listSessionsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const listMessagesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(50),
  })
  .strict();

export type CreateRepoSessionBody = z.infer<typeof createRepoSessionSchema>;
export type AskQuestionBody = z.infer<typeof askQuestionSchema>;
export type RepoSessionParams = z.infer<typeof repoSessionParamsSchema>;
export type SessionParams = z.infer<typeof sessionParamsSchema>;
export type ListSessionsQuery = z.infer<typeof listSessionsQuerySchema>;
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
