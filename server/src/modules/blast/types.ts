import type { BlastRadius } from '@devdigest/shared';
import type { BlastLogger } from './service.js';

/** Port other modules and the Container use to read a PR's blast radius; `BlastService` satisfies it. */
export interface BlastReader {
  get(workspaceId: string, prId: string, log?: BlastLogger): Promise<BlastRadius>;
}
