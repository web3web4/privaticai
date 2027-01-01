/**
 * A spoken exchange between two people who share no language.
 *
 * What is locked here is the shape of a turn and the refusal to guess. A turn is two
 * sentences — the words as they were heard, and the same words for the other person —
 * and every path that would speak something unverified ends with `speak` false
 * instead. Nothing here reaches a real model: the audio client and the text client are
 * fakes, so each test says exactly what each model answered.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_RULES,
  Conversation,
  MAX_TURN_MODELS,
  STAGE_ORDER,
  TRANSLATE_STAGES,
  isTranslateStage,
  stageBudgetMs,
  stageModels,
  turnModelCount,
  type ConversationSettings,
  type ConversationTurn,
  type SilentTurn,
  type TurnFailure,
} from '../src/conversation/index.js';
import { STAGE_RUNNERS } from '../src/conversation/runners.js';
import {
  MAX_ANSWER_RATIO,
  checkTranslation,
  TRANSLATE_SYSTEM_DEFAULT,
  translateSystem,
} from '../src/conversation/translate.js';
import { detectLanguage } from '../src/conversation/language.js';
import { inputScript } from '../src/vision/prompts.js';
import { TranscribeError } from '../src/llm/transcribe.js';
import type { OllamaTextClient } from '../src/vision/ollama.js';
import type { OllamaTranscriber } from '../src/llm/transcribe.js';

/* ------------------------------------------------------------------------ *
 * Fakes
 * ------------------------------------------------------------------------ */

interface TextCall {
  system: string;
  prompt: string;
  model: string;
  timeoutMs: number;
  numPredict?: number;
}

type Pass = 'ask' | 'translate' | 'vowel';

/** Which pass a request is, from the only thing that tells them apart. */
function kindOf(system: string): Pass {
  if (system.includes('name the language')) return 'ask';
  if (system.includes('tashkeel')) return 'vowel';
  return 'translate';
}

/** One canned reply per kind of pass; an Error fails that call. */
type Replies = Partial<Record<Pass, string | Error>>;

class FakeText implements OllamaTextClient {
  readonly calls: TextCall[] = [];

  constructor(private replies: Replies) {}

  async textPass(opts: TextCall): Promise<string> {
    this.calls.push(opts);
    const reply = this.replies[kindOf(opts.system)];
    if (reply instanceof Error) throw reply;
    if (reply === undefined)
      throw new Error(`no ${kindOf(opts.system)} reply queued`);
    return reply;
  }

  callsOf(kind: Pass): TextCall[] {
    return this.calls.filter((c) => kindOf(c.system) === kind);
  }
}

/** The audio client as the conversation sees it: one method and a model name. */
function microphone(
  heard: string | Error,
  model = 'gemma4:e4b',
): OllamaTranscriber {
  const transcribe = vi.fn(async () => {
    if (heard instanceof Error) throw heard;
    return heard;
  });
  return {
    model,
    transcribe,
    update: () => {},
  } as unknown as OllamaTranscriber;
}

function settings(
  over: Partial<ConversationSettings> = {},
): ConversationSettings {
  return {
    languages: ['de', 'en'],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'gemma4:e4b',
    tashkeelModel: 'gemma4:e4b',
    tashkeelSelection: { engines: ['llm'], preferred: 'llm' },
    timeoutMs: 5_000,
    ...over,
  };
}

/** A conversation plus everything it emitted, in the order it said it. */
function talking(
  opts: {
    heard?: string | Error;
    replies?: Replies;
    settings?: Partial<ConversationSettings>;
  } = {},
) {
  const text = new FakeText(opts.replies ?? {});
  const speech = opts.heard === undefined ? null : microphone(opts.heard);
  const conversation = new Conversation({
    speech,
    text,
    settings: settings(opts.settings),
  });
  const turns: ConversationTurn[] = [];
  const silent: SilentTurn[] = [];
  const errors: { err: Error; ctx: TurnFailure }[] = [];
  const statuses: string[] = [];
  conversation.on('turn', (turn) => turns.push(turn));
  conversation.on('silent', (info) => silent.push(info));
  conversation.on('error', (err, ctx) => errors.push({ err, ctx }));
  conversation.on('status', (message) => statuses.push(message));
  return { conversation, text, speech, turns, silent, errors, statuses };
}

/* ------------------------------------------------------------------------ *
 * Which language a sentence arrived in
 * ------------------------------------------------------------------------ */

