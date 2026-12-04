#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { HttpDevDigestApi } from './adapters/http-devdigest-api.js';
import { createStderrLogger } from './adapters/stderr-logger.js';
import { systemClock } from './adapters/system-clock.js';
import { ConfigError, loadConfig } from './config.js';
import { createMcpServer } from './mcp/server.js';

/**
 * Composition root: config -> adapter -> MCP server -> stdio.
 * stdout carries MCP frames only; everything else goes to stderr.
 */
function main(): void {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    process.stderr.write(`devdigest-mcp: ${err instanceof ConfigError ? err.message : String(err)}\n`);
    process.exit(1);
  }

  const log = createStderrLogger(config.logLevel);
  for (const w of config.warnings) log.warn(w);
  const api = new HttpDevDigestApi({ baseUrl: config.apiUrl, log });
  const deps = { api, log, clock: systemClock, pollMs: config.pollMs };

  const handle = serveStdio(() => createMcpServer(deps), {
    onerror: (err) => log.error('transport error', { error: err.message }),
  });
  log.info('devdigest-mcp started', { apiUrl: config.apiUrl });

  let stopping = false;
  const shutdown = (reason: string): void => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down', { reason });
    const force = setTimeout(() => process.exit(0), 2000);
    force.unref();
    handle.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.stdin.on('end', () => shutdown('stdin closed'));
  process.stdin.on('close', () => shutdown('stdin closed'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
