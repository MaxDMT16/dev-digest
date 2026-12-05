import type { SmartDiffRole } from '@devdigest/shared';

/** Display order of the five groups (always all five, in this order). */
export const SMART_DIFF_ROLE_ORDER: readonly SmartDiffRole[] = [
  'core',
  'tests',
  'wiring',
  'docs',
  'boilerplate',
];

/** Match order, first hit wins; `core` is the fallback when nothing matches. */
export const ROLE_MATCH_PRECEDENCE = ['boilerplate', 'tests', 'docs', 'wiring'] as const;
export type MatchedRole = (typeof ROLE_MATCH_PRECEDENCE)[number];

/** Above this many changed lines (additions + deletions) the PR is `too_big`. */
export const SMART_DIFF_TOO_BIG_LINES = 1000;

/**
 * Path patterns per role. Paths are author-controlled input: every regex is
 * anchored or substring-only, linear, and has no nested quantifiers.
 * `dir(...)` = a directory segment anywhere in the path, `file(...)` = a basename.
 */
const dir = (names: string) => new RegExp(`(^|/)(${names})/`);
const file = (names: string) => new RegExp(`(^|/)(${names})$`);

export const ROLE_PATTERNS: Record<MatchedRole, readonly RegExp[]> = {
  boilerplate: [
    file(
      'package-lock\\.json|npm-shrinkwrap\\.json|pnpm-lock\\.yaml|yarn\\.lock|bun\\.lockb?|Cargo\\.lock|Gemfile\\.lock|poetry\\.lock|composer\\.lock|Pipfile\\.lock|uv\\.lock|go\\.sum',
    ),
    dir('__snapshots__'),
    /\.snap$/,
    dir('dist|build|out|coverage|generated|__generated__|\\.next'),
    /\.(generated|gen)\.[^/]*$/,
    /\.min\.(js|css)$/,
    /\.pb\.go$/,
    /_pb2\.py$/,
    /(^|\/)migrations\/meta\//,
    /\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|woff2?|ttf|otf|eot|mp[34]|mov|wav|zip|gz|tgz|jar)$/i,
  ],
  tests: [
    dir('test|tests|__tests__|__mocks__|__fixtures__|fixtures|e2e|spec'),
    /\.(test|spec)\.[^/]*$/,
    /_test\.(go|py)$/,
    /(^|\/)test_[^/]*\.py$/,
  ],
  docs: [
    /\.(md|mdx|markdown|rst|adoc)$/,
    dir('docs|doc'),
    /(^|\/)(LICENSE|CHANGELOG|NOTICE|AUTHORS)[^/]*$/,
  ],
  wiring: [
    /(^|\/)index\.[cm]?[jt]sx?$/,
    file('__init__\\.py|mod\\.rs'),
    /\.d\.[cm]?ts$/,
    /(^|\/)config\.[cm]?[jt]s$/,
    dir('config'),
    /\.config\.[^/]*$/,
    /(^|\/)tsconfig[^/]*\.json$/,
    file('package\\.json|Dockerfile|Makefile|Procfile|\\.env\\.example|go\\.mod'),
    /\.(ya?ml|toml|ini)$/,
    /(^|\/)\.[^/]*rc(\.[^/]*)?$/,
    /(^|\/)Dockerfile\.[^/]*$/,
    dir('\\.github'),
    /(^|\/)requirements[^/]*\.txt$/,
  ],
};
