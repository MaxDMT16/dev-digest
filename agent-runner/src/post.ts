import type { Review, UnifiedDiff, GitHubReviewPayload, CiFailOn } from '@devdigest/shared';
import { toReviewPayload, scanSecrets } from '@devdigest/reviewer-core';
import type { CiPostAs } from '@devdigest/shared';
import { CredentialError } from './artifact.js';
import type { PrContext } from './context.js';
import { postGithubReview, postPrComment, type FetchLike } from './github.js';

/**
 * Deterministic payload from the GROUNDED review: the event is derived from
 * severities and `ci_fail_on` (REQUEST_CHANGES when the gate trips, COMMENT
 * otherwise, APPROVE with no findings), never from the model's verdict.
 */
export function buildPayload(
  review: Review,
  opts: { failOn: CiFailOn; diff: UnifiedDiff; title: string },
): GitHubReviewPayload {
  return toReviewPayload(review, opts);
}

/**
 * AC-96: the body (and every inline comment) must not reproduce a credential.
 * A hit is a hard failure; the message carries kinds and body positions only.
 */
export function assertPayloadHasNoCredentials(payload: GitHubReviewPayload): void {
  const hits: string[] = [];
  for (const m of scanSecrets(payload.body, { mode: 'full' })) hits.push(`body:${m.line} (${m.kind})`);
  (payload.comments ?? []).forEach((c, i) => {
    for (const m of scanSecrets(c.body, { mode: 'full' })) hits.push(`comments[${i}]:${m.line} (${m.kind})`);
  });
  if (hits.length > 0) {
    throw new CredentialError(`Credential-shaped value in the review text at: ${hits.join(', ')}`);
  }
}

/** Publish per `post_as` (AC-62, AC-63, AC-64): `none` makes zero GitHub writes. */
export async function publish(
  postAs: CiPostAs,
  ctx: Pick<PrContext, 'owner' | 'repo' | 'prNumber'>,
  token: string,
  payload: GitHubReviewPayload,
  fetchImpl: FetchLike,
): Promise<void> {
  if (postAs === 'github_review') await postGithubReview(ctx, token, payload, fetchImpl);
  else if (postAs === 'pr_comment') await postPrComment(ctx, token, payload.body, fetchImpl);
}
