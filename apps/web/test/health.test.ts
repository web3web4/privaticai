/**
 * Health reporting for the browser.
 *
 * `checkEnvironment` spawns ffmpeg, so it is mocked: what needs proving here is
 * the translation, not the probes. Two things matter to a blind user and to
 * whoever hosts the server -- the panel must describe *the browser* (the thing
 * that speaks), and a warning must be a complete sentence when a screen reader
 * reads the list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { HealthReport } from '@web3web4/privatic-core';

const checkEnvironment = vi.fn();

// Partial: settings.ts imports PREFERRED_MODEL from the same module, and the
// real value is what the app uses in production.
vi.mock('@web3web4/privatic-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web3web4/privatic-core')>()),
  checkEnvironment: (...args: unknown[]) => checkEnvironment(...args),
}));

const { flattenHealth, getHealth, resetHealthCache } =
  await import('../src/server/health.js');
const { readSettings } = await import('../src/server/settings.js');

function report(overrides: Partial<HealthReport> = {}): HealthReport {
  return {
    checkedAt: 1_700_000_000_000,
    problems: 0,
    items: [
      { status: 'ok', group: 'runtime', text: 'Node v22.22.0' },
      {
        status: 'ok',
        group: 'vision',
        text: 'Ollama answered at http://127.0.0.1:11434',
      },
      { status: 'ok', group: 'speech', text: 'System voice ready: Samantha' },
    ],
    ...overrides,
  } as HealthReport;
}

const settings = readSettings({});

beforeEach(() => {
  checkEnvironment.mockReset();
  resetHealthCache();
});

afterEach(() => {
  vi.useRealTimers();
});

/* -------------------------------------------------------------- flattenHealth */

describe('flattenHealth', () => {
  it('drops core speech checks, which describe the server and not the browser', () => {
    const dto = flattenHealth(report(), false);
    expect(dto.items.map((i) => i.group)).toEqual(['runtime', 'vision']);
    expect(dto.items.some((i) => /Samantha/.test(i.text))).toBe(false);
  });

  it('adds notes that explain how speech works in this app', () => {
    const dto = flattenHealth(report(), false);
    expect(dto.notes.length).toBeGreaterThan(0);
    expect(dto.notes.join(' ')).toMatch(/browser/i);
    expect(dto.notes.join(' ')).toMatch(/PRIVATIC_SOURCE/);
  });

  it('is ok exactly when nothing was a problem', () => {
    expect(flattenHealth(report({ problems: 0 }), false).ok).toBe(true);
    expect(flattenHealth(report({ problems: 2 }), false).ok).toBe(false);
    expect(flattenHealth(report({ problems: 2 }), false).problems).toBe(2);
  });

  it('passes the timestamp and cached flag through for the panel header', () => {
    const dto = flattenHealth(report({ checkedAt: 1234 }), true);
    expect(dto.checkedAt).toBe(1234);
    expect(dto.cached).toBe(true);
  });

  it('joins a warning to its hint so a screen reader gets a full sentence', () => {
    const dto = flattenHealth(
      report({
        problems: 1,
        items: [
          {
            status: 'problem',
            group: 'vision',
            text: 'Ollama is not answering.',
            hint: 'Start it with `ollama serve`.',
          },
          {
            status: 'warn',
            group: 'ffmpeg',
            text: 'ffmpeg not found.',
            hint: 'Install it for camera capture.',
          },
          { status: 'ok', group: 'runtime', text: 'Node v22.22.0' },
        ],
      }),
      false,
    );
    expect(dto.warnings).toEqual([
      'Ollama is not answering. Start it with `ollama serve`.',
      'ffmpeg not found. Install it for camera capture.',
    ]);
  });

  it('keeps a hint-less warning as-is instead of appending " undefined"', () => {
    const dto = flattenHealth(
      report({
        problems: 1,
        items: [{ status: 'problem', group: 'model', text: 'Model missing.' }],
      }),
      false,
    );
    expect(dto.warnings).toEqual(['Model missing.']);
    expect(dto.warnings.join('')).not.toMatch(/undefined/);
  });

  it('lists no warnings when every check passed', () => {
    expect(flattenHealth(report(), false).warnings).toEqual([]);
  });

  it('never surfaces a speech warning, which would be about the wrong machine', () => {
    const dto = flattenHealth(
      report({
        problems: 1,
        items: [
          {
            status: 'problem',
            group: 'speech',
            text: 'No system voice.',
            hint: 'Install one.',
          },
          { status: 'ok', group: 'runtime', text: 'Node v22.22.0' },
        ],
      }),
      false,
    );
    expect(dto.warnings).toEqual([]);
  });
});

