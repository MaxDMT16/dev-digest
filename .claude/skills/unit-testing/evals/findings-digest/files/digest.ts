import { z } from 'zod';
import type { LLMProvider } from '@devdigest/shared';

export interface Finding {
  id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  title: string;
  file: string;
}

export const DigestSchema = z.object({
  headline: z.string().min(1),
  risk: z.enum(['low', 'medium', 'high']),
});

export interface Digest {
  headline: string;
  risk: 'low' | 'medium' | 'high';
  costUsd: number;
}

export async function buildDigest(
  provider: LLMProvider,
  model: string,
  findings: Finding[],
): Promise<Digest> {
  if (findings.length === 0) {
    return { headline: 'No findings', risk: 'low', costUsd: 0 };
  }

  const top = [...findings]
    .sort((a, b) => rank(a.severity) - rank(b.severity))
    .slice(0, 5);

  const result = await provider.completeStructured({
    model,
    schemaName: 'FindingsDigest',
    schema: DigestSchema,
    temperature: 0,
    messages: [
      { role: 'system', content: 'Summarize pull request findings for a busy reviewer.' },
      {
        role: 'user',
        content: top.map((f) => `[${f.severity}] ${f.file}: ${f.title}`).join('\n'),
      },
    ],
  });

  const hasCritical = findings.some((f) => f.severity === 'CRITICAL');
  const risk = hasCritical && result.data.risk === 'low' ? 'medium' : result.data.risk;

  return { headline: result.data.headline, risk, costUsd: result.costUsd };
}

function rank(s: Finding['severity']): number {
  return s === 'CRITICAL' ? 0 : s === 'WARNING' ? 1 : 2;
}
