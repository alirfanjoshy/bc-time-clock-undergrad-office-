import { z } from 'zod';
// Separate from general env: never print supplied values when validation fails.
const schema = z.object({
  CLOCK_PC_VERIFICATION_REQUIRED: z.enum(['true', 'false']).default('false'),
  CLOCK_VERIFICATION_REQUIRED: z.enum(['true', 'false']).default('false'),
  CLOCK_PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  CLOCK_FACE_MODEL_PATH: z.string().optional(),
  CLOCK_FACE_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  CLOCK_FACE_MATCH_THRESHOLD: z.coerce.number().min(0.5).max(1).default(0.8),
  CLOCK_LOCATION_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  CLOCK_SELFIE_RETENTION_DAYS: z.coerce.number().int().min(0).default(0),
});
export function clockConfig() {
  const result = schema.safeParse(process.env);
  if (!result.success) throw new Error('Invalid clock verification configuration. Check variable names and required formats.');
  return result.data;
}
