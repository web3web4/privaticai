/**
 * A continuous session: one room, several channels, nobody pressing anything.
 *
 * What is locked here is the shape a conference depends on: segments are read one at a
 * time in the order they were said, every channel of a segment is answered, the dialect
 * rewrite happens once for the room rather than once per listener, one channel failing
 * does not remove another channel's caption, and audio that cannot be queued is
 * announced as a gap rather than dropped quietly. No real model is called: the two
 * clients are fakes that answer per kind of request.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  ContinuousSession,
  type CaptionRecord,
  type SegmentInfo,
  type SessionChannel,
  type SessionGap,
  type SessionSettings,
  type SpeechSegment,
} from '../src/conversation/session.js';
import {
  Conversation,
  type ConversationTurn,
} from '../src/conversation/index.js';
import type { VarietyId } from '../src/conversation/variety.js';
import type { OllamaTextClient } from '../src/vision/ollama.js';
import type { OllamaTranscriber } from '../src/llm/transcribe.js';

/* ------------------------------------------------------------------------ *
 * Fakes
 * ------------------------------------------------------------------------ */

type Pass = 'rewrite' | 'translate' | 'vowel';

function kindOf(system: string): Pass {
  if (system.includes('name the language')) return 'vowel';
  if (system.includes('tashkeel') || system.includes('vowel')) return 'vowel';
  if (system.includes('rewrite one spoken sentence')) return 'rewrite';
  return 'translate';
}

class FakeText implements OllamaTextClient {
  readonly calls: { system: string; prompt: string; model: string }[] = [];

  constructor(
    private reply: (
      kind: Pass,
      prompt: string,
      system: string,
    ) => string | Error | Promise<string | Error>,
  ) {}

  async textPass(opts: {
    system: string;
    prompt: string;
    model: string;
    timeoutMs: number;
  }): Promise<string> {
    this.calls.push(opts);
    const answer = await this.reply(
      kindOf(opts.system),
      opts.prompt,
      opts.system,
    );
    if (answer instanceof Error) throw answer;
    return answer;
  }

  countOf(kind: Pass): number {
    return this.calls.filter((c) => kindOf(c.system) === kind).length;
  }
}

function microphone(heard: string | (() => string) | Error): OllamaTranscriber {
  const transcribe = vi.fn(async () => {
    if (heard instanceof Error) throw heard;
    return typeof heard === 'function' ? heard() : heard;
  });
  return {
    model: 'gemma4:e4b',
    transcribe,
    update: () => {},
  } as unknown as OllamaTranscriber;
}

const CHANNELS: SessionChannel[] = [
  { id: 'en', variety: 'en', mode: 'target' },
  { id: 'de', variety: 'de', mode: 'target' },
];

function settings(over: Partial<SessionSettings> = {}): SessionSettings {
  return {
    variety: 'en',
    channels: CHANNELS,
    transcribeModel: 'gemma4:e4b',
    translateModel: 'gemma4:e4b',
    tashkeelModel: 'gemma4:e4b',
    tashkeelSelection: { engines: ['llm'], preferred: 'llm' },
    tashkeel: true,
    timeoutMs: 5_000,
    ...over,
  };
}

function segment(pcm: Buffer, startedAt = 1_000): SpeechSegment {
  return { pcm, startedAt, samples: pcm.byteLength / 2, forced: false };
}

/** Two chunks of audio long enough to survive the segmenter's minimum length. */
function pcm(seconds = 1, level = 12_000): Buffer {
  const samples = 16_000 * seconds;
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++)
    buf.writeInt16LE(i % 2 ? level : -level, i * 2);
  return buf;
}

function running(opts: {
  heard?: string | (() => string) | Error;
  reply?: (
    kind: Pass,
    prompt: string,
    system: string,
  ) => string | Error | Promise<string | Error>;
  settings?: Partial<SessionSettings>;
  start?: boolean;
  withoutTextModel?: boolean;
}) {
  const text = new FakeText(
    opts.reply ?? ((kind) => (kind === 'translate' ? 'Anderes Ergebnis' : '')),
  );
  const speech = microphone(opts.heard ?? 'the room said something');
  const session = new ContinuousSession({
    speech,
    text: opts.withoutTextModel ? null : text,
    settings: settings(opts.settings),
  });
  const captions: CaptionRecord[] = [];
  const segments: SegmentInfo[] = [];
  const gaps: SessionGap[] = [];
  const errors: {
    err: Error;
    ctx: { segment: number; channel?: string; step: string };
  }[] = [];
  session.on('caption', (caption) => captions.push(caption));
  session.on('segment', (info) => segments.push(info));
  session.on('gap', (gap) => gaps.push(gap));
  session.on('error', (err, ctx) => errors.push({ err, ctx }));
  if (opts.start !== false) session.start();
  return { session, text, speech, captions, segments, gaps, errors };
}

