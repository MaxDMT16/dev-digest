import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('uses defaults', () => {
    expect(loadConfig({})).toEqual({ apiUrl: 'http://127.0.0.1:3001', logLevel: 'info', pollMs: 3000, warnings: [] });
  });
  it('reads env, trims the trailing slash, clamps poll to the minimum', () => {
    const c = loadConfig({
      DEVDIGEST_API_URL: 'http://localhost:4000/',
      DEVDIGEST_MCP_LOG_LEVEL: 'DEBUG',
      DEVDIGEST_MCP_POLL_MS: '10',
    });
    expect(c).toMatchObject({ apiUrl: 'http://localhost:4000', logLevel: 'debug', pollMs: 250, warnings: [] });
  });
  it('rejects invalid or non-http URLs', () => {
    expect(() => loadConfig({ DEVDIGEST_API_URL: 'not a url' })).toThrow(ConfigError);
    expect(() => loadConfig({ DEVDIGEST_API_URL: 'ftp://127.0.0.1' })).toThrow(/http or https/);
  });
  it('warns on non-loopback hosts, bad log level and bad poll', () => {
    const c = loadConfig({
      DEVDIGEST_API_URL: 'https://devdigest.example.com',
      DEVDIGEST_MCP_LOG_LEVEL: 'loud',
      DEVDIGEST_MCP_POLL_MS: 'abc',
    });
    expect(c.warnings).toHaveLength(3);
    expect(c.logLevel).toBe('info');
    expect(c.pollMs).toBe(3000);
  });
});