describe('detectLanguage', () => {
  it('reads Arabic off the letters and asks no one', async () => {
    const text = new FakeText({});
    expect(
      await detectLanguage('أين الصيدلية؟', ['ar', 'tr'], text, 'm', 1_000),
    ).toBe('ar');
    // Latin letters in an Arabic pair can only be the other person.
    expect(
      await detectLanguage('Eczane nerede?', ['ar', 'tr'], text, 'm', 1_000),
    ).toBe('tr');
    expect(text.calls).toEqual([]);
  });

  it('asks a model when both languages use the same letters', async () => {
    const text = new FakeText({ ask: 'Turkish' });
    expect(
      await detectLanguage(
        'Merhaba, nasılsın?',
        ['de', 'tr'],
        text,
        'm',
        1_000,
      ),
    ).toBe('tr');
    expect(text.calls).toHaveLength(1);
    // One word is all the budget the question needs.
    expect(text.calls[0]?.numPredict).toBe(8);
  });

  it('accepts a name with punctuation and the wrong case', async () => {
    const text = new FakeText({ ask: ' GERMAN.' });
    expect(
      await detectLanguage('Wo ist die Tür?', ['de', 'tr'], text, 'm', 1_000),
    ).toBe('de');
  });

  it('refuses to invent a language nobody in the conversation speaks', async () => {
    const text = new FakeText({ ask: 'French' });
    expect(
      await detectLanguage('Où est la porte?', ['de', 'tr'], text, 'm', 1_000),
    ).toBeNull();
  });

  it('is null when the model cannot answer, rather than a coin toss', async () => {
    const text = new FakeText({ ask: new Error('Ollama 500') });
    expect(
      await detectLanguage('Merhaba', ['de', 'tr'], text, 'm', 1_000),
    ).toBeNull();
  });

  it('is null on a sentence with no letters in it', async () => {
    const text = new FakeText({});
    expect(
      await detectLanguage('123 …', ['de', 'tr'], text, 'm', 1_000),
    ).toBeNull();
    expect(text.calls).toEqual([]);
  });
});

describe('inputScript', () => {
  it('names the script of the letters that carry the sentence', () => {
    expect(inputScript('أين الصيدلية؟')).toBe('arabic');
    expect(inputScript('Wo ist die Tür?')).toBe('other');
  });

  it('is null when there are no letters to go by', () => {
    expect(inputScript('12345')).toBeNull();
    expect(inputScript('   ')).toBeNull();
  });

  it('follows the letters rather than a stray digit', () => {
    expect(inputScript('2 باب مفتوح')).toBe('arabic');
    expect(inputScript('Kapı 2 açık')).toBe('other');
  });
});

/* ------------------------------------------------------------------------ *
 * The answer
 * ------------------------------------------------------------------------ */

describe('translateSystem', () => {
  it('names both languages and forbids answering the sentence', () => {
    const system = translateSystem('tr', 'ar');
    expect(system).toContain('Turkish');
    expect(system).toContain('Arabic');
    expect(system).toContain('Do not answer it');
    expect(system).toContain('Output only the translation');
  });

  it('uses the built-in rules for an override that is empty or blank', () => {
    expect(translateSystem('tr', 'ar', '')).toBe(translateSystem('tr', 'ar'));
    expect(translateSystem('tr', 'ar', '   \n ')).toBe(
      translateSystem('tr', 'ar'),
    );
    expect(translateSystem('tr', 'ar', undefined)).toContain('Turkish');
    expect(translateSystem('tr', 'ar')).toBe(
      TRANSLATE_SYSTEM_DEFAULT.replaceAll('{{from}}', 'Turkish').replaceAll(
        '{{to}}',
        'Modern Standard Arabic',
      ),
    );
  });

  it('fills an edited rule where it wrote the placeholders', () => {
    const system = translateSystem(
      'tr',
      'ar',
      'Say it plainly. {{from}} in, {{to}} out, nothing else.',
    );
    expect(system).toBe(
      'Say it plainly. Turkish in, Modern Standard Arabic out, nothing else.',
    );
  });

  it('adds the two languages back to an edited rule that named neither', () => {
    const system = translateSystem('en', 'de', 'Keep the sentence short.');
    expect(system).toContain('Keep the sentence short.');
    expect(system).toContain('Translate from English into German.');
  });

  it('does not append a naming line to an edited rule that named one', () => {
    expect(translateSystem('en', 'de', 'Answer in {{to}}.')).toBe(
      'Answer in German.',
    );
  });
});

