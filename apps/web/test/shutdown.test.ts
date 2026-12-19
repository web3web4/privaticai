/**
 * The web host's signal handling. These tests assert on the real `process`
 * object, which also proves the listeners are not stacked by re-registration.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installShutdown, resetShutdown } from '../src/server/shutdown.js';

const close = vi.fn(async () => undefined);
vi.mock('../src/server/session.js', () => ({ getSession: () => ({ close }) }));

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/** Let the promise chain inside the handler run to completion. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  resetShutdown();
  close.mockReset();
  close.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const signal of SIGNALS) process.removeAllListeners(signal);
});

describe('installShutdown', () => {
  it('installs exactly one listener per signal, however often it is called', () => {
    const before = {
      SIGINT: process.listenerCount('SIGINT'),
      SIGTERM: process.listenerCount('SIGTERM'),
    };
    installShutdown();
    installShutdown(); // dev hot reload re-runs module init; listeners must not stack
    expect(process.listenerCount('SIGINT')).toBe(before.SIGINT + 1);
    expect(process.listenerCount('SIGTERM')).toBe(before.SIGTERM + 1);
  });

  it('releases the camera and exits when the server is asked to stop', async () => {
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never);

    installShutdown();
    process.emit('SIGINT');
    await flush();

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('still exits when releasing the camera fails', async () => {
    close.mockRejectedValueOnce(new Error('ffmpeg wedged'));
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never);

    installShutdown();
    process.emit('SIGTERM');
    await flush();

    expect(exit).toHaveBeenCalledWith(0);
  });
});
