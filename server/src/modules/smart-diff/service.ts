import type { SmartDiff } from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import type { FindingAnchor, SmartDiffInputFile } from './helpers.js';
import { buildSmartDiff } from './helpers.js';

/** Narrow data port; `SmartDiffRepository` satisfies it. No LLM/GitHub/Container here. */
export interface SmartDiffStore {
  pullInWorkspace(workspaceId: string, prId: string): Promise<boolean>;
  listFiles(prId: string): Promise<SmartDiffInputFile[]>;
  openFindingAnchors(prId: string): Promise<FindingAnchor[]>;
}

export class SmartDiffService {
  private store: SmartDiffStore;
  constructor(deps: { store: SmartDiffStore }) {
    this.store = deps.store;
  }

  async get(workspaceId: string, prId: string): Promise<SmartDiff> {
    if (!(await this.store.pullInWorkspace(workspaceId, prId))) {
      throw new NotFoundError('Pull request not found');
    }
    const [files, anchors] = await Promise.all([
      this.store.listFiles(prId),
      this.store.openFindingAnchors(prId),
    ]);
    return buildSmartDiff(files, anchors);
  }
}