describe('checkTranslation', () => {
  it('accepts a sentence in the language that was asked for', () => {
    const got = checkTranslation(
      'Where is the door?',
      'Wo ist die Tür?',
      'en',
      'de',
    );
    expect(got).toEqual({
      text: 'Wo ist die Tür?',
      outcome: 'ok',
      raw: 'Wo ist die Tür?',
    });
  });

  it('drops a label the model put in front of the sentence', () => {
    expect(
      checkTranslation(
        'Where is the door?',
        'Translation: Wo ist die Tür?',
        'en',
        'de',
      ).text,
    ).toBe('Wo ist die Tür?');
    expect(
      checkTranslation(
        'Where is the door?',
        'Çeviri - Wo ist die Tür?',
        'en',
        'de',
      ).text,
    ).toBe('Wo ist die Tür?');
  });

  it('refuses an answer that mixes the two languages', () => {
    // Measured on the vision model, which is why the conversation asks a text model.
    expect(
      checkTranslation('Eczane nerede?', 'أينarmacy؟', 'tr', 'ar').outcome,
    ).toBe('language-mismatch');
    expect(
      checkTranslation('أين الصيدلية؟', 'Where is الصيدلية؟', 'ar', 'en')
        .outcome,
    ).toBe('language-mismatch');
  });

  it('is stricter than a caption about keeping the other language letters', () => {
    // A caption written in Arabic may keep a Latin brand name, because that is what
    // the sign said — ANSWER_SCRIPTS allows Latin beside Arabic for exactly that. A
    // translated sentence is not a sign, and a voice reads those letters as broken
    // words, so a translation may keep none of them.
    expect(
      checkTranslation('Eczane nerede?', 'أين pharmacy؟', 'tr', 'ar').outcome,
    ).toBe('language-mismatch');
  });

  it('refuses a commentary instead of a translation', () => {
    const talkative =
      'This sentence asks where the pharmacy is. A pharmacy is a shop that sells ' +
      'medicine, and you can find one on almost any street in the city.';
    expect(
      checkTranslation('Eczane nerede?', talkative, 'tr', 'en').outcome,
    ).toBe('too-much');
  });

  it('is not a word count a correct answer can fail', () => {
    // A short Turkish or German sentence unfolds into more English words. The band is
    // wide so that a faithful answer is never rejected for being wordy.
    const longer = 'Where is the pharmacy that is nearest to us around here?';
    expect(letters(longer)).toBeLessThanOrEqual(
      letters('Eczane nerede') * MAX_ANSWER_RATIO,
    );
    expect(checkTranslation('Eczane nerede?', longer, 'tr', 'en').outcome).toBe(
      'ok',
    );
  });

  it('treats the input returned unchanged as the model giving up', () => {
    expect(
      checkTranslation('Where is the door?', 'Where is the door?', 'en', 'de')
        .outcome,
    ).toBe('none');
  });

  it('does not call an answer a repeat when only the script changed', () => {
    expect(
      checkTranslation('Where is the door?', 'أين الباب؟', 'en', 'ar').outcome,
    ).toBe('ok');
  });

  it('refuses a refusal in any language, an empty answer, and a bare marker', () => {
    const answers = [
      '',
      '…',
      'I cannot translate that.',
      "I'm unable to translate this sentence.",
      'Ich kann das nicht übersetzen.',
      'Bunu çeviremiyorum.',
      'Bu cümleyi çeviremem.',
      'لا أستطيع الترجمة',
    ];
    for (const answer of answers) {
      expect(
        checkTranslation('Wo ist die Tür?', answer, 'de', 'en').outcome,
        answer,
      ).toBe('none');
    }
  });

  it('keeps a fragment long enough to be what was actually said', () => {
    // A typed turn can be one word, and one word is still what the person said.
    expect(checkTranslation('Zwei', 'iki', 'de', 'tr').outcome).toBe('ok');
  });
});

/* ------------------------------------------------------------------------ *
 * One turn
 * ------------------------------------------------------------------------ */

