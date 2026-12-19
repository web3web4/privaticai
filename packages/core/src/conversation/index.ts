/**
 * A spoken conversation between two people who share no language.
 *
 * This is the one output of the system with no camera frame in it. Someone says a
 * sentence; it is read back by a speech model, worked into the other language by a
 * text model, and both halves are emitted so a host can speak them with a pause
 * between. Nothing here speaks, opens a microphone, or writes a file: like
 * {@link Engine}, it takes input and emits events.
 *
 * The pair of languages is a property of the conversation, not of a session's
 * language setting. {@link Engine}'s `language` decides what a blind user is told
 * about their surroundings; here each turn carries the two languages of the two
 * people talking, and either of them may speak next.
 */
import { EventEmitter } from 'node:events';
import { createLogger } from '../logger.js';
import type {
  ConversationTurn,
  SpokenLanguage,
  TashkeelEngine,
  TurnOutcome,
} from '../types.js';
import type { OllamaTextClient } from '../vision/ollama.js';
import { addTashkeel, TASHKEEL_TIMEOUT_MS } from '../vision/tashkeel.js';
import { inputScript, normalizeForSpeech } from '../vision/prompts.js';
import type { OllamaTranscriber } from '../llm/transcribe.js';
import { detectLanguage } from './language.js';
import { checkTranslation, translateSystem } from './translate.js';

const log = createLogger('conversation');

/** So a host that holds a conversation needs one import for both. */
export type {
  ConversationTurn,
  SpokenLanguage,
  TurnOutcome,
} from '../types.js';

/** The two languages of one conversation. */
export type LanguagePair = [SpokenLanguage, SpokenLanguage];

export interface ConversationSettings {
  /** The two languages, in the order the page shows them. */
  languages: LanguagePair;
  /** Model that reads audio. Must accept audio, or every turn fails. */
  transcribeModel: string;
  /** Model that rewrites a sentence in the other language. */
  translateModel: string;
  /** Model that adds the Arabic vowel marks to an Arabic answer. */
  tashkeelModel: string;
  /** Which vowel engine is tried first for an Arabic answer. */
  tashkeelEngine: TashkeelEngine;
  /** How long each model call is given. */
  timeoutMs: number;
}

export interface ConversationOptions {
  /** `null` where no audio model is configured: the host must refuse a turn. */
  speech: OllamaTranscriber | null;
  /** The client a text pass is made through. `null` closes the conversation too. */
  text: OllamaTextClient | null;
  settings: ConversationSettings;
}

/**
 * A press that heard nothing: nothing said, or a recording of a room that stayed
 * quiet. Every other reason a turn says nothing travels on the turn itself, because
 * only a press with no words in it has no sentence to show.
 */
export interface SilentTurn {
  seq: number;
  reason: 'silent';
  heard: SpokenLanguage;
  answer: SpokenLanguage;
  latencyMs: number;
  via: 'voice' | 'text';
}

/** What went wrong, and where. */
export interface TurnFailure {
  seq: number;
  stage: 'transcribe' | 'translate';
  heard: SpokenLanguage;
  answer: SpokenLanguage;
  via: 'voice' | 'text';
}

export declare interface Conversation {
  on<E extends keyof ConversationEvents>(
    event: E,
    listener: ConversationEvents[E],
  ): this;
  emit<E extends keyof ConversationEvents>(
    event: E,
    ...args: Parameters<ConversationEvents[E]>
  ): boolean;
}

export interface ConversationEvents {
  /**
   * One thing one person said, checked or refused. `speak` is the whole speech rule:
   * a host says `text` and then `translation` when it is true, and nothing at all
   * when it is not. `outcome` explains a turn that stayed quiet, to a page and to
   * the record, both of which show every turn.
   */
  turn: (turn: ConversationTurn) => void;
  /** A press that heard no words. */
  silent: (info: SilentTurn) => void;
  /** A model call failed. */
  error: (err: Error, ctx: TurnFailure) => void;
  /** A line for a status log. */
  status: (message: string) => void;
}

