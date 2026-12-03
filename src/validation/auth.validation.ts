import { z } from 'zod';

const MAX_PASSWORD_BYTES = 72;

function isWithinBcryptLimit(password: string): boolean {
  return Buffer.byteLength(password, 'utf8') <= MAX_PASSWORD_BYTES;
}

const signUpPasswordSchema = z
  .string()
  .min(8)
  .refine(isWithinBcryptLimit, { message: 'Password must be at most 72 bytes' });

const signInPasswordSchema = z
  .string()
  .min(1)
  .refine(isWithinBcryptLimit, { message: 'Password must be at most 72 bytes' });

export const signUpSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    email: z.string().trim().toLowerCase().email().max(254),
    password: signUpPasswordSchema,
  })
  .strict();

export const signInSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: signInPasswordSchema,
  })
  .strict();

export type SignUpBody = z.infer<typeof signUpSchema>;
export type SignInBody = z.infer<typeof signInSchema>;
