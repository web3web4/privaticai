/**
 * The strings the HUD derives from server data.
 *
 * Small, but they carry one bug that already happened once: the header showed
 * "<kind> (starting…)" while the engine was happily narrating, because the
 * source label was read from the one-shot `state` snapshot instead of the
 * `stats` that every event refreshes.
 */
import { describe, it, expect } from 'vitest';
import {
  clockTime,
  entryTime,
  fullTime,
  captionOutcomeLabel,
  gapReasonLabel,
  segmentOutcomeLabel,
  languageDirections,
  outcomeLabel,
  OUTCOME_OPTIONS,
  rowTextTag,
  shownNote,
  SOURCE_PENDING,
  sourceLabel,
  spokenTime,
  stepDoer,
  stepLabel,
  stepTimeLabel,
  stepVowellers,
  turnLines,
  turnOutcomeLabel,
  varietyDirections,
} from '../src/components/labels.js';
import type { ConversationTurn } from '@web3web4/privatic-core/types';
import type { StatsDto } from '../src/shared/protocol';

function stats(over: Partial<StatsDto> = {}): StatsDto {
  return {
    running: true,
    source: 'demo:synthetic',
    sourceError: null,
    analyses: 12,
    descriptions: 7,
    noResult: 0,
    empty: 0,
    lastLatencyMs: 210,
    modelFault: false,
    stored: 42,
    runtime: {
      sourceKind: 'demo',
      device: '',
      intervalSec: 4,
      model: 'qwen3-vl:2b-instruct',
      tashkeelModel: 'qwen3-vl:4b-instruct',
      tashkeelSelection: { engines: ['ichkil'], preferred: 'ichkil' },
      tashkeelEngines: {
        ichkil: {
          installed: false,
          ready: false,
          failed: false,
          loading: false,
          detail: '',
        },
        catt: {
          installed: false,
          ready: false,
          failed: false,
          loading: false,
          detail: '',
        },
        kuwain: {
          installed: false,
          ready: false,
          failed: false,
          loading: false,
          detail: '',
        },
      },
      speechEngine: { state: 'off', detail: '' },
      ollamaUrl: 'http://127.0.0.1:11434',
      hazardCheckEvery: 6,
      dedup: true,
      recording: true,
      tashkeel: true,
      historyLimit: 2000,
      speak: false,
      talk: {
        allowed: true,
        on: false,
        my: 'en',
        their: 'ar',
        speechModel: 'gemma4:e4b',
        textModel: 'gemma4:e4b',
        languageModel: '',
        modelCap: 3,
        speakTheirs: true,
      },
      session: {
        allowed: true,
        running: false,
        variety: 'en',
        channels: [{ id: 'en', variety: 'en', mode: 'source' }],
        segments: 0,
        captions: 0,
        dropped: 0,
        noise: 0,
        backlog: 0,
        lastError: null,
        refusal: null,
        speechModel: 'gemma4:e4b',
        textModel: 'gemma4:e4b',
        speechChoice: '',
        textChoice: '',
        speakDefault: false,
        storedCaptions: null,
        keepAudio: false,
        audioDir: '/tmp/conference-audio',
      },
      prompts: [],
      settingsFile: '/home/test/.privatic/settings.db',
      downloads: [],
    },
    ...over,
  };
}

describe('stepLabel', () => {
  it('explains each vowel engine outcome in the caption details', () => {
    expect(
      stepVowellers({
        step: 'vowelling',
        ms: 50,
        vowellers: [
          { engine: 'ichkil', outcome: 'contributed' },
          { engine: 'kuwain', outcome: 'loading' },
          { engine: 'catt', outcome: 'rejected' },
        ],
      }),
    ).toEqual([
      'ichkil: contributed',
      'kuwain: loading',
      'catt: answer rejected by guards',
    ]);
  });

  it('names the model, and its load only when a model was really loaded', () => {
    expect(
      stepLabel({ step: 'answer', ms: 2_600, loadMs: 900, model: 'qwen3:4b' }),
    ).toBe('translation 2.6 s (model load 0.9 s) · qwen3:4b');
    expect(stepLabel({ step: 'upload', ms: 12, loadMs: 40 })).toBe(
      'upload under 0.1 s',
    );
  });

  it('leaves the model out of the short form a summary uses', () => {
    expect(
      stepTimeLabel({
        step: 'answer',
        ms: 2_600,
        loadMs: 900,
        model: 'qwen3:4b',
      }),
    ).toBe('translation 2.6 s (model load 0.9 s)');
    expect(stepTimeLabel({ step: 'speech-start', ms: 100 })).toBe(
      'voice start 0.1 s',
    );
  });
});

