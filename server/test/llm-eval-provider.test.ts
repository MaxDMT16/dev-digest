import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { Container } from '../src/platform/container.js';
import { MockSecretsProvider, MockLLMProvider } from '../src/adapters/mocks.js';
import { OpenAIProvider } from '../src/adapters/llm/openai.js';
import { AnthropicProvider } from '../src/adapters/llm/anthropic.js';
import { ConfigError } from '../src/platform/errors.js';
import type { AppConfig } from '../src/platform/config.js';
import type { Db } from '../src/db/client.js';

function make(secrets: Record<string, string>, overrides = {}) {
  return new Container({} as AppConfig, {} as Db, {
    secrets: new MockSecretsProvider(secrets),
    ...overrides,
  });
}

describe('Container.llmForEval', () => {
  it('builds a new provider on every call (never cached)', async () => {
    const c = make({ OPENAI_API_KEY: 'k' });
    const a = await c.llmForEval('openai');
    const b = await c.llmForEval('openai');
    // expected: two distinct instances
    expect(a).not.toBe(b);
  });

  it('returns the override when set', async () => {
    const mock = new MockLLMProvider();
    const c = make({}, { llm: { anthropic: mock } });
    // expected: the injected provider, no key lookup
    expect(await c.llmForEval('anthropic')).toBe(mock);
  });

  it.each(['openai', 'anthropic', 'openrouter'] as const)(
    'throws ConfigError when the %s key is missing',
    async (id) => {
      const c = make({});
      // expected: ConfigError
      await expect(c.llmForEval(id)).rejects.toBeInstanceOf(ConfigError);
    },
  );
});

const req = {
  model: 'm',
  schemaName: 'X',
  schema: z.object({ a: z.string() }),
  messages: [{ role: 'user' as const, content: 'hi' }],
};

describe('retries: 0', () => {
  it('OpenAIProvider propagates a 5xx after exactly one call', async () => {
    const p = new OpenAIProvider('k', { sdkMaxRetries: 0, retries: 0, timeoutMs: 1000 });
    const create = vi.fn().mockRejectedValue(Object.assign(new Error('boom'), { status: 503 }));
    (p as unknown as { client: unknown }).client = { chat: { completions: { create } } };
    // expected: rejects, create called once
    await expect(p.completeStructured(req)).rejects.toThrow('boom');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('AnthropicProvider propagates a 5xx after exactly one call', async () => {
    const p = new AnthropicProvider('k', { sdkMaxRetries: 0, retries: 0, timeoutMs: 1000 });
    const create = vi.fn().mockRejectedValue(Object.assign(new Error('boom'), { status: 503 }));
    (p as unknown as { client: unknown }).client = { messages: { create } };
    await expect(p.completeStructured(req)).rejects.toThrow('boom');
    expect(create).toHaveBeenCalledTimes(1);
  });
});