describe('Conversation', () => {
  it('turns a recording into two sentences', async () => {
    const t = talking({
      heard: 'Wo ist die Tür?',
      replies: { ask: 'German', translate: 'Where is the door?' },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns).toHaveLength(1);
    const turn = t.turns[0]!;
    expect(turn.text).toBe('Wo ist die Tür?');
    expect(turn.translation).toBe('Where is the door?');
    expect(turn.heard).toBe('de');
    expect(turn.answer).toBe('en');
    expect(turn.via).toBe('voice');
    expect(turn.speak).toBe(true);
    expect(turn.outcome).toBe('ok');
    expect(turn.transcribeModel).toBe('gemma4:e4b');
    expect(turn.translateModel).toBe('gemma4:e4b');
    expect(turn.seq).toBeGreaterThanOrEqual(turn.saidAt);
    expect(t.silent).toEqual([]);
    expect(t.errors).toEqual([]);
    // The page has to show this exchange before the next one arrives.
    expect(t.conversation.lastTurn).toBe(turn);
  });

  it('answers in the language the speaker did not use', async () => {
    const t = talking({
      heard: 'أين الصيدلية؟',
      replies: { translate: 'Eczane nerede?', vowel: 'أين الصيدلية؟' },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns[0]).toMatchObject({
      heard: 'ar',
      answer: 'tr',
      speak: true,
    });
    // Arabic letters settle the direction, so the question is never asked.
    expect(t.text.callsOf('ask')).toEqual([]);
  });

  it('vowels an Arabic answer so a voice reads it correctly', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: { translate: 'أين الصيدلية؟', vowel: 'أَيْنَ الصَّيْدَلِيَّةُ؟' },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.text.callsOf('vowel')).toHaveLength(1);
    expect(t.turns[0]?.translation).toBe('أَيْنَ الصَّيْدَلِيَّةُ؟');
  });

  it('leaves a sentence written in Latin letters alone', async () => {
    const t = talking({
      heard: 'Wo ist die Tür?',
      replies: { ask: 'German', translate: 'Where is the door?' },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns).toHaveLength(1);
    expect(t.text.callsOf('vowel')).toEqual([]);
  });

  it('asks which language a Latin sentence is in, and follows the answer', async () => {
    const t = talking({
      heard: 'Merhaba, nasılsın?',
      replies: { ask: 'Turkish', translate: 'Hallo, wie geht es dir?' },
      settings: { languages: ['de', 'tr'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.text.callsOf('ask')).toHaveLength(1);
    expect(t.turns[0]).toMatchObject({ heard: 'tr', answer: 'de' });
  });

  it('names a turn by the language when the host names no one', async () => {
    const t = talking({
      heard: 'Wo ist die Tür?',
      replies: { ask: 'German', translate: 'Where is the door?' },
    });
    await t.conversation.say({ audio: Buffer.from('wav'), speaker: '  ' });
    expect(t.turns[0]?.speaker).toBe('German');

    await t.conversation.say({ text: 'Wo ist die Tür?', speaker: 'Amira' });
    expect(t.turns[1]?.speaker).toBe('Amira');
  });

  it('takes typed words without touching the audio model', async () => {
    const t = talking({
      replies: { ask: 'German', translate: 'Where is the door?' },
    });
    await t.conversation.say({ text: 'Wo ist die Tür?' });

    expect(t.speech).toBeNull();
    expect(t.turns[0]).toMatchObject({
      via: 'text',
      heard: 'de',
      text: 'Wo ist die Tür?',
    });
  });

  it('numbers turns upward, past what an earlier conversation used', async () => {
    const t = talking({ replies: { ask: 'German', translate: 'Thank you' } });
    await t.conversation.say({ text: 'Danke' });
    await t.conversation.say({ text: 'Bitte' });
    const later = talking({ replies: { ask: 'German', translate: 'Hello' } });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1_000);
    await later.conversation.say({ text: 'Hallo' });
    vi.mocked(Date.now).mockRestore();

    const [first, second] = t.turns.map((turn) => turn.seq);
    expect(second).toBeGreaterThan(first!);
    expect(later.turns[0]!.seq).toBeGreaterThan(second!);
    expect(t.conversation.lastTurn?.seq).toBe(second);
  });

  it('retunes the conversation for the next turn', async () => {
    const t = talking({
      replies: { ask: 'German', translate: 'Eczane nerede?' },
    });
    await t.conversation.say({ text: 'Wo ist die Tür?' });
    expect(t.turns[0]).toMatchObject({ heard: 'de', answer: 'en' });

    t.conversation.update({ languages: ['ar', 'tr'] });
    await t.conversation.say({ text: 'أين الباب؟' });
    // The same page, now holding the two people who opened it.
    expect(t.turns[1]).toMatchObject({
      heard: 'ar',
      answer: 'tr',
      translation: 'Eczane nerede?',
    });
    expect(t.conversation.settings.languages).toEqual(['ar', 'tr']);
  });

  it('takes the page order for a turn that gives it no letters to read', async () => {
    const t = talking({ replies: { translate: 'two' } });
    await t.conversation.say({ text: '2' });

    expect(t.turns[0]).toMatchObject({
      heard: 'de',
      answer: 'en',
      translation: 'Two',
    });
    expect(t.text.callsOf('ask')).toEqual([]);
    expect(t.errors).toEqual([]);
  });
});

/* ------------------------------------------------------------------------ *
 * A turn that is not spoken
 * ------------------------------------------------------------------------ */

describe('Conversation without an answer', () => {
  it('calls a press with no words in it a silent turn, and asks no model', async () => {
    for (const heard of ['', '   ', '...', '42']) {
      const t = talking({ heard, replies: { translate: 'nope' } });
      await t.conversation.say({ audio: Buffer.from('wav') });

      expect(t.turns, JSON.stringify(heard)).toEqual([]);
      expect(t.silent, JSON.stringify(heard)).toHaveLength(1);
      expect(t.silent[0]?.reason).toBe('silent');
      expect(t.errors).toEqual([]);
      expect(t.text.calls).toEqual([]);
    }
  });

  it('calls a room that stayed quiet a silent turn', async () => {
    const t = talking({ replies: { translate: 'nope' } });
    await t.conversation.say({});

    expect(t.silent).toHaveLength(1);
    expect(t.silent[0]).toMatchObject({
      reason: 'silent',
      latencyMs: 0,
      via: 'voice',
    });
  });

  it('keeps a turn the model refused to answer, and does not speak it', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: { translate: 'I cannot translate that.' },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.silent).toEqual([]);
    expect(t.turns).toEqual([
      expect.objectContaining({
        text: 'Eczane nerede?',
        translation: null,
        speak: false,
        outcome: 'none',
      }),
    ]);
  });

  it('does not speak an answer in the wrong script', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: { translate: 'أينarmacy؟' },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns).toEqual([
      expect.objectContaining({
        heard: 'tr',
        answer: 'ar',
        translation: null,
        speak: false,
        outcome: 'language-mismatch',
      }),
    ]);
  });

  it('does not speak a paragraph that was asked for one sentence', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: {
        translate:
          'هذا السؤال يسأل عن المكان الذي يمكن فيه شراء الدواء من الصيدلية ' +
          'القريبة من هنا اليوم ولا يحتاج إلى أكثر من ذلك',
      },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns[0]).toMatchObject({
      speak: false,
      outcome: 'too-much',
      translation: null,
    });
  });
});