describe('a conference cell’s timing', () => {
  it('says what did a step, and its load only when a model was loaded', () => {
    expect(
      stepDoer({ step: 'answer', ms: 2_600, loadMs: 900, model: 'qwen3:4b' }),
    ).toBe('qwen3:4b, including 0.9 s to load it');
    expect(stepDoer({ step: 'queue', ms: 200, loadMs: 40 })).toBeUndefined();
  });

  it('counts the time to the screen without the voice that starts later', () => {
    const readyAt = 1_700_000_000_000;
    expect(
      shownNote({
        readyAt,
        latencyMs: 1_900,
        steps: [
          { step: 'answer', ms: 500 },
          { step: 'speech-start', ms: 600 },
        ],
      }),
    ).toBe(`Shown 1.3 s after the speaker stopped, at ${clockTime(readyAt)}.`);
  });
});

describe('sourceLabel', () => {
  it('uses the live source from stats', () => {
    expect(sourceLabel(stats(), 'demo (starting…)')).toBe('demo:synthetic');
  });

  it('falls back to the state snapshot before the engine has a source', () => {
    expect(sourceLabel(null, 'demo (starting…)')).toBe('demo (starting…)');
  });

  it('falls back to a neutral placeholder when nothing is known', () => {
    expect(sourceLabel(null)).toBe(SOURCE_PENDING);
    expect(sourceLabel(null, '')).toBe(SOURCE_PENDING);
  });
});

describe('outcomeLabel', () => {
  it('names every outcome an analysis can have', () => {
    expect(OUTCOME_OPTIONS).toEqual([
      'description',
      'no-result',
      'empty',
      'deduped',
      'error',
    ]);
    for (const outcome of OUTCOME_OPTIONS) {
      expect(outcomeLabel(outcome)).not.toBe(outcome);
      expect(outcomeLabel(outcome)).toMatch(/[a-z]/);
    }
  });

  it('shows an unknown outcome as-is so an older database is still readable', () => {
    expect(outcomeLabel('timed-out')).toBe('timed-out');
    expect(outcomeLabel('')).toBe('');
  });
});

describe('clockTime', () => {
  it('prints 24-hour time with seconds, so rows can be matched to real events', () => {
    const at = new Date(2026, 0, 2, 3, 4, 5).getTime();
    const text = clockTime(at);
    expect(text).not.toMatch(/[AP]\s?M/i);
    expect(text.replace(/\D/g, '')).toBe('030405');
  });

  it('keeps seconds, which is what distinguishes two frames in a row', () => {
    expect(
      clockTime(new Date(2026, 0, 2, 23, 59, 58).getTime()).replace(/\D/g, ''),
    ).toBe('235958');
  });
});

describe('entryTime', () => {
  const captured = new Date(2026, 0, 2, 9, 8, 7).getTime();

  it('uses the spoken time when the row reached speech', () => {
    const spoken = new Date(2026, 0, 2, 9, 8, 9).getTime();
    expect(entryTime({ capturedAt: captured, spokenAt: spoken })).toBe(
      clockTime(spoken),
    );
  });

  it('falls back to the capture time when the frame was never spoken', () => {
    // A deduplicated or failed analysis stores 0 here; most rows in a recording
    // are those, and a 0 stamp would render as the epoch.
    expect(entryTime({ capturedAt: captured, spokenAt: 0 })).toBe(
      clockTime(captured),
    );
  });
});

describe('spokenTime', () => {
  it('says plainly that a frame that never reached speech has no spoken time', () => {
    expect(spokenTime(0)).toBe('Not spoken');
    expect(spokenTime(0)).not.toMatch(/\d/);
  });

  it('prints the full local date and time once there is one', () => {
    const at = new Date(2026, 0, 2, 9, 8, 9).getTime();
    expect(spokenTime(at)).toBe(fullTime(at));
  });
});

describe('an exchange', () => {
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
  const directions = languageDirections([
    { code: 'ar', rtl: true },
    { code: 'en', rtl: false },
  ]);

  const TURN_OUTCOMES = [
    'ok',
    'silent',
    'none',
    'language-mismatch',
    'too-much',
    'timeout',
    'error',
  ] as const;

  it('names every outcome in the words the two people would use', () => {
    for (const outcome of TURN_OUTCOMES) {
      expect(turnOutcomeLabel(outcome)).not.toBe(outcome);
      expect(turnOutcomeLabel(outcome)).toMatch(/[a-z]/);
    }
  });

  it('names outcomes only a conversation can have', () => {
    // These exist between two speakers and nowhere in the record of pictures, so
    // the two label tables are separate and must not borrow from each other.
    expect(outcomeLabel('language-mismatch')).toBe('language-mismatch');
    expect(turnOutcomeLabel('language-mismatch')).toBe('wrong language');
  });

  it('shows an outcome from an older build as it was written', () => {
    expect(turnOutcomeLabel('mic-denied')).toBe('mic-denied');
  });

  it('puts what was said before what it came back as', () => {
    const lines = turnLines(turn(), directions);
    expect(lines.map((line) => line.role)).toEqual(['said', 'means']);
    expect(lines[0]?.text).toBe('أين الباب؟');
    expect(lines[1]?.text).toBe('Where is the door?');
  });

  it('carries the direction of each line, because two people read the same card', () => {
    const lines = turnLines(turn(), directions);
    expect(lines.map((line) => line.dir)).toEqual(['rtl', 'ltr']);
    const back = turnLines(
      turn({
        text: 'Where is the door?',
        heard: 'en',
        translation: 'أين الباب؟',
        answer: 'ar',
      }),
      directions,
    );
    expect(back.map((line) => line.dir)).toEqual(['ltr', 'rtl']);
  });

  it('shows one line when nothing came back, and never invents the other', () => {
    const lines = turnLines(
      turn({ translation: null, outcome: 'none' }),
      directions,
    );
    expect(lines.map((line) => line.role)).toEqual(['said']);
  });

  it('shows no line at all when the turn produced no words', () => {
    expect(
      turnLines(
        turn({ text: '   ', translation: null, outcome: 'silent' }),
        directions,
      ),
    ).toEqual([]);
  });
});

