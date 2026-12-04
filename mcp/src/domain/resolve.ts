import { MAX_LISTED_NAMES } from '../constants.js';
import { errors } from './errors.js';
import type { AgentInfo, PullRef, RepoRef } from './types.js';

/** Pure matching of human identifiers over arrays fetched through the port. */

/** `full_name` match, case-insensitive; an exact-case match wins. */
export function resolveRepo(repos: readonly RepoRef[], input: string): RepoRef {
  const exact = repos.find((r) => r.fullName === input);
  if (exact) return exact;
  const lower = input.toLowerCase();
  const found = repos.find((r) => r.fullName.toLowerCase() === lower);
  if (found) return found;
  throw errors.repoNotFound(
    input,
    repos.slice(0, MAX_LISTED_NAMES).map((r) => r.fullName),
  );
}

export function resolvePull(pulls: readonly PullRef[], repoFullName: string, number: number): PullRef {
  const found = pulls.find((p) => p.number === number);
  if (!found) throw errors.prNotFound(number, repoFullName);
  return found;
}

/** Id match first, else exact case-insensitive name; several name matches -> ambiguous. */
export function resolveAgent(agents: readonly AgentInfo[], input: string): AgentInfo {
  const byId = agents.find((a) => a.id === input);
  if (byId) return byId;
  const lower = input.trim().toLowerCase();
  const byName = agents.filter((a) => a.name.toLowerCase() === lower);
  if (byName.length === 1 && byName[0]) return byName[0];
  if (byName.length > 1) throw errors.agentAmbiguous(input, byName);
  throw errors.agentNotFound(
    input,
    agents.map((a) => a.name),
  );
}
