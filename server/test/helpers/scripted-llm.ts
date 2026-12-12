import type {
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  ModelInfo,
  Review,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';

/** Fake provider whose reply to each structured call is scripted (Review | Error | 'hang'). */
export interface RecordedCall {
  maxRetries: number | undefined;
  messages: StructuredRequest<unknown>['messages'];
}

export class ScriptedLLMProvider implements LLMProvider {
  readonly id: 'openai' | 'anthropic' | 'openrouter';
  readonly calls: RecordedCall[] = [];
  costUsd: number | null | ((callIndex: number) => number | null);

  constructor(
    private readonly scriptFn: (req: StructuredRequest<unknown>, callIndex: number) => Review | Error | 'hang',
    opts: { id?: 'openai' | 'anthropic' | 'openrouter'; costUsd?: number | null | ((callIndex: number) => number | null) } = {},
  ) {
    this.id = opts.id ?? 'openrouter';
    this.costUsd = opts.costUsd === undefined ? 0.001 : opts.costUsd;
  }

  async listModels(): Promise<ModelInfo[]> {
    return [];
  }

  async complete(_req: CompletionRequest): Promise<CompletionResult> {
    throw new Error('ScriptedLLMProvider.complete is not scripted');
  }

  async embed(_texts: string[]): Promise<number[][]> {
    return [];
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const index = this.calls.length;
    this.calls.push({ maxRetries: req.maxRetries, messages: req.messages });
    const out = this.scriptFn(req as StructuredRequest<unknown>, index);
    if (out === 'hang') return new Promise<never>(() => {});
    if (out instanceof Error) throw out;
    return {
      data: out as unknown as T,
      model: req.model,
      tokensIn: 10,
      tokensOut: 5,
      costUsd: typeof this.costUsd === 'function' ? this.costUsd(index) : this.costUsd,
      raw: JSON.stringify(out),
      attempts: 1,
    };
  }
}
