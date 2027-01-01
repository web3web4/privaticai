/**
 * The sidecar lifecycle against a real child process. The venv is a temporary
 * folder whose `python` is this Node binary and whose `server.py` is a small
 * fake of the sidecar, so no engine has to be installed.
 */
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalVoweller } from '../src/vision/tashkeelEngines.js';
import { createSidecarVoweller } from '../src/vision/tashkeelSidecar.js';

const PLAIN = 'على المكتب كوب أحمر';
const VOWELED = 'عَلَى الْمَكْتَبِ كُوبٌ أَحْمَرُ';

const FAKE_SERVER = `
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const file = (name) => path.join(__dirname, name);
const mode = fs.readFileSync(file('mode'), 'utf8');
fs.appendFileSync(file('pids'), process.pid + '\\n');
fs.writeFileSync(file('argv'), process.argv.slice(2).join(' '));
if (mode === 'crash') {
  console.error('ModuleNotFoundError: numpy');
  process.exit(1);
}
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
const server = http.createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    fs.appendFileSync(file('requests'), body + '\\n');
    if (mode === 'slow') return;
    if (mode === 'error') response.statusCode = 500;
    const text = mode === 'rewrite' ? 'شَيْءٌ آخَرُ' : '${VOWELED}';
    response.end(JSON.stringify({ text }));
  });
});
if (mode !== 'mute') {
  server.listen(0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port;
    console.log(JSON.stringify({ url }));
  });
}
`;

let venv = '';
let voweller: LocalVoweller;

const script = (name: string): string => join(venv, 'tashkeel', name);

const lines = async (name: string): Promise<string[]> =>
  (await readFile(script(name), 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean);

const alive = (pid: string): boolean => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

async function install(mode: string): Promise<void> {
  await mkdir(join(venv, 'bin'), { recursive: true });
  await mkdir(script('catt-eo'), { recursive: true });
  await symlink(process.execPath, join(venv, 'bin', 'python'));
  await writeFile(script('server.py'), FAKE_SERVER);
  await writeFile(script('mode'), mode);
  await writeFile(script('catt-eo/encoder.onnx'), '');
  await writeFile(script('catt-eo/decoder.onnx'), '');
}

describe.skipIf(process.platform === 'win32')('tashkeel sidecar', () => {
  beforeEach(async () => {
    venv = await mkdtemp(join(tmpdir(), 'privatic-sidecar-'));
    vi.stubEnv('PRIVATIC_TASHKEEL_VENV', venv);
    voweller = createSidecarVoweller('catt', {
      startMs: 5_000,
      requestMs: 500,
    });
  });

  afterEach(async () => {
    await voweller.close();
    vi.unstubAllEnvs();
    await rm(venv, { recursive: true, force: true });
  });

  it('reports a machine without the engine and starts nothing', async () => {
    expect(await voweller.warm()).toBe(false);
    expect(await voweller.vowel(PLAIN)).toEqual({ outcome: 'not-installed' });
    const status = voweller.status();
    expect(status).toMatchObject({ installed: false, failed: false });
    expect(status.detail).toContain('pnpm tashkeel:setup');
  });

  it('starts no process before it is warmed', async () => {
    await install('ok');
    expect(voweller.status().installed).toBe(true);
    expect(await voweller.vowel(PLAIN)).toEqual({ outcome: 'not-ready' });
    expect(await lines('pids')).toEqual([]);
  });

  it('vowels through one process and stops it on close', async () => {
    await install('ok');
    expect(await Promise.all([voweller.warm(), voweller.warm()])).toEqual([
      true,
      true,
    ]);
    expect(await voweller.vowel(PLAIN)).toEqual({
      outcome: 'contributed',
      text: VOWELED,
    });
    expect(await lines('requests')).toEqual([JSON.stringify({ text: PLAIN })]);
    expect(await readFile(script('argv'), 'utf8')).toBe(
      'serve --engine catt --exit-with-parent',
    );
    const pids = await lines('pids');
    expect(pids).toHaveLength(1);
    await voweller.close();
    expect(alive(pids[0]!)).toBe(false);
    expect(voweller.status().ready).toBe(false);
  });

  it('is started again by the next caption after a close', async () => {
    await install('ok');
    await voweller.warm();
    await voweller.close();
    expect(await voweller.vowel(PLAIN)).toEqual({ outcome: 'loading' });
    await voweller.warm();
    expect(await voweller.vowel(PLAIN)).toEqual({
      outcome: 'contributed',
      text: VOWELED,
    });
  });

  it.each(['rewrite', 'error'])('refuses an answer: %s', async (mode) => {
    await install(mode);
    await voweller.warm();
    expect(await voweller.vowel(PLAIN)).toEqual({
      outcome: mode === 'rewrite' ? 'rejected' : 'request-failed',
    });
  });

  it('gives up on a slow answer and does not queue another behind it', async () => {
    await install('slow');
    await voweller.warm();
    expect(await voweller.vowel(PLAIN)).toEqual({ outcome: 'timed-out' });
    expect(await voweller.vowel(PLAIN)).toEqual({ outcome: 'busy' });
    expect(await lines('requests')).toHaveLength(1);
  });

  it('says why a process that died while starting is unavailable', async () => {
    await install('crash');
    expect(await voweller.warm()).toBe(false);
    expect(voweller.status()).toMatchObject({
      failed: true,
      detail: 'ModuleNotFoundError: numpy',
    });
    // A broken install is not retried by every caption.
    expect(await voweller.vowel(PLAIN)).toEqual({ outcome: 'load-failed' });
    expect(await lines('pids')).toHaveLength(1);
  });

  it('kills a process that never reports an address', async () => {
    await install('mute');
    const slow = createSidecarVoweller('catt', {
      startMs: 1_000,
      requestMs: 500,
    });
    expect(await slow.warm()).toBe(false);
    expect(slow.status().failed).toBe(true);
    const [pid] = await lines('pids');
    expect(alive(pid!)).toBe(false);
  });
});