/* ------------------------------------------------------------------------ *
 * Fan-out
 * ------------------------------------------------------------------------ */

describe('one segment, every channel', () => {
  it('lists what each caption waited for, from the pause that ended it', async () => {
    const { session, captions } = running({ heard: 'hello there' });
    session.pushSegment({ ...segment(pcm()), quietMs: 700 });
    await session.settled();
    session.stop();

    const german = captions.find((c) => c.channel === 'de')!;
    expect(german.steps.map((s) => s.step)).toEqual(['answer']);
    expect(german.sharedSteps.map((s) => s.step)).toEqual([
      'end-of-speech',
      'hear',
    ]);
    expect(german.latencyMs).toBeGreaterThanOrEqual(700);
    const english = captions.find((c) => c.channel === 'en')!;
    expect(english.steps).toEqual([]);
    expect(english.sharedSteps.map((s) => s.step)).toEqual([
      'end-of-speech',
      'hear',
    ]);
  });

  it('answers every channel once per segment, in order', async () => {
    const { session, captions, segments } = running({ heard: 'hello there' });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();

    expect(segments).toHaveLength(1);
    expect(segments[0]?.outcome).toBe('ok');
    expect(captions.map((c) => c.channel).sort()).toEqual(['de', 'en']);
    expect(captions.every((c) => c.segment === 1)).toBe(true);
    expect(captions.every((c) => c.outcome === 'ok')).toBe(true);
  });

  it('transcribes once however many channels listen', async () => {
    const { session, speech } = running({
      heard: 'hello there',
      settings: {
        channels: [
          ...CHANNELS,
          { id: 'tr', variety: 'tr', mode: 'target' },
          { id: 'room', variety: 'en', mode: 'source' },
        ],
      },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(speech.transcribe).toHaveBeenCalledTimes(1);
  });

  it('refuses to caption a room that said nothing', async () => {
    const { session, captions, segments } = running({ heard: '' });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions).toHaveLength(0);
    expect(segments[0]?.outcome).toBe('quiet');
  });

  it('drops an audio model writing down the room instead of a sentence', async () => {
    const { session, captions, segments } = running({
      heard: '(background noise)',
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions).toHaveLength(0);
    expect(segments[0]?.outcome).toBe('quiet');
  });

  it('reports a failed transcription on the segment, not as a caption', async () => {
    const { session, captions, segments, errors } = running({
      heard: new Error('gemma4:e4b does not support audio input'),
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions).toHaveLength(0);
    expect(segments[0]?.outcome).toBe('failed');
    expect(segments[0]?.error).toMatch(/audio/);
    expect(errors[0]?.ctx.step).toBe('hear');
  });

  it('keeps the order of segments spoken after each other', async () => {
    let call = 0;
    const heard = () => ['first sentence', 'second sentence'][call++ % 2] ?? '';
    const { session, captions } = running({ heard });
    session.pushSegment(segment(pcm(), 1_000));
    session.pushSegment(segment(pcm(), 5_000));
    await session.settled();
    session.stop();
    const en = captions.filter((c) => c.channel === 'en');
    expect(en.map((c) => c.segment)).toEqual([1, 2]);
    expect(en.map((c) => c.source)).toEqual([
      'First sentence',
      'Second sentence',
    ]);
  });
});

/* ------------------------------------------------------------------------ *
 * A channel that cannot answer
 * ------------------------------------------------------------------------ */

describe("a channel failure stays that channel's problem", () => {
  it("shows the room's words and says why when a channel's model call fails", async () => {
    const { session, captions } = running({
      heard: 'hello there',
      reply: (kind, prompt) =>
        kind === 'translate' && prompt === 'Hello there'
          ? new Error('server is down')
          : `[${prompt}]`,
      settings: { channels: [{ id: 'de', variety: 'de', mode: 'target' }] },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions).toHaveLength(1);
    expect(captions[0]?.text).toBe('Hello there');
    expect(captions[0]?.outcome).toBe('source-only');
    expect(captions[0]?.rule).toMatch(/server is down/);
  });

  it('keeps the other channels when one answers in the wrong script', async () => {
    const { session, captions } = running({
      heard: 'hello there',
      reply: (_kind, prompt) => prompt, // the model gives back the room's own words
      settings: {
        channels: [
          { id: 'room', variety: 'en', mode: 'source' },
          { id: 'ar', variety: 'ar', mode: 'target' },
        ],
      },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    const room = captions.find((c) => c.channel === 'room');
    const ar = captions.find((c) => c.channel === 'ar');
    expect(room?.outcome).toBe('ok');
    expect(ar?.outcome).toBe('source-only');
    expect(ar?.rule).toBe('source-letters');
    expect(ar?.text).toBe('Hello there');
  });

  it('refuses an answer written in the right script but left untranslated', async () => {
    const { session, captions } = running({
      heard: 'hello there',
      reply: (_kind, prompt) => prompt,
      settings: { channels: [{ id: 'de', variety: 'de', mode: 'target' }] },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions[0]?.outcome).toBe('source-only');
    expect(captions[0]?.rule).toBe('unchanged');
  });

  it("shows a source channel the room's words with no model call", async () => {
    const { session, text, captions } = running({
      heard: 'hello there',
      settings: { channels: [{ id: 'room', variety: 'en', mode: 'source' }] },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions).toHaveLength(1);
    expect(captions[0]?.text).toBe('Hello there');
    expect(captions[0]?.outcome).toBe('ok');
    expect(text.countOf('translate')).toBe(0);
  });

  it('does not spend a call when the room and the channel are the same variety', async () => {
    const { session, text, captions } = running({
      heard: 'hello there',
      settings: { channels: [{ id: 'room', variety: 'en', mode: 'target' }] },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(captions[0]?.outcome).toBe('ok');
    expect(text.countOf('translate')).toBe(0);
  });
});

/* ------------------------------------------------------------------------ *
 * Sentence by sentence
 * ------------------------------------------------------------------------ */

describe('a segment is translated sentence by sentence', () => {
  const first = 'The doctor arrives at 9 today.';
  const second = 'Her study followed 62 people closely.';
  const heard = `${first} ${second}`;
  const german = { channels: [CHANNELS[1]!] };

  async function caption(
    reply: (prompt: string) => string | Error,
    over: Partial<SessionSettings> = {},
  ) {
    const run = running({
      heard,
      reply: (_kind, prompt) => reply(prompt),
      settings: { ...german, ...over },
    });
    run.session.pushSegment(segment(pcm()));
    await run.session.settled();
    run.session.stop();
    return { ...run, caption: run.captions[0] };
  }

  it('keeps the good sentences when one is refused', async () => {
    const { caption: result } = await caption((prompt) =>
      prompt === second ? prompt : 'Die Ärztin kommt heute um 9.',
    );
    expect(result?.outcome).toBe('partial');
    expect(result?.text).toBe('Die Ärztin kommt heute um 9. …');
    expect(result?.untranslated).toBe(second);
    expect(result?.rule).toBe('unchanged');
  });

  it('warns about a number the translation lost', async () => {
    const { caption: result } = await caption((prompt) =>
      prompt === first
        ? 'Die Ärztin kommt heute um 9.'
        : 'Ihre Studie begleitete 26 Personen.',
    );
    expect(result?.outcome).toBe('ok');
    expect(result?.warning).toContain('62');
  });

  it('gives the translator the glossary and the sentence before', async () => {
    const { text } = await caption(() => 'Ein anderer Satz.', {
      glossary: 'Weber = Weber',
    });
    expect(text.calls.map((call) => call.prompt)).toEqual([first, second]);
    expect(text.calls[0]?.system).toContain('Weber = Weber');
    expect(text.calls[0]?.system).not.toContain(second);
    expect(text.calls[1]?.system).toContain(first);
  });

  it('asks again without the notes when the reply carries them', async () => {
    const run = running({
      heard,
      reply: (_kind, prompt, system) =>
        prompt === second && system.includes(first)
          ? `"""\n${first}\n"""\nIhre Studie begleitete 62 Personen.`
          : prompt === first
            ? 'Die Ärztin kommt heute um 9.'
            : 'Ihre Studie begleitete 62 Personen.',
      settings: german,
    });
    run.session.pushSegment(segment(pcm()));
    await run.session.settled();
    run.session.stop();

    expect(run.captions[0]?.text).toBe(
      'Die Ärztin kommt heute um 9. Ihre Studie begleitete 62 Personen.',
    );
    expect(run.text.countOf('translate')).toBe(3);
  });

  it('warns when an English room is written down in another script', async () => {
    const run = running({ heard: 'डॉक्टर वेबर आज नौ बजे आएंगे।', settings: german });
    run.session.pushSegment(segment(pcm()));
    await run.session.settled();
    run.session.stop();
    expect(run.captions[0]?.warning).toContain('script');
  });

  it('asks no further once a call has failed', async () => {
    const { text, caption: result } = await caption(
      () => new Error('server is down'),
    );
    expect(text.calls).toHaveLength(1);
    expect(result?.outcome).toBe('source-only');
  });

  it('hands a host the audio and the words as they arrived', async () => {
    const run = running({ heard, settings: german });
    const audio: { segment: number; text: string; bytes: number }[] = [];
    run.session.on('heard', (h) =>
      audio.push({ segment: h.segment, text: h.text, bytes: h.wav.length }),
    );
    run.session.pushSegment(segment(pcm()));
    await run.session.settled();
    run.session.stop();
    expect(audio).toEqual([{ segment: 1, text: heard, bytes: 32_044 }]);
  });
});

/* ------------------------------------------------------------------------ *
 * The dialect rewrite
 * ------------------------------------------------------------------------ */

describe('a declared dialect is rewritten once for the room', () => {
  const egyptian = 'انا رايح السوق دلوقتي';

  it('rewrites the room once, and every channel translates from that', async () => {
    const standard = 'أنا ذاهب إلى السوق الآن';
    const { session, text, captions } = running({
      heard: egyptian,
      reply: (kind) =>
        kind === 'rewrite' ? standard : 'This is the sentence in English',
      settings: { variety: 'ar-eg', channels: CHANNELS },
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();
    expect(text.countOf('rewrite')).toBe(1);
    expect(text.countOf('translate')).toBe(2);
    expect(captions.every((c) => c.source === standard)).toBe(true);
    expect(captions.every((c) => c.rewritten)).toBe(true);
    expect(captions.every((c) => c.roomVariety === 'ar-eg')).toBe(true);
  });

  it("keeps the room's own words in the source column and the rewrite in its own", async () => {
    const standard = 'أنا ذاهب إلى السوق الآن';
    const { session, text, captions } = running({
      heard: egyptian,
      reply: (kind) =>
        kind === 'rewrite' ? standard : 'This is the sentence in English',
      settings: {
        variety: 'ar-eg',
        channels: [
          { id: 'ar', variety: 'ar', mode: 'source' },
          { id: 'ar!', variety: 'ar', mode: 'target' },
        ],
      },
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    const heard = captions.find((c) => c.channel === 'ar');
    const rewritten = captions.find((c) => c.channel === 'ar!');
    // The room's column is what the speech model said, dialect and all: a person
    // tuning the rewrite rule reads the two against each other.
    expect(heard?.text).toBe(egyptian);
    expect(heard?.source).toBe(egyptian);
    expect(heard?.rewritten).toBe(false);
    expect(heard?.variety).toBe('ar');
    expect(rewritten?.text).toBe(standard);
    expect(rewritten?.rewritten).toBe(true);
    // The rewrite is one call for the room, and the standard column is a copy of
    // its result, so neither the rewrite nor a translation is paid for again.
    expect(text.countOf('rewrite')).toBe(1);
    expect(text.countOf('translate')).toBe(0);
  });

  it('sends the room’s own words before the rewrite, without its steps', async () => {
    const standard = 'أنا ذاهب إلى السوق الآن';
    const t = running({
      heard: egyptian,
      reply: (kind) => (kind === 'rewrite' ? standard : 'أَنَا'),
      settings: {
        variety: 'ar-eg',
        channels: [
          { id: 'ar-eg', variety: 'ar-eg', mode: 'source' },
          { id: 'en', variety: 'en', mode: 'target' },
          { id: 'ar!', variety: 'ar', mode: 'target' },
        ],
      },
    });
    const rewritesBefore: number[] = [];
    t.session.on('caption', () =>
      rewritesBefore.push(t.text.countOf('rewrite')),
    );
    t.session.pushSegment(segment(pcm(2)));
    await t.session.settled();
    t.session.stop();

    const by = (id: string) => t.captions.find((c) => c.channel === id)!;
    const steps = (id: string) => by(id).steps.map((s) => s.step);
    const shared = (id: string) => by(id).sharedSteps.map((s) => s.step);
    expect(rewritesBefore[0]).toBe(0);
    expect(shared('ar-eg')).toEqual(['hear']);
    expect(by('ar-eg').audioMs).toBe(2_000);
    expect(shared('en')).toEqual(['hear', 'rewrite', 'vowelling']);
    expect(shared('ar!')).toEqual(shared('en'));
    expect(steps('ar-eg')).toEqual([]);
    expect(steps('ar!')).toEqual([]);
    expect(steps('en')).toEqual(['answer']);
  });

  it('gives the translator and the next sentence the vowelled form', async () => {
    const standard = 'أنا ذاهب إلى السوق الآن';
    const marked = 'أَنَا ذَاهِبٌ إِلَى السُّوقِ الآنَ';
    const { session, text, captions } = running({
      heard: egyptian,
      reply: (kind) => {
        if (kind === 'rewrite') return standard;
        if (kind === 'vowel') return marked;
        return 'I am going to the market now';
      },
      settings: { variety: 'ar-eg', channels: CHANNELS.slice(0, 1) },
    });
    session.pushSegment(segment(pcm(2)));
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    const translations = text.calls.filter(
      (c) => kindOf(c.system) === 'translate',
    );
    expect(translations.map((c) => c.prompt)).toEqual([marked, marked]);
    expect(translations[1]?.system).toContain(marked);
    expect(captions[0]?.source).toBe(marked);
    expect(captions[0]?.rewritten).toBe(true);
  });

  it('adds no vowel marks anywhere when they are switched off', async () => {
    const standard = 'أنا ذاهب إلى السوق الآن';
    const { session, text, captions } = running({
      heard: egyptian,
      reply: (kind) => (kind === 'rewrite' ? standard : 'ذاهب'),
      settings: {
        variety: 'ar-eg',
        tashkeel: false,
        channels: [{ id: 'ar!', variety: 'ar', mode: 'target' }],
      },
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.update({
      variety: 'en',
      channels: [{ id: 'ar!', variety: 'ar', mode: 'target' }],
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    expect(text.countOf('vowel')).toBe(0);
    expect(captions.map((c) => c.text)).toEqual([standard, 'ذاهب']);
  });

  it('makes no standard form when only the room’s own words are on show', async () => {
    const { session, text, segments, captions } = running({
      heard: egyptian,
      settings: {
        variety: 'ar-eg',
        channels: [{ id: 'ar-eg', variety: 'ar-eg', mode: 'source' }],
      },
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    expect(text.calls).toEqual([]);
    expect(segments.map((s) => s.outcome)).toEqual(['ok']);
    expect(captions.map((c) => c.text)).toEqual([egyptian]);
  });

  it('counts the shared stage in the wait of every channel that needs it', async () => {
    let now = 10_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const run = running({
        heard: () => {
          now += 5_000;
          return egyptian;
        },
        reply: (kind) => {
          if (kind === 'rewrite') {
            now += 300;
            return 'أنا ذاهب إلى السوق الآن';
          }
          if (kind === 'vowel') {
            now += 200;
            return 'أنا ذاهب إلى السوق الآن';
          }
          return 'I am going to the market now';
        },
        settings: {
          variety: 'ar-eg',
          channels: [
            { id: 'ar-eg', variety: 'ar-eg', mode: 'source' },
            { id: 'ar!', variety: 'ar', mode: 'target' },
          ],
        },
      });
      run.session.pushSegment({ ...segment(pcm(2)), quietMs: 700 });
      await run.session.settled();
      run.session.stop();

      expect(run.captions.map((c) => c.latencyMs)).toEqual([5_700, 6_200]);
    } finally {
      clock.mockRestore();
    }
  });

  it('calls no rewrite for a room that speaks a standard variety', async () => {
    const { session, text } = running({
      heard: 'hello there',
      settings: { variety: 'en', channels: CHANNELS },
    });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(text.countOf('rewrite')).toBe(0);
  });

  const dialectChannels: SessionChannel[] = [
    { id: 'ar-eg', variety: 'ar-eg', mode: 'source' },
    { id: 'ar!', variety: 'ar', mode: 'target' },
    { id: 'en', variety: 'en', mode: 'target' },
  ];

  it.each([
    {
      case: 'is refused',
      rewrite: 'I cannot translate it',
      rule: 'the model refused to rewrite it',
    },
    {
      case: 'fails',
      rewrite: new Error('connection refused'),
      rule: 'connection refused',
    },
  ])(
    'never passes the words as heard off as standard when the rewrite $case',
    async ({ rewrite, rule }) => {
      const { session, text, captions } = running({
        heard: egyptian,
        reply: (kind) =>
          kind === 'rewrite' ? rewrite : 'I am going to the market now',
        settings: { variety: 'ar-eg', channels: dialectChannels },
      });
      session.pushSegment(segment(pcm(2)));
      await session.settled();
      session.stop();

      const by = (id: string) => captions.find((c) => c.channel === id)!;
      expect(by('ar!')).toMatchObject({
        outcome: 'source-only',
        rule,
        standardRule: rule,
        text: egyptian,
        rewritten: false,
      });
      expect(by('en')).toMatchObject({
        outcome: 'ok',
        standardRule: rule,
        source: egyptian,
      });
      expect(by('ar-eg').standardRule).toBeUndefined();
      expect(captions.every((c) => c.warning === undefined)).toBe(true);
      expect(text.countOf('vowel')).toBe(0);
    },
  );

  it('never passes the words as heard off as standard with no text model', async () => {
    const { session, captions, segments } = running({
      heard: egyptian,
      withoutTextModel: true,
      settings: { variety: 'ar-eg', channels: dialectChannels },
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    expect(captions.map((c) => [c.channel, c.outcome, c.standardRule])).toEqual(
      [
        ['ar-eg', 'ok', undefined],
        ['ar!', 'source-only', 'no text model is configured'],
        ['en', 'source-only', 'no text model is configured'],
      ],
    );
    expect(segments[0]?.error).toContain('no text model is configured');
  });
});

/* ------------------------------------------------------------------------ *
 * The backlog and gaps
 * ------------------------------------------------------------------------ */

describe('audio faster than the models', () => {
  it('refuses what will not fit the backlog and announces the gap', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { session, gaps } = running({
      heard: 'one sentence here',
      reply: async () => {
        await gate;
        return '[translated]';
      },
      settings: { channels: [CHANNELS[0] as SessionChannel], maxBacklog: 1 },
    });
    session.pushSegment(segment(pcm()));
    session.pushSegment(segment(pcm(), 2_000));
    session.pushSegment(segment(pcm(), 3_000));
    session.pushSegment(segment(pcm(), 4_000));
    expect(gaps).toHaveLength(0);
    release();
    await session.settled();
    expect(gaps.length).toBeGreaterThanOrEqual(1);
    expect(gaps.reduce((n, g) => n + g.segments, 0)).toBe(3);
    expect(gaps[0]?.firstSegment).toBe(2);
    expect(gaps[0]?.lastSegment).toBe(4);
    expect(gaps[0]?.channels).toEqual(['en']);
    expect(session.stats.dropped).toBe(3);
    session.stop();
  });

  it('names the gap in words a listener can read', async () => {
    const { session, gaps } = running({
      heard: 'one sentence here',
      settings: { channels: [CHANNELS[0] as SessionChannel], maxBacklog: 1 },
    });
    session.pushSegment(segment(pcm()));
    session.pushSegment(segment(pcm(), 2_000));
    await session.settled();
    session.stop();
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.reason).toBe('overflow');
    expect(gaps[0]?.segments).toBe(1);
    expect(gaps[0]?.firstSegment).toBe(2);
  });

  it('drops the backlog on stop instead of captioning the past', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { session, captions } = running({
      heard: 'one sentence here',
      reply: async () => {
        await gate;
        return '[translated]';
      },
      settings: {
        channels: [CHANNELS[0] as SessionChannel],
        maxBacklog: 4,
      },
    });
    session.pushSegment(segment(pcm()));
    session.pushSegment(segment(pcm(), 2_000));
    session.pushSegment(segment(pcm(), 3_000));
    session.stop();
    release();
    await session.settled();
    expect(captions.length).toBeLessThanOrEqual(1);
  });
});

/* ------------------------------------------------------------------------ *
 * Starting and stopping
 * ------------------------------------------------------------------------ */

describe('a session that cannot run says so before the microphone opens', () => {
  it('refuses without a speech model', () => {
    const session = new ContinuousSession({
      speech: null,
      text: new FakeText(() => ''),
      settings: settings(),
    });
    expect(session.refusal()).toMatch(/speech model/i);
  });

  it('refuses with no channels', () => {
    const session = new ContinuousSession({
      speech: microphone('x'),
      text: new FakeText(() => ''),
      settings: settings({ channels: [] }),
    });
    expect(session.refusal()).toMatch(/at least one language/i);
  });

  it('refuses a channel that names an unknown variety', () => {
    const session = new ContinuousSession({
      speech: microphone('x'),
      text: new FakeText(() => ''),
      settings: settings({
        channels: [
          { id: 'x', variety: 'not-a-variety' as VarietyId, mode: 'target' },
        ],
      }),
    });
    expect(session.refusal()).toMatch(/does not know/);
  });

  it('accepts its own defaults', () => {
    const session = new ContinuousSession({
      speech: microphone('x'),
      text: new FakeText(() => ''),
      settings: settings(),
    });
    expect(session.refusal()).toBeNull();
  });

  it('takes no audio before it is started, or after it is stopped', async () => {
    const { session, captions, speech } = running({ start: false });
    session.pushSegment(segment(pcm()));
    await session.settled();
    expect(captions).toHaveLength(0);

    session.start();
    session.pushSegment(segment(pcm()));
    await session.settled();
    expect(captions).toHaveLength(2);

    session.stop();
    const before = (speech.transcribe as ReturnType<typeof vi.fn>).mock.calls
      .length;
    session.pushSegment(segment(pcm()));
    await session.settled();
    expect(
      (speech.transcribe as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBe(before);
  });

  it('reports live counts', async () => {
    const { session } = running({ heard: 'hello there' });
    session.pushSegment(segment(pcm()));
    await session.settled();
    const stats = session.stats;
    expect(stats.running).toBe(true);
    expect(stats.segments).toBe(1);
    expect(stats.captions).toBe(2);
    expect(stats.variety).toBe('en');
    expect(stats.channels).toEqual(['en', 'de']);
    expect(stats.backlog).toBe(0);
    session.stop();
    expect(session.stats.running).toBe(false);
  });
});

/* ------------------------------------------------------------------------ *
 * Channels while running
 * ------------------------------------------------------------------------ */

describe('retuning a running session', () => {
  it('answers the next segment with the channels it was given', async () => {
    const { session, captions } = running({ heard: 'hello there' });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.setChannels([{ id: 'tr', variety: 'tr', mode: 'target' }]);
    session.pushSegment(segment(pcm(), 5_000));
    await session.settled();
    session.stop();
    expect(
      captions
        .filter((c) => c.segment === 1)
        .map((c) => c.channel)
        .sort(),
    ).toEqual(['de', 'en']);
    expect(
      captions.filter((c) => c.segment === 2).map((c) => c.channel),
    ).toEqual(['tr']);
  });

  it('counts a channel added mid-session in the stats', async () => {
    const { session } = running({ heard: 'hello there' });
    session.setChannels([
      { id: 'en', variety: 'en', mode: 'target' },
      { id: 'de', variety: 'de', mode: 'target' },
      { id: 'tr', variety: 'tr', mode: 'target' },
    ]);
    expect(session.stats.channels).toEqual(['en', 'de', 'tr']);
    session.stop();
  });
});

/* ------------------------------------------------------------------------ *
 * The turn path is untouched
 * ------------------------------------------------------------------------ */

describe('a running session leaves the turn path alone', () => {
  it('does not make a press of Talk come back busy', async () => {
    const conversationText: OllamaTextClient = {
      async textPass(opts: { system: string }) {
        if (opts.system.includes('name the language')) return 'German';
        if (opts.system.includes('You translate one spoken sentence'))
          return 'Hallo';
        return '';
      },
    };
    const conversation = new Conversation({
      speech: microphone('Hallo'),
      text: conversationText,
      settings: {
        languages: ['de', 'en'],
        transcribeModel: 'gemma4:e4b',
        translateModel: 'gemma4:e4b',
        tashkeelModel: 'gemma4:e4b',
        tashkeelSelection: { engines: ['llm'], preferred: 'llm' },
        timeoutMs: 5_000,
      },
    });
    const turns: ConversationTurn[] = [];
    conversation.on('turn', (turn) => turns.push(turn));

    const { session } = running({ heard: 'the room said something' });
    session.pushSegment(segment(pcm()));

    expect(conversation.busy).toBe(false);
    await conversation.say({ audio: Buffer.from('wav') });
    expect(conversation.busy).toBe(false);
    expect(turns).toHaveLength(1);

    await session.settled();
    session.stop();
  });
});

/* ------------------------------------------------------------------------ *
 * What the models are told
 * ------------------------------------------------------------------------ */

describe('the rules in force', () => {
  it('tells the speech model which language the room speaks', async () => {
    // Without the hint a speech model hearing Egyptian writes down Standard
    // Arabic, and the rewrite downstream has nothing dialectal left to work on.
    const { session, speech } = running({
      heard: 'انا رايح السوق',
      settings: { variety: 'ar-eg', channels: CHANNELS },
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();
    expect(speech.transcribe).toHaveBeenCalledWith(expect.anything(), 'arz');
  });

  it('gives the speech model no hint for a room whose language needs none', async () => {
    const { session, speech } = running({ heard: 'hello there' });
    session.pushSegment(segment(pcm()));
    await session.settled();
    session.stop();
    expect(speech.transcribe).toHaveBeenCalledWith(expect.anything(), 'en');
  });

  it('answers with an edited rule the moment it is given one', async () => {
    const egyptian = 'انا رايح السوق دلوقتي';
    const { session, text } = running({
      heard: egyptian,
      reply: (kind) =>
        kind === 'rewrite'
          ? 'أنا ذاهب إلى السوق الآن'
          : 'This is the sentence in English',
      settings: { variety: 'ar-eg', channels: CHANNELS },
    });
    session.update({
      rewritePrompt: 'Write {{from}} as {{to}} in one clause.',
      translatePrompt: 'One short sentence in {{to}}, please.',
    });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    // Found by text rather than by `kindOf`, since an edited rule no longer
    // reads like the one this build ships with.
    const rewrite = text.calls.find((c) => c.system.includes('in one clause'));
    expect(rewrite?.system).toContain('Modern Standard Arabic');
    const translated = text.calls.filter((c) =>
      c.system.includes('One short sentence'),
    );
    expect(translated.map((c) => c.system).join('\n')).toContain('German');
    expect(translated.map((c) => c.system).join('\n')).toContain('English');
  });

  it('goes back to the built-in rules when the edited text is cleared', async () => {
    const egyptian = 'انا رايح السوق دلوقتي';
    const { session, text } = running({
      heard: egyptian,
      reply: (kind) =>
        kind === 'rewrite'
          ? 'أنا ذاهب إلى السوق الآن'
          : 'This is the sentence in English',
      settings: {
        variety: 'ar-eg',
        channels: CHANNELS,
        rewritePrompt: 'Odd rule that names {{to}}.',
      },
    });
    session.update({ rewritePrompt: '   ' });
    session.pushSegment(segment(pcm(2)));
    await session.settled();
    session.stop();

    expect(text.calls.some((c) => c.system.includes('Odd rule'))).toBe(false);
    const rewrite = text.calls.find((c) =>
      c.system.includes('already in the target variety'),
    );
    expect(rewrite?.system).toContain('Modern Standard Arabic');
  });
});
