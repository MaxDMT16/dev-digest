import { describe, expect, it } from 'vitest';
import { ToolError } from '../src/domain/errors.js';
import { toCallToolResult, executeTool } from '../src/mcp/server.js';
import { getBlastRadius } from '../src/tools/get-blast-radius.js';
import { listAgents } from '../src/tools/list-agents.js';
import { TOOLS } from '../src/tools/index.js';
import { makeAgent } from './helpers/builders.js';
import { makeCtx } from './helpers/context.js';
import { FakeDevDigestApi } from './helpers/fake-api.js';

describe('registry', () => {
  it('has the 5 tools in the specified order', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      'list_agents',
      'run_agent_on_pr',
      'get_findings',
      'get_conventions',
      'get_blast_radius',
    ]);
  });
  it('descriptions stay under 4000 chars and readers are readOnly', () => {
    for (const t of TOOLS) expect(t.description.length).toBeLessThan(4000);
    expect(TOOLS.filter((t) => t.annotations.readOnlyHint).map((t) => t.name)).toEqual([
      'list_agents',
      'get_findings',
      'get_conventions',
      'get_blast_radius',
    ]);
  });
});

describe('list_agents', () => {
  const agents = [
    makeAgent({ id: 'a1', name: 'Security Reviewer', description: 'd'.repeat(500) }),
    makeAgent({ id: 'a2', name: 'Old', enabled: false }),
  ];

  it('lists all agents, truncating descriptions to 200 chars', async () => {
    const api = new FakeDevDigestApi({ agents });
    const out = await listAgents.run({}, makeCtx(api).ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const list = out.data['agents'] as { id: string; description: string; enabled: boolean }[];
    expect(list.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(list[0]?.description).toHaveLength(200);
    expect(typeof out.data['next']).toBe('string');
  });

  it('enabled_only hides disabled agents', async () => {
    const api = new FakeDevDigestApi({ agents });
    const out = await listAgents.run({ enabled_only: true }, makeCtx(api).ctx);
    expect(out.ok && (out.data['agents'] as unknown[]).length).toBe(1);
  });

  it('output validates against its outputSchema', async () => {
    const out = await listAgents.run({}, makeCtx(new FakeDevDigestApi({ agents })).ctx);
    expect(out.ok && listAgents.outputSchema.safeParse(out.data).success).toBe(true);
  });

  it('rejects unknown arguments (strict)', async () => {
    const out = await listAgents.run({ nope: 1 }, makeCtx(new FakeDevDigestApi()).ctx);
    expect(out.ok).toBe(false);
  });

  it('lets API ToolErrors propagate to the mapper, which returns one text line', async () => {
    const api = new FakeDevDigestApi().failWith('listAgents', new ToolError('api_unreachable', 'down.', 'Start it.'));
    const { ctx } = makeCtx(api);
    const res = await executeTool(listAgents, {}, ctx);
    expect(res.isError).toBe(true);
    expect(res.content).toEqual([{ type: 'text', text: 'down. Start it.' }]);
    expect(res.structuredContent).toBeUndefined();
  });

  it('turns unexpected exceptions into the generic internal message and logs them', async () => {
    const api = new FakeDevDigestApi().failWith('listAgents', new Error('secret detail'));
    const { ctx, logs } = makeCtx(api);
    const res = await executeTool(listAgents, {}, ctx);
    expect(res).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Internal MCP error; see server stderr.' }] });
    expect(logs.some((l) => l.level === 'error')).toBe(true);
  });

  it('success mapping: structuredContent equals the text JSON', async () => {
    const res = toCallToolResult({ ok: true, data: { a: 1 } });
    expect(res.structuredContent).toEqual({ a: 1 });
    expect(res.content).toEqual([{ type: 'text', text: '{"a":1}' }]);
    expect(res.isError).toBeUndefined();
  });
});

describe('get_blast_radius (stub)', () => {
  it('always fails with not_implemented and calls no API', async () => {
    const api = new FakeDevDigestApi();
    const out = await getBlastRadius.run({ repo: 'acme/payments-api', pr: 482 }, makeCtx(api).ctx);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.code).toBe('not_implemented');
    expect(out.error.message).toContain('get_findings');
    expect(api.calls).toHaveLength(0);
  });
  it('validates repo format', async () => {
    const out = await getBlastRadius.run({ repo: 'nope', pr: 1 }, makeCtx(new FakeDevDigestApi()).ctx);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('invalid_arguments');
  });
});
