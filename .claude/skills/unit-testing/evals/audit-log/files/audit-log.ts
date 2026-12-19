import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  details?: Record<string, unknown>;
}

function logFile(): string {
  const dir = process.env.AUDIT_DIR;
  if (!dir) throw new Error('AUDIT_DIR is not set');
  mkdirSync(dir, { recursive: true });
  return path.join(dir, 'audit.log');
}

export function recordAudit(
  actor: string,
  action: string,
  details?: Record<string, unknown>,
): AuditEntry {
  const entry: AuditEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    actor,
    action,
    ...(details ? { details } : {}),
  };
  appendFileSync(logFile(), JSON.stringify(entry) + '\n');
  return entry;
}

export function readAudit(since?: Date): AuditEntry[] {
  const file = logFile();
  if (!existsSync(file)) return [];
  const entries = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AuditEntry);
  return since ? entries.filter((e) => new Date(e.at) >= since) : entries;
}
