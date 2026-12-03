import { z } from 'zod';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid repository id');

export const connectRepoSchema = z
  .object({
    repoUrl: z.string().trim().min(1).max(300),
  })
  .strict();

export const repoIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listReposQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    status: z.enum(['pending', 'syncing', 'ready', 'failed']).optional(),
  })
  .strict();

export type ConnectRepoBody = z.infer<typeof connectRepoSchema>;
export type RepoIdParam = z.infer<typeof repoIdParamSchema>;
export type ListReposQuery = z.infer<typeof listReposQuerySchema>;