/** One thing one person said. */
export interface TurnInput {
  /** A 16 kHz mono PCM WAV, from `decodeToWav16kMono()`. */
  audio?: Buffer;
  /** What was typed, when there was no microphone. Takes precedence over `audio`. */
  text?: string;
  /** Who spoke, as the page should name them. Defaults to the language they used. */
  speaker?: string;
}

export class Conversation extends EventEmitter {
  private seq = 0;
  private working: Promise<void> | null = null;
  private last: ConversationTurn | null = null;
  /**
   * The exchange a listener most recently saw. A page that opens mid-conversation
   * renders this instead of waiting for the next turn.
   */
  get lastTurn(): ConversationTurn | null {
    return this.last;
  }

  constructor(private opts: ConversationOptions) {
    super();
    // Like the frame loop, one missed turn must not be an unhandled rejection.
    this.on('error', () => {});
  }

  get settings(): ConversationSettings {
    return this.opts.settings;
  }

  /** True while a turn is being read and answered. A second press is refused. */
  get busy(): boolean {
    return this.working !== null;
  }

  /** Retune the conversation: the languages, or which model answers. */
  update(settings: Partial<ConversationSettings>): void {
    this.opts.settings = { ...this.opts.settings, ...settings };
  }

  /**
   * Read one sentence, answer it in the other language, and emit the turn.
   *
   * Resolves when the turn is finished, spoken or not; every failure arrives as an
   * event, and never as a rejection. Two turns at once is a bug in a host rather
   * than a decision to make, so the second caller is told to wait.
   */
  say(input: TurnInput): Promise<void> {
    if (this.working)
      return Promise.reject(new Error('A turn is already in progress'));
    this.working = this.run(input).finally(() => {
      this.working = null;
    });
    return this.working;
  }