/* ------------------------------------------------------------------------ *
 * A turn that failed
 * ------------------------------------------------------------------------ */

describe('Conversation failures', () => {
  it('reports a model that cannot listen, naming the stage', async () => {
    const t = talking({
      heard: new TranscribeError(
        'audio-unsupported',
        'this model does not support audio input',
      ),
      replies: { translate: 'unused' },
    });
    await expect(
      t.conversation.say({ audio: Buffer.from('wav') }),
    ).resolves.toBeUndefined();

    expect(t.turns).toEqual([]);
    expect(t.silent).toEqual([]);
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]?.ctx.stage).toBe('transcribe');
    expect(t.errors[0]?.err).toBeInstanceOf(TranscribeError);
  });

  it('reports a text model that did not answer', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: new Error('500') },
      settings: { languages: ['de', 'tr'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns).toEqual([]);
    expect(t.errors[0]).toMatchObject({
      ctx: { stage: 'translate', heard: 'tr', answer: 'de' },
    });
  });

  it('refuses to guess a language it cannot place', async () => {
    const t = talking({ heard: 'Bonjour', replies: { ask: 'French' } });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns).toEqual([]);
    expect(t.errors[0]?.ctx.stage).toBe('translate');
    expect(t.errors[0]?.err.message).toContain('Bonjour');
  });

  it('says so when no audio model is configured, instead of pretending to listen', async () => {
    const t = talking({ replies: { translate: 'x' } });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.errors[0]?.ctx.stage).toBe('transcribe');
    expect(t.errors[0]?.err.message).toMatch(/speech model/i);
  });

  it('holds one turn at a time and releases it afterwards', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: 'Hallo' },
      settings: { languages: ['de', 'tr'] },
    });
    const running = t.conversation.say({ audio: Buffer.from('wav') });
    expect(t.conversation.busy).toBe(true);
    await expect(t.conversation.say({ text: 'second' })).rejects.toThrow(
      /in progress/i,
    );

    await running;
    expect(t.conversation.busy).toBe(false);
    // A refused press leaves nothing in the record beyond the turn it was answering.
    expect(t.turns).toHaveLength(1);
    await t.conversation.say({ text: 'second' });
    expect(t.turns).toHaveLength(2);
  });

  it('never lets a turn come back as a rejection', async () => {
    const t = talking({ heard: new Error('boom'), replies: {} });
    await expect(
      t.conversation.say({ audio: Buffer.from('wav') }),
    ).resolves.toBeUndefined();
    expect(t.errors).toHaveLength(1);
  });

  it('survives a host that subscribed to nothing', async () => {
    const conversation = new Conversation({
      speech: microphone(new Error('boom')),
      text: new FakeText({}),
      settings: settings(),
    });
    await expect(
      conversation.say({ audio: Buffer.from('wav') }),
    ).resolves.toBeUndefined();
  });
});

