/**
 * Fixed rule appended to the agent's system prompt in CI (AC-96). The posted
 * review is public to everyone who can read the PR, so a finding about a leaked
 * credential must point at the place, never reproduce the value. Trusted text:
 * it comes from the runner, not from the PR.
 */
export const CI_SYSTEM_RULE =
  'CI output rule: your findings are posted publicly on the pull request. ' +
  'When a finding concerns a credential, secret, token or key, refer to it only by file and line ' +
  '(for example `config.ts:12`). Never quote, repeat, partially reproduce or encode the credential value ' +
  'in any title, rationale or suggestion.';

export function withCiRule(systemPrompt: string): string {
  return `${systemPrompt}\n\n${CI_SYSTEM_RULE}`;
}