  private async run(input: TurnInput): Promise<void> {
    const s = this.opts.settings;
    const transcriber = this.opts.speech;
    const writer = this.opts.text;
    const seq = ++this.seq;
    const saidAt = Date.now();
    const started = Date.now();
    const via: 'voice' | 'text' = input.text !== undefined ? 'text' : 'voice';
    const [first, second] = s.languages;
    // Until the language is known, the page's own order is the guess: the first is
    // the person who opened the page, so most turns are theirs.
    let heard: SpokenLanguage = first;
    let answer: SpokenLanguage = second;
    const fail = (err: Error, stage: TurnFailure['stage']): void => {
      log.debug(`turn ${seq} failed in ${stage}: ${err.message}`);
      this.emit('error', err, { seq, stage, heard, answer, via });
    };
    const quiet = (latencyMs = Date.now() - started): void => {
      this.emit('silent', {
        seq,
        reason: 'silent',
        heard,
        answer,
        latencyMs,
        via,
      });
    };

    // 1. Words. A recording that says nothing is a silent turn rather than an
    // error: a cough, a knocked table, a room that stayed quiet.
    let raw: string;
    if (input.text !== undefined) {
      raw = input.text;
    } else if (input.audio) {
      if (!transcriber) {
        fail(
          new Error(
            'No speech model is configured, so a recording cannot be read',
          ),
          'transcribe',
        );
        return;
      }
      try {
        // The hint is the page's own language. A wrong hint costs an accuracy
        // point and not the turn: the language is settled again below, from what
        // actually arrived.
        raw = await transcriber.transcribe(input.audio, first);
      } catch (e) {
        fail(e instanceof Error ? e : new Error(String(e)), 'transcribe');
        return;
      }
    } else {
      quiet(0);
      return;
    }
    // A model listening to a cough or a knocked table answers with nothing, with
    // punctuation, or with the room written down: `(noise)`. Letters are what a
    // sentence in either language is made of, and brackets are what a model puts
    // around a sound — a person does not speak them, and a one-word answer like
    // «Nothing» is worth translating. Typed words are taken as they stand: a person
    // who typed «42» means it, and nothing about that needs a model call.
    const said = raw.trim();
    if (
      !said ||
      ROOM_SOUND.test(said) ||
      (via === 'voice' && !inputScript(said))
    ) {
      quiet();
      return;
    }
    if (!writer) {
      fail(
        new Error('No text model is configured, so nothing can be answered'),
        'translate',
      );
      return;
    }

    // 2. Which person said it. Decided on the words as they arrived, because the
    // clean-up below depends on the language: the same letters mean different things,
    // and an Arabic sentence must keep its vowel marks. A turn with no letters in it
    // at all — a typed «42» — keeps the page's own order, because that is the only
    // evidence there is about who meant it.
    if (inputScript(raw)) {
      const named = await detectLanguage(
        said,
        s.languages,
        writer,
        s.translateModel,
        5_000,
      );
      if (!named) {
        fail(
          new Error(`Could not tell which language "${trim(said)}" is in`),
          'translate',
        );
        return;
      }
      heard = named;
      answer = heard === first ? second : first;
    }
    // The words as the person said them, cleaned for a voice and not otherwise
    // rewritten: what arrives is already the content, so the caption rule that takes
    // an opener off the front would take the subject off a sentence.
    const source = normalizeForSpeech(said, heard);
    if (!sayable(source)) {
      quiet();
      return;
    }

    // 3. The same sentence for the other person.
    let translation: string | null = null;
    let outcome: TurnOutcome = 'ok';
    try {
      const said = await writer.textPass({
        system: translateSystem(heard, answer),
        prompt: source,
        model: s.translateModel,
        timeoutMs: s.timeoutMs,
      });
      const checked = checkTranslation(source, said, heard, answer);
      translation = checked.text;
      if (checked.outcome !== 'ok') outcome = checked.outcome;
    } catch (e) {
      fail(e instanceof Error ? e : new Error(String(e)), 'translate');
      return;
    }

    // 4. An Arabic answer is vowelised the same way a caption is, or a voice reads
    // it with guessed vowels.
    if (translation && answer === 'ar') {
      translation = await addTashkeel(
        translation,
        writer,
        s.tashkeelModel,
        TASHKEEL_TIMEOUT_MS,
        s.tashkeelEngine,
      );
    }

    // Only an answer that passed every check is spoken. A refused one is still a
    // record of what the person said, so it stays a turn with `speak` false: the page
    // shows the sentence beside the reason nothing came back, and the turn is not
    // silently missing from the record.
    const spoken = outcome === 'ok' && translation !== null;
    const turn: ConversationTurn = {
      seq,
      saidAt,
      speaker: input.speaker?.trim() || LANGUAGE_LABELS[heard],
      text: source,
      translation: spoken ? translation : null,
      heard,
      answer,
      latencyMs: Date.now() - started,
      transcribeModel: this.opts.speech?.model ?? '',
      translateModel: s.translateModel,
      speak: spoken,
      outcome,
      via,
    };
    this.last = turn;
    this.emit('turn', turn);
  }
}

/**
 * An audio model writing down what the room sounded like instead of what someone said:
 * `(noise)`, `[inaudible]`, `(silence)`. Brackets are the mark of it — a person does
 * not speak them, and a bare word like «Nothing» may well be what was answered.
 */
const ROOM_SOUND = /^[([]\s*[^\])]*\s*[)\]]$/u;

/** Anything at all a voice could read: a letter or a digit. */
function sayable(text: string): boolean {
  return /\p{L}|\p{N}/u.test(text);
}

/** How a turn is labelled when no host named the speaker. */
const LANGUAGE_LABELS: Record<SpokenLanguage, string> = {
  en: 'English',
  de: 'German',
  ar: 'Arabic',
  tr: 'Turkish',
};

/** A short form of a sentence for a log or a status line. */
function trim(text: string): string {
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}