describe('a stored row', () => {
  const directions = languageDirections([
    { code: 'ar', rtl: true },
    { code: 'en', rtl: false },
    { code: 'tr', rtl: false },
  ]);

  it('is tagged with the language it was written in', () => {
    // The page around the row is English, so the row has to say for itself
    // what language a screen reader should switch to.
    expect(rowTextTag('ar', directions)).toEqual({ lang: 'ar', dir: 'rtl' });
    expect(rowTextTag('en', directions)).toEqual({ lang: 'en', dir: 'ltr' });
  });

  it('is left untagged when this build has no such language', () => {
    // A row from an older file, or one with an empty field: a guessed
    // direction would read the sentence the wrong way round.
    expect(rowTextTag('he', directions)).toEqual({});
    expect(rowTextTag('', directions)).toEqual({});
  });

  it('has no direction for a language the server never offered', () => {
    expect(languageDirections([]).size).toBe(0);
  });
});

describe('a caption’s direction', () => {
  const directions = varietyDirections(
    [
      { id: 'ar', language: 'ar' },
      { id: 'ar-eg', language: 'ar' },
      { id: 'de', language: 'de' },
    ],
    [
      { code: 'ar', rtl: true },
      { code: 'de', rtl: false },
    ],
  );

  it('is tagged through the language its variety is written in', () => {
    // A caption carries a variety id, and the direction table is keyed by
    // spoken language. `ar-eg` is not a language code, so a lookup by variety id
    // in the language table finds nothing and Arabic is read with an English
    // voice — silently, which is why this needs a name.
    expect(rowTextTag('ar-eg', directions)).toEqual({
      lang: 'ar-eg',
      dir: 'rtl',
    });
    expect(rowTextTag('ar', directions)).toEqual({ lang: 'ar', dir: 'rtl' });
    expect(rowTextTag('de', directions)).toEqual({ lang: 'de', dir: 'ltr' });
  });

  it('is left untagged for a variety whose language the server did not offer', () => {
    expect(rowTextTag('tr', varietyDirections([], []))).toEqual({});
  });
});

/* --------------------------------------------------------------- conference */

describe('a caption of a session', () => {
  it('says which channel the words belong to', () => {
    expect(captionOutcomeLabel('ok', 'target')).toBe('translated');
    expect(captionOutcomeLabel('source-only', 'target')).toBe(
      'the words in the room',
    );
  });

  it('calls the room\'s own channel "as heard"', () => {
    // A channel that shows the room's words is not showing a translation, and
    // the reason printed next to it would be a lie about what happened.
    expect(captionOutcomeLabel('ok', 'source')).toBe('as heard');
    expect(captionOutcomeLabel('source-only', 'source')).toBe('as heard');
  });

  it('prints an outcome it has no words for', () => {
    expect(captionOutcomeLabel('new-thing' as 'ok', 'target')).toBe(
      'new-thing',
    );
  });
});

describe('a segment of the room', () => {
  it('names the quiet ones as nothing said, not as a failure', () => {
    expect(segmentOutcomeLabel('ok')).toBe('heard');
    expect(segmentOutcomeLabel('quiet')).toBe('nothing said');
    expect(segmentOutcomeLabel('no-words')).toBe('no sentence in it');
  });

  it('names a fault as a fault', () => {
    expect(segmentOutcomeLabel('timeout')).toBe('ran out of time');
    expect(segmentOutcomeLabel('failed')).toBe('model failed');
  });

  it('prints an outcome it has no words for', () => {
    expect(segmentOutcomeLabel('new-thing' as 'ok')).toBe('new-thing');
  });
});

describe('a gap in the captions', () => {
  it('says who could not keep up', () => {
    expect(gapReasonLabel('overflow')).toBe(
      'the models could not keep up with the room',
    );
    expect(gapReasonLabel('stopped')).toBe(
      'the session ended before they were answered',
    );
  });
});
