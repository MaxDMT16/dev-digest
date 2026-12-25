export interface PrBodyInput {
  agentName: string;
  slug: string;
  files: string[];
}

/** PR description (AC-47): what is added, and the one secret the repo must define. */
export function buildPrBody(i: PrBodyInput): string {
  const name = i.agentName.replace(/[\r\n`]+/g, ' ').slice(0, 80);
  return [
    `Adds the DevDigest review agent "${name}" (\`${i.slug}\`) to this repository's pull request checks.`,
    '',
    '### Before merging',
    'Add a repository secret named `OPENROUTER_API_KEY` (Settings > Secrets and variables > Actions).',
    'Without it the review job fails on every pull request.',
    '',
    '### Files',
    ...i.files.map((f) => `- \`${f}\``),
    '',
    'The workflow only starts reviewing once this PR is merged; fork pull requests are skipped.',
  ].join('\n');
}
