import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { launcherScript, runAction } from '../src/lib/actions';
import { CAPTIONS_MODEL, LAUNCHER, MODEL } from '../src/lib/catalog';
import { detectHardware } from '../src/lib/hardware';

const files = new Set<string>();

// Set before the catalog reads it.
const launchers = vi.hoisted(() => {
  const folder = `${process.env['TMPDIR'] ?? '/tmp'}/setup-launcher-${process.pid}`;
  process.env['SETUP_LAUNCHER_DIR'] = folder;
  return folder;
});

afterAll(() => rm(launchers, { recursive: true, force: true }));

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  existsSync: (path: string) => files.has(path),
}));

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFile: (
    _command: string,
    _args: string[],
    _options: object,
    done: (error: null, result: { stdout: string }) => void,
  ) => done(null, { stdout: '' }),
}));

const server = vi.fn<typeof fetch>();

beforeEach(() => {
  files.clear();
  server.mockReset();
  vi.stubGlobal('fetch', server);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('hardware detection', () => {
  it('reports a running Ollama and its model', async () => {
    server.mockImplementation(async () =>
      Response.json({ models: [{ name: MODEL }] }),
    );
    expect(await detectHardware()).toMatchObject({
      ollamaReachable: true,
      modelInstalled: true,
      captionsModelInstalled: false,
    });
    server.mockImplementation(async () =>
      Response.json({ models: [{ name: CAPTIONS_MODEL }] }),
    );
    expect(await detectHardware()).toMatchObject({
      modelInstalled: false,
      captionsModelInstalled: true,
    });
  });

  it('tells an installed, stopped Ollama from a missing one', async () => {
    server.mockRejectedValue(new Error('refused'));
    expect(await detectHardware()).toMatchObject({
      ollamaInstalled: false,
      ollamaReachable: false,
      brew: false,
    });
    files.add('/opt/homebrew/bin/brew').add('/opt/homebrew/bin/ollama');
    expect(await detectHardware()).toMatchObject({
      ollamaInstalled: true,
      ollamaReachable: false,
      brew: true,
    });
  });
});

describe('installing Ollama', () => {
  it('fails when the installed service never answers', async () => {
    files.add('/opt/homebrew/bin/brew');
    server.mockRejectedValue(new Error('refused'));
    vi.useFakeTimers();
    const outcome = runAction('install-ollama', () => undefined);
    await vi.runAllTimersAsync();
    expect(await outcome).toMatchObject({
      ok: false,
      detail: expect.stringMatching(/does not answer/),
    });
  });
});

describe('installing PrivaticEye', () => {
  it('writes a launcher once and never replaces it', async () => {
    expect(
      await runAction('install-privaticeye', () => undefined),
    ).toMatchObject({ ok: true });
    expect((await stat(LAUNCHER)).mode & 0o100).toBe(0o100);
    const script = await readFile(LAUNCHER, 'utf8');
    expect(script).toContain('pnpm --filter @web3web4/privatic-web start');

    await writeFile(LAUNCHER, 'mine');
    expect(
      await runAction('install-privaticeye', () => undefined),
    ).toMatchObject({ ok: false });
    expect(await readFile(LAUNCHER, 'utf8')).toBe('mine');
  });

  it('quotes a folder name that has a quote in it', () => {
    expect(launcherScript("/Users/o'neil/repo")).toContain(
      `cd '/Users/o'\\''neil/repo' || exit 1`,
    );
  });
});
