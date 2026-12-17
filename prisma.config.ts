import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// The CLI (migrate, studio, seed) talks to Postgres directly. On Neon use the
// *direct* (non-pooled) connection string here; the app itself uses the pooled
// DATABASE_URL through the pg driver adapter (see src/prisma/prisma.service.ts).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
  },
});