/* ------------------------------------------------------------------------ *
 * What a turn is made of
 * ------------------------------------------------------------------------ */

describe('ConversationTurn', () => {
  it('carries the models and the timing a page needs to explain a slow turn', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: 'Hallo' },
      settings: { languages: ['de', 'tr'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });
    const turn = t.turns[0]!;

    expect(turn.latencyMs).toBeGreaterThanOrEqual(0);
    expect(turn.saidAt).toBeGreaterThan(1_700_000_000_000);
    // The record stores what was said, so both halves have to be in the event.
    expect(Object.keys(turn).sort()).toEqual(
      [
        'answer',
        'heard',
        'latencyMs',
        'outcome',
        'readyAt',
        'saidAt',
        'seq',
        'speak',
        'speaker',
        'steps',
        'text',
        'translateModel',
        'transcribeModel',
        'translation',
        'via',
      ].sort(),
    );
  });

  it('lists only the stages that asked a model, after the waits of the host', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: 'Hallo' },
      settings: { languages: ['de', 'tr'] },
    });
    await t.conversation.say({
      audio: Buffer.from('wav'),
      waits: [{ step: 'end-of-speech', ms: 700 }],
    });
    const turn = t.turns[0]!;

    expect(turn.steps.map((s) => [s.step, s.model])).toEqual([
      ['end-of-speech', undefined],
      ['hear', 'gemma4:e4b'],
      ['language', 'gemma4:e4b'],
      ['answer', 'gemma4:e4b'],
    ]);
    expect(turn.latencyMs).toBeGreaterThanOrEqual(700);
  });

  it('gives the heard words before it asks for the answer', async () => {
    const t = talking({
      replies: { translate: new Error('gone') },
      settings: { languages: ['ar', 'de'] },
    });
    const heard: [string, number][] = [];
    t.conversation.on('heard', (h) =>
      heard.push([h.text, t.text.callsOf('translate').length]),
    );
    await t.conversation.say({ text: 'مرحبا' });
    expect(heard).toEqual([['مرحبا', 0]]);
    expect(t.turns).toEqual([]);
  });
});

/* ------------------------------------------------------------------------ *
 * The stage table
 * ------------------------------------------------------------------------ */

