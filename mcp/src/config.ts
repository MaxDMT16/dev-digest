import { DEFAULT_API_URL, LOG_LEVELS, POLL_MS_DEFAULT, POLL_MS_MIN, type LogLevel } from './constants.js';

/** The ONLY module that reads `process.env` (enforced by `npm run check:boundaries`). */

export interface Config {
  /** API base URL without trailing slash. */
  apiUrl: string;
  logLevel: LogLevel;
  pollMs: number;
  /** Non-fatal findings to log at startup. */
  warnings: string[];
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Parses env into a Config. Throws `ConfigError` on unusable values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const warnings: string[] = [];

  const rawUrl = (env['DEVDIGEST_API_URL'] ?? '').trim() || DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError(`DEVDIGEST_API_URL is not a valid URL: ${rawUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError(`DEVDIGEST_API_URL must be http or https, got ${url.protocol}`);
  }
  if (!LOOPBACK.has(url.hostname)) {
    warnings.push(
      `DEVDIGEST_API_URL host '${url.hostname}' is not loopback: the DevDigest API is unauthenticated and meant for local use only.`,
    );
  }
  const apiUrl = rawUrl.replace(/\/+$/, '');

  const rawLevel = (env['DEVDIGEST_MCP_LOG_LEVEL'] ?? '').trim().toLowerCase();
  const found = LOG_LEVELS.find((l) => l === rawLevel);
  let logLevel: LogLevel = 'info';
  if (found) logLevel = found;
  else if (rawLevel) warnings.push(`DEVDIGEST_MCP_LOG_LEVEL '${rawLevel}' is not one of ${LOG_LEVELS.join('|')}; using info.`);

  let pollMs = POLL_MS_DEFAULT;
  const rawPoll = (env['DEVDIGEST_MCP_POLL_MS'] ?? '').trim();
  if (rawPoll) {
    const n = Number(rawPoll);
    if (Number.isFinite(n) && n > 0) pollMs = Math.max(POLL_MS_MIN, Math.floor(n));
    else warnings.push(`DEVDIGEST_MCP_POLL_MS '${rawPoll}' is not a positive number; using ${POLL_MS_DEFAULT}.`);
  }

  return { apiUrl, logLevel, pollMs, warnings };
}