/* ------------------------------------------------------------------ getHealth */

describe('getHealth', () => {
  it('runs the probe without enumerating capture devices', async () => {
    checkEnvironment.mockResolvedValue(report());
    await getHealth(readSettings({ PRIVATIC_SOURCE: 'webcam' }));
    expect(checkEnvironment).toHaveBeenCalledTimes(1);
    const arg = checkEnvironment.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg.devices).toBe(false);
    expect(arg.ollamaUrl).toBe('http://127.0.0.1:11434');
    expect(typeof arg.model).toBe('string');
  });

  it('forwards the configured Ollama URL and model', async () => {
    checkEnvironment.mockResolvedValue(report());
    await getHealth(
      readSettings({
        OLLAMA_URL: 'http://gpu:11435/',
        OLLAMA_MODEL: 'llava:13b',
      }),
    );
    const arg = checkEnvironment.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg).toMatchObject({
      ollamaUrl: 'http://gpu:11435',
      model: 'llava:13b',
    });
  });

  it('reaches a protected endpoint with the configured credential', async () => {
    checkEnvironment.mockResolvedValue(report());
    const withToken = readSettings({
      OLLAMA_URL: 'https://gpu.lan:11434',
      PRIVATIC_TOKEN: 'Bearer secret-token',
    });
    const dto = await getHealth(withToken);
    const arg = checkEnvironment.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg).toMatchObject({
      ollamaUrl: 'https://gpu.lan:11434',
      authorization: 'Bearer secret-token',
    });
    // The panel is public: the credential goes in, nothing about it comes out.
    expect(JSON.stringify(dto)).not.toContain('secret-token');
  });

  it('serves a second caller from cache instead of spawning ffmpeg again', async () => {
    checkEnvironment.mockResolvedValue(report());
    const first = await getHealth(settings);
    const second = await getHealth(settings);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(checkEnvironment).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight run between concurrent callers', async () => {
    let resolve!: (r: HealthReport) => void;
    checkEnvironment.mockReturnValue(new Promise((r) => (resolve = r)));
    const both = Promise.all([getHealth(settings), getHealth(settings)]);
    resolve(report());
    const [a, b] = await both;
    expect(checkEnvironment).toHaveBeenCalledTimes(1);
    expect(a.items).toEqual(b.items);
  });

  it('re-runs once the cache window has passed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_700_000_000_000));
    checkEnvironment.mockResolvedValue(report());
    await getHealth(settings);
    vi.setSystemTime(Date.now() + 60_000);
    const later = await getHealth(settings);
    expect(later.cached).toBe(false);
    expect(checkEnvironment).toHaveBeenCalledTimes(2);
  });

  it('re-runs immediately when the user asks for a fresh check', async () => {
    checkEnvironment.mockResolvedValue(report());
    await getHealth(settings);
    const forced = await getHealth(settings, true);
    expect(forced.cached).toBe(false);
    expect(checkEnvironment).toHaveBeenCalledTimes(2);
  });

  it('turns a crashing probe into one readable problem, not a 500', async () => {
    checkEnvironment.mockRejectedValue(new Error('ffmpeg exploded'));
    const dto = await getHealth(settings);
    expect(dto.ok).toBe(false);
    expect(dto.problems).toBe(1);
    expect(dto.items).toHaveLength(1);
    expect(dto.items[0]!.status).toBe('problem');
    expect(dto.items[0]!.text).toContain('ffmpeg exploded');
  });

  it('stringifies a rejection that is not an Error', async () => {
    checkEnvironment.mockRejectedValue('plain string');
    const dto = await getHealth(settings);
    expect(dto.items[0]!.text).toContain('plain string');
  });

  it('does not cache a crash, so the next panel load retries', async () => {
    checkEnvironment.mockRejectedValueOnce(new Error('transient'));
    await getHealth(settings);
    checkEnvironment.mockResolvedValue(report());
    const next = await getHealth(settings);
    expect(next.ok).toBe(true);
    expect(checkEnvironment).toHaveBeenCalledTimes(2);
  });

  it('leaves the failure cached flag false on a crash', async () => {
    checkEnvironment.mockRejectedValue(new Error('boom'));
    expect((await getHealth(settings)).cached).toBe(false);
  });
});
