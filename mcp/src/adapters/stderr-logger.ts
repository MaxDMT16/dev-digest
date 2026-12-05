import { LOG_LEVELS, type LogLevel } from '../constants.js';
import type { Logger } from '../ports/logger.js';

/** Logger that writes JSON lines to stderr (stdout is reserved for MCP). */
export function createStderrLogger(
  level: LogLevel,
  write: (line: string) => void = (line) => {
    process.stderr.write(line);
  },
): Logger {
  const threshold = LOG_LEVELS.indexOf(level);
  const emit = (lvl: LogLevel, msg: string, fields?: Record<string, unknown>): void => {
    if (LOG_LEVELS.indexOf(lvl) > threshold) return;
    write(`${JSON.stringify({ level: lvl, msg, ...fields, time: new Date().toISOString() })}\n`);
  };
  return {
    error: (m, f) => emit('error', m, f),
    warn: (m, f) => emit('warn', m, f),
    info: (m, f) => emit('info', m, f),
    debug: (m, f) => emit('debug', m, f),
  };
}
