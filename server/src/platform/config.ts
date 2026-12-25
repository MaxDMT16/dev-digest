import 'dotenv/config';
import { z } from 'zod';
import { homedir } from 'node:os';
import { join, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Central, zod-validated environment config. Loaded once at startup.
 *
 * NOTE: secret keys (OPENAI/ANTHROPIC/OPENROUTER/GITHUB_TOKEN) are deliberately
 * NOT in this schema. Feature code must access secrets through SecretsProvider,
 * never via process.env or AppConfig — the SecretsProvider is the one chokepoint
 * that reads process.env directly (see adapters/secrets/local.ts). Listing them
 * here would be dead config that never reaches AppConfig.
 */
const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .default('postgres://devdigest:devdigest@localhost:5432/devdigest'),
  // Memory/RAG embeddings run on OpenAI (text-embedding-3-small, 1536-dim — the
  // pgvector columns are locked to that). Default OFF so the app makes ZERO
  // OpenAI requests; set EMBEDDINGS_ENABLED=true to turn memory retrieval on.
  EMBEDDINGS_ENABLED: z.string().optional(),
  // repo-intel facade (Tier 1). Default ON — reviews get repo skeleton +
  // callers context. Set REPO_INTEL_ENABLED=false to opt out, in which case
  // every consumer degrades to ripgrep-identical behavior (acceptance #10).
  // Note: even when on, sections only populate once the repo is indexed; an
  // unindexed repo degrades gracefully. Per-agent override: agents.repo_intel.
  REPO_INTEL_ENABLED: z.string().optional(),
  API_PORT: z.coerce.number().int().default(3001),
  // S2 (security hardening) — the API has no authentication, so it
  // binds to loopback by default. Binding anything wider (e.g. 0.0.0.0 inside
  // a container) exposes every route to the network: only do it behind your
  // own access control, and list the hostnames clients will use in
  // API_ALLOWED_HOSTS or the Host check rejects them.
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_ALLOWED_HOSTS: z.string().optional(),
  WEB_PORT: z.coerce.number().int().default(3000),
  // Global per-IP request cap per minute. Raised by the e2e stack, whose flows
  // fire far more than 120 requests/min from one IP.
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  DEVDIGEST_CLONE_DIR: z.string().optional(),
  // Comma-separated clone-relative folders that limit the Project Context scan.
  PROJECT_CONTEXT_ROOTS: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      const out: string[] = [];
      for (const part of (raw ?? '').split(',')) {
        let v = part.trim();
        while (v.startsWith('./')) v = v.slice(2);
        while (v.endsWith('/')) v = v.slice(0, -1);
        if (v === '' || v === '.') continue;
        if (v.startsWith('/') || v.startsWith('\\') || /^[A-Za-z]:/.test(v) || v.includes('..')) {
          ctx.addIssue({
            code: 'custom',
            message: `PROJECT_CONTEXT_ROOTS entry "${part.trim()}" must be a relative path without ".."`,
          });
          return z.NEVER;
        }
        out.push(v);
      }
      return out;
    }),
  // Built CI runner bundle (agent-runner `pnpm build`). Default: <repo>/agent-runner/dist.
  AGENT_RUNNER_DIST_DIR: z.string().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // `.env` (and .env.example) ship `LOG_LEVEL=` empty; an empty string is not a
  // valid enum member, so coerce '' → undefined to fall through to the default.
  LOG_LEVEL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  ),
});

export type AppConfig = {
  databaseUrl: string;
  apiPort: number;
  /** Interface the API listens on. Loopback unless API_HOST says otherwise. */
  apiHost: string;
  /**
   * Hostnames (no port, lowercase) accepted in the `Host` header — the
   * DNS-rebinding guard in `platform/local-only.ts`.
   */
  allowedHosts: string[];
  /** Browser origins allowed to call the API (CORS + Origin check). */
  allowedOrigins: string[];
  webPort: number;
  /** Global API rate limit (requests per IP per minute). */
  rateLimitMax: number;
  /** Absolute path where repos are cloned (~/.devdigest/workspace by default). */
  cloneDir: string;
  /** Absolute path to the writable secrets store (BYO keys from the UI). */
  secretsPath: string;
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: string;
  /** Allowed CORS origin for the Next.js dev server. */
  webOrigin: string;
  /** Whether memory/RAG embeddings (OpenAI) are enabled. Default false. */
  embeddingsEnabled: boolean;
  /**
   * Whether the repo-intel facade (Tier 1: phantom-gate, callers-in-prompt) is
   * active. Default ON — set REPO_INTEL_ENABLED=false to opt out, in which case
   * every facade method returns its degraded result (`[]`) so consumers behave
   * EXACTLY like the ripgrep-only baseline.
   */
  repoIntelEnabled: boolean;
  /** Clone-relative folders limiting the Project Context scan; empty = whole clone. */
  projectContextRoots: string[];
  /** Absolute dir holding the built CI runner (`index.js`, `package.json`). */
  agentRunnerDistDir: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  const cloneDirRaw =
    parsed.DEVDIGEST_CLONE_DIR ?? join(homedir(), '.devdigest', 'workspace');
  const cloneDir = isAbsolute(cloneDirRaw) ? cloneDirRaw : resolve(process.cwd(), cloneDirRaw);
  const serverRoot = fileURLToPath(new URL('../../', import.meta.url));
  const distRaw = parsed.AGENT_RUNNER_DIST_DIR?.trim();
  const agentRunnerDistDir = distRaw
    ? isAbsolute(distRaw)
      ? distRaw
      : resolve(process.cwd(), distRaw)
    : resolve(serverRoot, '..', 'agent-runner', 'dist');
  return {
    databaseUrl: parsed.DATABASE_URL,
    apiPort: parsed.API_PORT,
    apiHost: parsed.API_HOST,
    allowedHosts: [
      'localhost',
      '127.0.0.1',
      '::1',
      ...(parsed.API_ALLOWED_HOSTS ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter((h) => h.length > 0),
    ],
    allowedOrigins: [`http://localhost:${parsed.WEB_PORT}`, `http://127.0.0.1:${parsed.WEB_PORT}`],
    webPort: parsed.WEB_PORT,
    rateLimitMax: parsed.RATE_LIMIT_MAX,
    cloneDir,
    secretsPath: join(homedir(), '.devdigest', 'secrets.json'),
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL ?? (parsed.NODE_ENV === 'test' ? 'silent' : 'info'),
    webOrigin: `http://localhost:${parsed.WEB_PORT}`,
    embeddingsEnabled: parsed.EMBEDDINGS_ENABLED === 'true',
    repoIntelEnabled: parsed.REPO_INTEL_ENABLED !== 'false',
    projectContextRoots: parsed.PROJECT_CONTEXT_ROOTS,
    agentRunnerDistDir,
  };
}
