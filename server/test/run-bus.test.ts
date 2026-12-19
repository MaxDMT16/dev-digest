import { describe, expect, it } from 'vitest';
import { RunBus } from '../src/platform/sse.js';

describe('RunBus cancellation', () => {
  it('keeps the cancelled flag after complete()', () => {
    const bus = new RunBus();
    bus.cancel('run-a');
    // Expected: cancel is visible before and after completion.
    expect(bus.isCancelled('run-a')).toBe(true);
    bus.complete('run-a');
    expect(bus.isCancelled('run-a')).toBe(true);
    expect(bus.isComplete('run-a')).toBe(true);
  });

  it('never-cancelled runs stay not cancelled after complete()', () => {
    const bus = new RunBus();
    bus.complete('run-b');
    // Expected: no false positive.
    expect(bus.isCancelled('run-b')).toBe(false);
  });

  it('does not leak the flag to other runs', () => {
    const bus = new RunBus();
    bus.cancel('run-c');
    bus.complete('run-c');
    expect(bus.isCancelled('run-d')).toBe(false);
  });

  it('still replays buffered events to late subscribers after complete()', () => {
    const bus = new RunBus();
    bus.publish('run-e', 'info' as never, 'hello');
    bus.complete('run-e');
    const seen: string[] = [];
    bus.subscribe('run-e', (e) => seen.push(e.msg));
    // Expected: buffer replayed even though the run completed.
    expect(seen).toEqual(['hello']);
  });
});
