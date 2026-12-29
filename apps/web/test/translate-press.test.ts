/**
 * The phone page's two rules that a browser cannot be trusted to reveal.
 *
 * A forced vision pass has no id: `/api/describe` answers before the model has
 * run, and the sentence arrives later over the same stream that carries the
 * standing loop. So `read-press.ts` is the only thing deciding which caption is
 * a given press's answer, and the case it exists for — a reading the engine
 * filed away as a repeat, which emits no event at all — cannot be provoked
 * reliably by hand. Both rules are pure, so they are tested here directly.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  READ_WAIT_MS,
  readAccepts,
  readEnd,
  readStopLine,
  readWait,
} from '../src/components/read-press.js';
import {
  languageDirections,
  lineOrder,
  speakerLabel,
  turnLines,
} from '../src/components/labels.js';
import type { ConversationTurn } from '@web3web4/privatic-core/types';
import type { CaptionDto, SilentDto } from '../src/shared/protocol';

const PRESS_AT = 1_000_000;

function caption(over: Partial<CaptionDto> = {}): CaptionDto {
  return {
    text: 'A bus stop, with a timetable.',
    mode: 'read',
    frameSeq: 8,
    capturedAt: 0,
    spokenAt: 0,
    latencyMs: 4_000,
    steps: [],
    model: 'qwen3-vl:2b-instruct',
    priority: 'normal',
    ...over,
  };
}

function silent(over: Partial<SilentDto> = {}): SilentDto {
  return {
    mode: 'read',
    frameSeq: 8,
    reason: 'no-result',
    latencyMs: 3_000,
    ...over,
  };
}

describe('a read press', () => {
  const press = () => readWait(7, caption({ frameSeq: 7 }), PRESS_AT);

  it('remembers the frame count and the sentence already on screen', () => {
    const wait = press();
    expect(wait.frame).toBe(7);
    expect(wait.shown).toBe('A bus stop, with a timetable.');
    expect(wait.at).toBe(PRESS_AT);
  });

  it('remembers no sentence where the screen is blank', () => {
    expect(readWait(0, null, PRESS_AT).shown).toBeNull();
    expect(readWait(0, caption({ text: '   ' }), PRESS_AT).shown).toBeNull();
  });

  it("takes no other mode's sentence as its answer", () => {
    const wait = press();
    expect(readAccepts(wait, null)).toBe(false);
    expect(readAccepts(wait, caption({ mode: 'guide', frameSeq: 99 }))).toBe(
      false,
    );
  });

  it('takes no empty sentence as its answer', () => {
    expect(readAccepts(press(), caption({ text: '  ', frameSeq: 99 }))).toBe(
      false,
    );
  });

  it('takes a read sentence from a frame analysed after the press', () => {
    expect(readAccepts(press(), caption({ frameSeq: 8 }))).toBe(true);
  });

  it('rejects the sentence that was already on screen when it pressed', () => {
    const wait = press();
    expect(readAccepts(wait, caption({ frameSeq: 7 }))).toBe(false);
  });

  it('takes a different sentence for the frame it pressed on', () => {
    // A forced pass reads the frame the engine had already reached, so the
    // frame count can stand still while the words change.
    const wait = readWait(
      7,
      caption({ frameSeq: 7, text: 'Old sentence.' }),
      PRESS_AT,
    );
    expect(
      readAccepts(wait, caption({ frameSeq: 7, text: 'New sentence.' })),
    ).toBe(true);
  });

  it('takes the first sentence it has ever seen when it pressed before any frame', () => {
    const wait = readWait(null, null, PRESS_AT);
    expect(readAccepts(wait, caption({ frameSeq: 1 }))).toBe(true);
  });

  it('ends as answered when such a sentence is on screen', () => {
    const wait = press();
    expect(
      readEnd({
        wait,
        camera: true,
        caption: caption({ frameSeq: 8 }),
        silent: null,
        at: PRESS_AT + 1_000,
      }),
    ).toBe('answered');
  });

  it('says which kind of nothing the engine answered with', () => {
    const wait = press();
    const args = { wait, camera: true, caption: null, at: PRESS_AT + 5_000 };
    expect(readEnd({ ...args, silent: silent() })).toBe('no-result');
    expect(readEnd({ ...args, silent: silent({ reason: 'empty' }) })).toBe(
      'unusable',
    );
  });

  it('waits while the deadline has not passed', () => {
    expect(
      readEnd({
        wait: press(),
        camera: true,
        caption: null,
        silent: null,
        at: PRESS_AT + READ_WAIT_MS - 1,
      }),
    ).toBe('waiting');
  });

  it('gives up when nothing at all arrived', () => {
    // The engine swallows a repeat of the sentence already on screen and emits
    // no event of any kind, so only the clock can end this press.
    expect(
      readEnd({
        wait: press(),
        camera: true,
        caption: null,
        silent: null,
        at: PRESS_AT + READ_WAIT_MS,
      }),
    ).toBe('quiet');
  });

  it('has no patience to lose when there is no camera to look with', () => {
    const args = { caption: null, silent: null, at: PRESS_AT };
    expect(readEnd({ wait: press(), camera: false, ...args })).toBe(
      'no-camera',
    );
    expect(readEnd({ wait: null, camera: false, ...args })).toBe('no-camera');
  });
});

describe('the line for a press that brought no sentence', () => {
  it('names the source that has nothing to read, and nothing else', () => {
    expect(readStopLine('no-camera', 'demo')).toContain('demo');
    expect(readStopLine('no-camera', 'file')).toContain('saved');
    expect(readStopLine('no-camera', null)).toContain('No camera');
    // The page puts its own link beside the line, so the line stays plain text.
    for (const kind of ['demo', 'file', null] as const) {
      expect(readStopLine('no-camera', kind)).not.toMatch(/[*<]/);
    }
  });

  it('tells the person what to change, not that the model failed', () => {
    expect(readStopLine('unusable', 'webcam')).toMatch(/closer|again/i);
    expect(readStopLine('no-result', 'webcam')).toMatch(/far|small|blur/i);
    expect(readStopLine('quiet', 'webcam')).toMatch(/again/i);
    expect(readStopLine('answered', 'webcam')).toBe('');
    expect(readStopLine('waiting', 'webcam')).toBe('');
  });
});

describe('who spoke', () => {
  it('calls the person holding the phone "You" and the other one "They"', () => {
    expect(speakerLabel('ar', 'ar')).toBe('You');
    expect(speakerLabel('en', 'ar')).toBe('They');
  });

  it('says "Someone" until the page knows which language is yours', () => {
    expect(speakerLabel('ar', undefined)).toBe('Someone');
  });
});

describe('the reading order of an exchange', () => {
  const directions = languageDirections([
    { code: 'ar', rtl: true },
    { code: 'en', rtl: false },
  ]);
  const turn = (over: Partial<ConversationTurn> = {}): ConversationTurn => ({
    seq: 1,
    saidAt: 1_700_000_000_000,
    speaker: 'me',
    text: 'أين الباب؟',
    translation: 'Where is the door?',
    heard: 'ar',
    answer: 'en',
    latencyMs: 900,
    steps: [],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'gemma4:e4b',
    speak: true,
    outcome: 'ok',
    via: 'voice',
    ...over,
  });
  const order = (
    over: Partial<ConversationTurn>,
    my: string | undefined,
    farFirst: boolean,
  ) =>
    lineOrder(turnLines(turn(over), directions), my, farFirst).map(
      (l) => l.language,
    );

  it("leads with the other person's sentence, whichever side spoke", () => {
    // I spoke Arabic; the answer in English is what the other person reads out.
    expect(order({ heard: 'ar', answer: 'en' }, 'ar', true)).toEqual([
      'en',
      'ar',
    ]);
    // The other person spoke first, so their line is the one that was said.
    expect(order({ heard: 'en', answer: 'ar' }, 'ar', true)).toEqual([
      'en',
      'ar',
    ]);
  });

  it('keeps the order they happened in for a transcript, and when the page does not know my language', () => {
    expect(order({ heard: 'ar', answer: 'en' }, 'ar', false)).toEqual([
      'ar',
      'en',
    ]);
    expect(order({ heard: 'ar', answer: 'en' }, undefined, true)).toEqual([
      'ar',
      'en',
    ]);
  });

  it('has nothing to reorder when only one line came back', () => {
    expect(order({ heard: 'ar', translation: null }, 'ar', true)).toEqual([
      'ar',
    ]);
    expect(order({ heard: 'en', translation: null }, 'ar', true)).toEqual([
      'en',
    ]);
  });
});

describe('the phone page', () => {
  const source = readFileSync('src/components/boards/translate.tsx', 'utf8');

  it('reads the live pair from stats, never from the startup snapshot', () => {
    // `state.settings.*` is what the server booted with, so a page that shows
    // it keeps showing the old pair after the pair is changed.
    expect(source).toContain('hud.runtime');
    expect(source).not.toMatch(/state\??\.settings/);
  });

  it('asks for one reading without touching the standing mode', () => {
    expect(source).toContain("describeNow('read')");
    expect(source).not.toMatch(/setMode\(['"]read/);
  });

  it('never speaks a sentence of its own', () => {
    // Speech belongs to the caption and turn paths; a page that calls
    // `speechSynthesis` directly has found a way to say something unverified.
    expect(source).not.toMatch(/speechSynthesis|speakCaption|turnSpeech/);
  });
});