describe('TRANSLATE_STAGES', () => {
  it('gives every stage a runner, and no runner anything else', () => {
    expect(STAGE_ORDER).toEqual(Object.keys(TRANSLATE_STAGES));
    expect(Object.keys(STAGE_RUNNERS).sort()).toEqual([...STAGE_ORDER].sort());
    for (const stage of STAGE_ORDER) {
      expect(STAGE_RUNNERS[stage]).toBeTypeOf('function');
    }
  });

  it('names every stage in words a person can read', () => {
    for (const stage of STAGE_ORDER) {
      const label = TRANSLATE_STAGES[stage].label;
      expect(label).toBe(label.trim());
      expect(label).not.toBe('');
    }
  });

  it('knows which names are stages', () => {
    expect(isTranslateStage('hear')).toBe(true);
    expect(isTranslateStage('translate')).toBe(false);
    expect(isTranslateStage(7)).toBe(false);
  });

  it("gives a stage that calls no model no time, and the answer the turn's own", () => {
    const turn = { timeoutMs: 9_000 };
    expect(stageBudgetMs('quiet-test', turn, 1_000)).toBe(0);
    expect(stageBudgetMs('clean', turn, 1_000)).toBe(0);
    // The answer runs on the conversation's timeout, capped by what is left.
    expect(stageBudgetMs('answer', turn, 30_000)).toBe(9_000);
    expect(stageBudgetMs('answer', turn, 2_000)).toBe(2_000);
    expect(stageBudgetMs('answer', turn, -10)).toBe(0);
    // Naming the language has its own ceiling, shorter than the answer's: it
    // decides whether the long call is worth making at all.
    const naming = stageBudgetMs('language', turn, 30_000);
    expect(naming).toBeGreaterThan(0);
    expect(naming).toBeLessThan(9_000);
  });

  it('lists the models a turn needs, in the order a turn meets them', () => {
    expect(stageModels()).toEqual(['transcribe', 'turn']);
    expect(stageModels({ vowelMarks: true })).toEqual([
      'transcribe',
      'turn',
      'vowels',
    ]);
  });

  it('counts a model once when two stages name the same one', () => {
    const plain = { transcribe: 'listen:1b', answer: 'answer:1b' };
    expect(turnModelCount(plain, { vowelMarks: false })).toBe(2);
    // A name that repeats the answer model is not a second model to load.
    expect(
      turnModelCount(
        { ...plain, language: 'answer:1b' },
        { vowelMarks: false },
      ),
    ).toBe(2);
    expect(
      turnModelCount(
        { ...plain, language: 'tiny:0.5b' },
        { vowelMarks: false },
      ),
    ).toBe(3);
    // An empty name is no model, not a model with no letters in its name.
    expect(
      turnModelCount({ ...plain, language: '   ' }, { vowelMarks: true }),
    ).toBe(2);
  });

  it('counts the voweller only when the Arabic pass is on', () => {
    const names = {
      transcribe: 'listen:1b',
      answer: 'answer:1b',
      vowels: 'voweller:1b',
    };
    expect(turnModelCount(names, { vowelMarks: false })).toBe(2);
    expect(turnModelCount(names, { vowelMarks: true })).toBe(3);
    // One machine holds three warm at most: to hear, to name and answer, to
    // vowel. That is what the shipped defaults ask for, and it is the cap.
    expect(MAX_TURN_MODELS).toBe(
      turnModelCount(
        { transcribe: 'listen:1b', answer: 'answer:1b', vowels: 'vowels:1b' },
        { vowelMarks: true },
      ),
    );
  });

  it('holds a sentence back only at the stage that has one to hold', () => {
    const withheld = STAGE_ORDER.filter(
      (stage) => TRANSLATE_STAGES[stage].fallback === 'unsaid',
    );
    expect(withheld).toEqual(['check']);
  });

  it('tries a second engine only where a second engine exists', () => {
    const seconds = STAGE_ORDER.filter(
      (stage) => TRANSLATE_STAGES[stage].secondEngine,
    );
    expect(seconds).toEqual(['vowelling']);
  });
});

/* ------------------------------------------------------------------------ *
 * Which model each stage asks
 * ------------------------------------------------------------------------ */

describe('the model behind each stage', () => {
  it('asks the answer model for the language and the answer', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: 'Hallo' },
      settings: { languages: ['de', 'tr'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.text.callsOf('ask').map((c) => c.model)).toEqual(['gemma4:e4b']);
    expect(t.text.callsOf('translate').map((c) => c.model)).toEqual([
      'gemma4:e4b',
    ]);
  });

  it('asks the named model for the language, and still the answer model for the answer', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: 'Hallo' },
      settings: { languages: ['de', 'tr'], languageModel: 'tiny:0.5b' },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.text.callsOf('ask').map((c) => c.model)).toEqual(['tiny:0.5b']);
    expect(t.text.callsOf('translate').map((c) => c.model)).toEqual([
      'gemma4:e4b',
    ]);
    expect(t.turns[0]).toMatchObject({ heard: 'tr', answer: 'de' });
  });

  it('asks the voweller for the vowel marks', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: { translate: 'أين الصيدلية؟', vowel: 'أَيْنَ الصَّيْدَلِيَّةُ؟' },
      settings: { languages: ['tr', 'ar'], tashkeelModel: 'voweller:1b' },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.text.callsOf('vowel').map((c) => c.model)).toEqual([
      'voweller:1b',
    ]);
    expect(t.turns[0]?.translation).toBe('أَيْنَ الصَّيْدَلِيَّةُ؟');
  });

  it('gives each call the budget its stage has', async () => {
    const t = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: 'Hallo' },
      settings: { languages: ['de', 'tr'], timeoutMs: 12_000 },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    const naming = t.text.callsOf('ask')[0]!;
    const answering = t.text.callsOf('translate')[0]!;
    // The turn keeps a little of its timeout in hand to say why it stopped, so
    // both calls are under 12 seconds; the answer gets the rest of it, and the
    // language stage keeps its own shorter ceiling.
    expect(naming.timeoutMs).toBeGreaterThan(4_000);
    expect(naming.timeoutMs).toBeLessThanOrEqual(
      stageBudgetMs('language', { timeoutMs: 12_000 }, 12_000),
    );
    expect(answering.timeoutMs).toBeGreaterThan(naming.timeoutMs);
    expect(answering.timeoutMs).toBeLessThan(12_000);
  });

  it('does not call a later stage once the turn has spent its time', async () => {
    // A recording that took the whole turn is not followed by two more model
    // calls the person will not hear the result of in time.
    const speech = {
      model: 'gemma4:e4b',
      transcribe: async () => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        return 'Merhaba';
      },
      update: () => {},
    } as unknown as OllamaTranscriber;
    const text = new FakeText({ ask: 'Turkish', translate: 'Hallo' });
    const conversation = new Conversation({
      speech,
      text,
      settings: settings({ languages: ['de', 'tr'], timeoutMs: 2_500 }),
    });
    const errors: TurnFailure[] = [];
    conversation.on('error', (_err, ctx) => errors.push(ctx));
    await conversation.say({ audio: Buffer.from('wav') });

    expect(text.calls).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.step).toBe('language');
  });
});

