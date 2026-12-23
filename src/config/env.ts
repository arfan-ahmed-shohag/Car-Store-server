import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/**
 * Every environment variable the app reads. The process refuses to start when one is
 * missing or malformed, so misconfiguration surfaces at deploy time, not at first request.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CORS_ORIGINS: z
    .string()
    .min(1)
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim().replace(/\/$/, ''))
        .filter(Boolean),
    ),
  CLIENT_URL: z.url().transform((value) => value.replace(/\/$/, '')),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // Unset means "none" when COOKIE_SECURE is on (an HTTPS deploy whose storefront is on another
  // site, e.g. two *.onrender.com hosts) and "lax" otherwise. With "lax" the browser never sends
  // the refresh cookie to a cross-site API, so every session dies when the access token expires.
  COOKIE_SAMESITE: z.preprocess((value) => value || undefined, z.enum(['lax', 'strict', 'none']).optional()),
  COOKIE_SECURE: bool.default(false),
  COOKIE_DOMAIN: z
    .string()
    .optional()
    .transform((value) => value || undefined),

  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),

  STRIPE_SECRET_KEY: z.string().startsWith('sk_'),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
  CHECKOUT_EXPIRES_MINUTES: z.coerce.number().int().min(30).max(1440).default(30),

  // Used only when the live USD→BDT rate cannot be fetched (taka per dollar).
  EXCHANGE_RATE_FALLBACK_BDT: z.coerce.number().min(50).max(500).default(122),

  CLOUDINARY_CLOUD_NAME: z.string().min(1),
  CLOUDINARY_API_KEY: z.string().min(1),
  CLOUDINARY_API_SECRET: z.string().min(1),
  CLOUDINARY_FOLDER: z.string().min(1).default('autosphere'),

  // Email (password reset and order updates). Leave SMTP_HOST empty in development to print emails to the log instead.
  SMTP_HOST: z.string().optional().transform((value) => value || undefined),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().optional().transform((value) => value || undefined),
  SMTP_PASS: z.string().optional().transform((value) => value || undefined),
  MAIL_FROM: z.string().min(3).default('AutoSphere <no-reply@autosphere.local>'),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(10).max(120).default(30),
});

export type Env = Omit<z.infer<typeof envSchema>, 'COOKIE_SAMESITE'> & { COOKIE_SAMESITE: 'lax' | 'strict' | 'none' };

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = {
    ...parsed.data,
    COOKIE_SAMESITE: parsed.data.COOKIE_SAMESITE ?? (parsed.data.COOKIE_SECURE ? 'none' : 'lax'),
  } as const;
  if (env.COOKIE_SAMESITE === 'none' && !env.COOKIE_SECURE) {
    throw new Error('COOKIE_SAMESITE=none requires COOKIE_SECURE=true (browsers reject it otherwise).');
  }
  return env;
}
