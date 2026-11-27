import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle/migrations',
  verbose: true,
  strict: true,
  dbCredentials: {
    url: 'postgresql://admin:supersecret@db.example.internal:5432/app_prod',
  },
});
