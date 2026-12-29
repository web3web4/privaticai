/**
 * What the terminal transcript is allowed to contain.
 *
 * The transcript is the text a screen reader reads back, so a rejected
 * mixed-script answer must never appear in it: those letters reaching the ear
 * is the exact failure the engine just prevented. The summary line is what the
 * transcript gets; the answer itself is for the person fixing the prompt, so it
 * goes to the debug log.
 */
import { describe, expect, it } from 'vitest';
import { getLogLevel, setLogLevel, setLogSink } from '@web3web4/privatic-core';
import type { AnalysisRecord, DiscardedInfo } from '@web3web4/privatic-core';
import { stripAnsi } from '../src/terminal.js';
import { Hud } from '../src/ui/hud.js';

const MIXED = 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ';
const PRUNED = 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ.';
const CLEAN = 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ وَالْبَابُ مَفْتُوحٌ';

function info(over: Partial<DiscardedInfo> = {}): DiscardedInfo {
  return {
    mode: 'guide',
    frameSeq: 12,
    raw: MIXED,
    outcome: 'pruned',
    spoken: PRUNED,
    repairMs: 120,
    ...over,
  };
}

interface Capture {
  hud: Hud;
  /** The characters the HUD wrote to the terminal. */
  transcript(): string;
  /** The log records it emitted, one per line, level first. */
  logs(): string;
  /** Both: everywhere a word can reach a person. */
  all(): string;
}

/**
 * Runs one test against a HUD whose terminal and log sink are captured.
 * `plain` runs it the way a piped session does, where every line goes through
 * the logger instead of the in-place status screen.
 */
function withHud<T>(
  opts: { plain?: boolean; level?: 'debug' | 'info' },
  run: (h: Capture) => T,
): T {
  const printed: string[] = [];
  const logged: string[] = [];
  const tty = process.stdout.isTTY;
  const write = process.stdout.write;
  const previousLevel = getLogLevel();
  const previousSink = setLogSink((r) =>
    logged.push(`${r.level} ${r.args.join(' ')}`),
  );
  setLogLevel(opts.level ?? 'info');
  Object.defineProperty(process.stdout, 'isTTY', {
    value: true,
    configurable: true,
  });
  process.stdout.write = ((chunk: string) => {
    printed.push(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    return run({
      hud: new Hud(opts.plain === true),
      transcript: () => printed.join(''),
      logs: () => logged.join('\n'),
      all: () => `${printed.join('')}\n${logged.join('\n')}`,
    });
  } finally {
    process.stdout.write = write;
    Object.defineProperty(process.stdout, 'isTTY', {
      value: tty,
      configurable: true,
    });
    setLogSink(previousSink);
    setLogLevel(previousLevel);
  }
}

describe('Hud.discarded', () => {
  it('reports the repair on the transcript, in words, without the sentence', () => {
    withHud({ level: 'debug' }, (h) => {
      h.hud.discarded(info());
      expect(h.transcript()).toContain('mixed-script answer (guide)');
      expect(h.transcript()).toContain('the mixed clause was dropped');
      expect(h.transcript()).not.toContain('沙发');
    });
  });

  it('names the outcome the listener is about to hear', () => {
    for (const [outcome, words] of [
      ['retried', 'a second answer replaced it'],
      ['pruned', 'the mixed clause was dropped'],
      ['rejected', 'nothing was spoken'],
    ] as const) {
      withHud({}, (h) => {
        h.hud.discarded(
          info({ outcome, spoken: outcome === 'rejected' ? null : PRUNED }),
        );
        expect(h.transcript()).toContain(words);
      });
    }
  });

  it('keeps the raw answer out of both surfaces until debug is switched on', () => {
    for (const plain of [false, true] as const) {
      withHud({ level: 'info', plain }, (h) => {
        h.hud.discarded(info({ outcome: 'rejected', spoken: null }));
        expect(h.all()).not.toContain(MIXED);
      });
    }
  });

  it('keeps it off the transcript even on the debug log, where the raw is allowed', () => {
    for (const plain of [false, true] as const) {
      withHud({ level: 'debug', plain }, (h) => {
        h.hud.discarded(info({ outcome: 'rejected', spoken: null }));
        expect(h.logs()).toContain(MIXED);
        expect(h.transcript()).not.toContain(MIXED);
      });
    }
  });

  it('gives the debug log both answers, which is what a fix needs', () => {
    withHud({ level: 'debug' }, (h) => {
      h.hud.discarded(info({ outcome: 'retried', spoken: CLEAN }));
      expect(h.logs()).toContain(`not spoken: ${MIXED}`);
      expect(h.logs()).toContain(CLEAN);
    });
  });

  it('writes nothing straight to the terminal in a plain run, where the log is the transcript', () => {
    withHud({ plain: true, level: 'debug' }, (h) => {
      h.hud.discarded(info());
      expect(h.transcript()).toBe('');
      expect(h.logs()).toContain('mixed-script answer (guide)');
    });
  });
});

describe('status line', () => {
  const running = {
    source: 'demo:kitchen',
    mode: 'guide',
    language: 'en',
    model: 'qwen3-vl:2b-instruct',
    frames: 12,
    descriptions: 3,
    lastLatencyMs: 1800,
    muted: false,
  } as const;

  it('says what is being recorded, so a missing file is visible without asking', () => {
    withHud({}, (h) => {
      h.hud.update({ ...running, recorded: 7 });
      expect(h.transcript()).toContain('rec 7');

      h.hud.update({ ...running, recorded: null });
      expect(h.transcript()).toContain('rec off');
    });
  });

  it('keeps every state a person cannot hear for themselves on one line', () => {
    withHud({}, (h) => {
      h.hud.update({ ...running, recorded: 0, muted: true });
      const line = stripAnsi(h.transcript());
      for (const part of [
        'guide',
        'en',
        'demo:kitchen',
        '12f',
        '3d',
        '1.8s',
        'muted',
        'rec 0',
      ]) {
        expect(line).toContain(part);
      }
    });
  });
});

describe('Hud.recorded', () => {
  /** One analysed frame, as the engine emits it. */
  function row(over: Partial<AnalysisRecord> = {}): AnalysisRecord {
    return {
      outcome: 'deduped',
      system: 'You describe scenes in one short sentence.',
      prompt: 'What is in front of me?',
      mode: 'guide',
      question: '',
      model: 'qwen3-vl:2b-instruct',
      language: 'en',
      source: 'demo:kitchen',
      frameSeq: 4,
      capturedAt: 1_700_000_000_000,
      latencyMs: 900,
      steps: [],
      text: '',
      error: '',
      spokenAt: 0,
      image: Buffer.from('jpeg-bytes'),
      ...over,
    };
  }

  it('names the repeat, which has no other line, and stays quiet about the ones already read out', () => {
    withHud({}, (h) => {
      h.hud.recorded(
        row({ outcome: 'description', text: 'A mug sits on the desk' }),
      );
      h.hud.recorded(row({ outcome: 'error', error: 'timeout' }));
      expect(h.all()).not.toContain('same as before');

      h.hud.recorded(row());
      expect(h.all()).toContain('same as before (guide 0.9s)');
    });
  });
});