/* ------------------------------------------------------------------------ *
 * What a stage that did not produce is worth
 * ------------------------------------------------------------------------ */

describe('the fallback of each stage', () => {
  it('ends a turn in silence when nothing survived the clean-up', async () => {
    const t = talking({ replies: { translate: 'nope' } });
    // Typed, because a voice that heard only markup fails earlier, at the test
    // for whether anyone spoke at all.
    await t.conversation.say({ text: '**' });

    expect(t.turns).toEqual([]);
    expect(t.silent).toHaveLength(1);
    expect(t.errors).toEqual([]);
    expect(t.text.calls).toEqual([]);
  });

  it('keeps the sentence when the voweller is not there', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: {
        translate: 'أين الصيدلية؟',
        vowel: new Error('the voweller is not loaded'),
      },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    // The answer without its vowel marks is still the answer.
    expect(t.turns[0]).toMatchObject({
      translation: 'أين الصيدلية؟',
      speak: true,
      outcome: 'ok',
    });
    expect(t.errors).toEqual([]);
  });

  it('names the stage that broke, in the half of the turn it belongs to', async () => {
    const heard = talking({
      heard: new TranscribeError(
        'audio-unsupported',
        'this model does not support audio input',
      ),
    });
    await heard.conversation.say({ audio: Buffer.from('wav') });
    expect(heard.errors[0]?.ctx).toMatchObject({
      step: 'hear',
      stage: 'transcribe',
    });

    const unnamed = talking({ heard: 'Bonjour', replies: { ask: 'French' } });
    await unnamed.conversation.say({ audio: Buffer.from('wav') });
    expect(unnamed.errors[0]?.ctx).toMatchObject({
      step: 'language',
      stage: 'translate',
    });

    const silent = talking({
      heard: 'Merhaba',
      replies: { ask: 'Turkish', translate: new Error('500') },
      settings: { languages: ['de', 'tr'] },
    });
    await silent.conversation.say({ audio: Buffer.from('wav') });
    expect(silent.errors[0]?.ctx).toMatchObject({
      step: 'answer',
      stage: 'translate',
    });
  });

  it('keeps a refused answer as a turn and says which rule refused it', async () => {
    const t = talking({
      heard: 'Eczane nerede?',
      replies: { translate: 'I cannot translate that.' },
      settings: { languages: ['tr', 'ar'] },
    });
    await t.conversation.say({ audio: Buffer.from('wav') });

    expect(t.turns[0]).toMatchObject({
      text: 'Eczane nerede?',
      translation: null,
      speak: false,
      outcome: 'none',
    });
    expect(t.statuses).toEqual([
      `The answer was not spoken: ${CHECK_RULES.refused}.`,
    ]);
    expect(t.errors).toEqual([]);
  });
});

/** Letters only, so a size test is counted the way the rule counts it. */
function letters(text: string): number {
  return text.replace(/[^\p{L}\p{N}]/gu, '').length;
}
