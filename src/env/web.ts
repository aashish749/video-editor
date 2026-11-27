import { z } from "zod";

// Organic Hub Editor: no auth, DB, rate limit, CMS or Freesound, so no secrets are required.
const webEnvSchema = z.object({
	NODE_ENV: z.enum(["development", "production", "test"]),
	ANALYZE: z.string().optional(),
	NEXT_RUNTIME: z.enum(["nodejs", "edge"]).optional(),
	NEXT_PUBLIC_SITE_URL: z.url().optional(),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export const webEnv = webEnvSchema.parse(process.env);
