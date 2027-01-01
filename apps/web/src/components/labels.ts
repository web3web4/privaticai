/**
 * The couple of strings the HUD derives from server data.
 *
 * They live apart from the components because the interesting part is *when*
 * each one appears, and that is worth testing without a DOM. In particular the
 * source label: the state snapshot arrives before the engine has opened a
 * source, so the placeholder is normal on first paint and must be replaced by
 * the live label the moment the engine reports one.
 */
import type {
  CaptionOutcome,
  ConversationTurn,
  PipelineStep,
  SegmentInfo,
  SessionGap,
  SpokenLanguage,
  StepTiming,
  VowellerOutcome,
} from '@web3web4/privatic-core/types';
import { SOURCE_PENDING, type StatsDto } from '../shared/protocol';

const STEP_NAMES: Record<PipelineStep, string> = {
  'end-of-speech': 'wait for quiet',
  upload: 'upload',
  decode: 'convert recording',
  queue: 'wait in line',
  look: 'vision model',
  repair: 'second try (mixed scripts)',
  hear: 'speech to text',
  language: 'find the language',
  rewrite: 'to standard form',
  answer: 'translation',
  vowelling: 'vowel marks',
  'speech-start': 'voice start',
};

export function spanLabel(ms: number): string {
  return ms < 100 ? 'under 0.1 s' : `${(ms / 1000).toFixed(1)} s`;
}

/** How much was said: the length of the audio, not of the work on it. */
export function audioLabel(ms: number): string {
  return `${spanLabel(ms)} of audio`;
}

/** A load shorter than this is the server answering, not a model being loaded. */
const NOTABLE_LOAD_MS = 100;

/**
 * One step's own time, with the time inside it when there is one.
 *
 * The model is left out: the place that names the step without naming who did
 * it is a summary, and a summary already carries more numbers than a reader
 * came for.
 */
export function stepTimeLabel(step: StepTiming): string {
  const load =
    step.loadMs !== undefined && step.loadMs >= NOTABLE_LOAD_MS
      ? ` (model load ${spanLabel(step.loadMs)})`
      : '';
  return `${STEP_NAMES[step.step]} ${spanLabel(step.ms)}${load}`;
}

export function stepLabel(step: StepTiming): string {
  return [stepTimeLabel(step), ...(step.model ? [step.model] : [])].join(' · ');
}

const VOWELLER_OUTCOME_LABELS: Record<VowellerOutcome, string> = {
  contributed: 'contributed',
  'not-installed': 'not installed',
  loading: 'loading',
  'load-failed': 'could not load',
  'not-ready': 'not ready',
  'too-long': 'sentence exceeds model limit',
  'timed-out': 'timed out',
  busy: 'busy after a timeout',
  rejected: 'answer rejected by guards',
  'request-failed': 'request failed',
};

export function stepVowellers(step: StepTiming): string[] {
  return (step.vowellers ?? []).map(
    ({ engine, outcome }) => `${engine}: ${VOWELLER_OUTCOME_LABELS[outcome]}`,
  );
}

/** A step in the words a person uses for it. */
export function stepName(step: StepTiming): string {
  return STEP_NAMES[step.step];
}

/**
 * What did a step: the model or engine asked, and how much of the time went on
 * loading it.
 */
export function stepDoer(step: StepTiming): string | undefined {
  const load =
    step.loadMs !== undefined && step.loadMs >= NOTABLE_LOAD_MS
      ? `including ${spanLabel(step.loadMs)} to load it`
      : undefined;
  return [step.model, load].filter(Boolean).join(', ') || undefined;
}

/**
 * When a caption reached the screen, counted from the end of the speech. The
 * voice starts afterwards, so its time is taken out of the end-to-end figure.
 */
export function shownNote(caption: {
  readyAt?: number;
  latencyMs: number;
  steps: readonly StepTiming[];
}): string | undefined {
  if (caption.readyAt === undefined) return undefined;
  const voice =
    caption.steps.find((step) => step.step === 'speech-start')?.ms ?? 0;
  return `Shown ${spanLabel(caption.latencyMs - voice)} after the speaker stopped, at ${clockTime(caption.readyAt)}.`;
}

/**
 * Re-exported so components can import all of their labels from one place. The
 * real definition lives in `shared/protocol.ts`, which the server also uses to
 * build `StatsDto.source` — one string, one place.
 */
export { SOURCE_PENDING };

/**
 * Where the frames are coming from, preferring the live value from `stats`
 * because `state` is only sent when a tab connects.
 */
export function sourceLabel(
  stats: StatsDto | null | undefined,
  fallback?: string,
): string {
  // `||`, not `??`: an empty source id is as uninformative as a missing one.
  return stats?.source || fallback || SOURCE_PENDING;
}

/**
 * How each recorded outcome reads in the history views.
 *
 * A stored row is for someone inspecting the system, so the words say what
 * happened to the frame rather than what the engine counted. Unknown values are
 * shown as-is: a file written by an older build still has to be readable.
 */
const OUTCOME_LABEL: Record<string, string> = {
  description: 'described',
  'no-result': 'nothing to say',
  empty: 'no usable text',
  deduped: 'same as previous',
  error: 'model failed',
};

export function outcomeLabel(outcome: string): string {
  return OUTCOME_LABEL[outcome] ?? outcome;
}

/** Filter choices, in the order an analysis reaches them. */
export const OUTCOME_OPTIONS: string[] = Object.keys(OUTCOME_LABEL);

/**
 * How each turn reads on a page.
 *
 * A turn is for the two people who spoke, so the words say what happened to
 * their sentence rather than what the engine counted: `language-mismatch` is
 * "wrong language" to the person whose exchange it was. Unknown values are shown
 * as-is, so a turn written by an older build is still readable.
 */
const TURN_OUTCOME_LABEL: Record<string, string> = {
  ok: 'answered',
  silent: 'nothing said',
  none: 'no sentence',
  'language-mismatch': 'wrong language',
  'too-much': 'more than a translation',
  timeout: 'ran out of time',
  error: 'model failed',
};

export function turnOutcomeLabel(outcome: string): string {
  return TURN_OUTCOME_LABEL[outcome] ?? outcome;
}

/**
 * The two lines of one exchange, in the order they happened: what was said, then
 * what it came back as. The language each is in travels with it, because two
 * people read this page and only one of them reads each line.
 *
 * The second line is missing when nothing came back, and then nothing is claimed:
 * no line is invented for the language the answer did not arrive in.
 */
export function turnLines(
  turn: ConversationTurn,
  directions: LanguageDirections,
): TurnLine[] {
  const lines: TurnLine[] = [];
  if (turn.text.trim()) {
    lines.push({
      language: turn.heard,
      text: turn.text,
      role: 'said',
      dir: directions.get(turn.heard) ?? 'ltr',
    });
  }
  if (turn.translation?.trim()) {
    lines.push({
      language: turn.answer,
      text: turn.translation,
      role: 'means',
      dir: directions.get(turn.answer) ?? 'ltr',
    });
  }
  return lines;
}

/**
 * The two lines of one exchange in the order one page wants them read.
 *
 * A page that is handed across a table leads with the sentence in the other
 * person's language, because that is the sentence the reader came for — which
 * line that is depends on who spoke, so it is decided by the language each line
 * is in rather than by the order they happened. Without `myLanguage` the page
 * does not know which side it is on, so it keeps the order they happened in.
 */
export function lineOrder(
  lines: readonly TurnLine[],
  myLanguage?: string,
  farFirst = false,
): TurnLine[] {
  const ordered = [...lines];
  if (!farFirst || !myLanguage) return ordered;
  return ordered.sort(
    (a, b) =>
      Number(a.language === myLanguage) - Number(b.language === myLanguage),
  );
}

/**
 * Who the two people on the page call the person who spoke.
 *
 * The turn's `speaker` field cannot answer this: the web server never names a
 * speaker, and core fills the field with the language that was heard, so a page
 * comparing it against a name would always answer "the other one". Which side of
 * the exchange a sentence is on is a fact the page does have — the pair of
 * languages the server used — so that is what decides it. Without the pair
 * nothing is claimed.
 */
export function speakerLabel(
  heard: string,
  myLanguage: string | null | undefined,
): string {
  if (!myLanguage) return 'Someone';
  return heard === myLanguage ? 'You' : 'They';
}

export type TextDirection = 'rtl' | 'ltr';

/**
 * Which way each language the server offered is written.
 *
 * The table is the server's because it is the same one the caption card follows;
 * a second list here would be a second answer to the same question. A stored row
 * carries only a language code, so the record pages need the direction of a
 * language the live HUD is not speaking right now — which is every row written
 * before the last switch. Codes the server did not offer are absent.
 */
export type LanguageDirections = ReadonlyMap<string, TextDirection>;

export function languageDirections(
  choices: readonly { code: SpokenLanguage; rtl: boolean }[],
): LanguageDirections {
  return new Map(
    choices.map((option) => [option.code, option.rtl ? 'rtl' : 'ltr']),
  );
}

/** The variety a channel id names, with or without its `!`. */
export function varietyOf(id: string): string {
  return id.endsWith('!') ? id.slice(0, -1) : id;
}

/**
 * Which way each variety the server offered is written, keyed by variety id.
 *
 * A caption is tagged by its variety, not by its language, and the two are not
 * the same key: `ar-EG` is a variety whose words are written in Arabic. Looking
 * a variety id up in the language table silently finds nothing, which leaves the
 * sentence untagged and a screen reader reads Arabic with an English voice.
 */
export function varietyDirections(
  varieties: readonly { id: string; language: SpokenLanguage }[],
  choices: readonly { code: SpokenLanguage; rtl: boolean }[],
): LanguageDirections {
  const byLanguage = languageDirections(choices);
  return new Map(
    varieties.flatMap((variety) => {
      const dir = byLanguage.get(variety.language);
      return dir ? [[variety.id, dir] as const] : [];
    }),
  );
}

/**
 * How a stored sentence must be tagged so a screen reader reads it in the
 * language it was written in.
 *
 * The page around it is English, so the tag belongs on the row and not on the
 * document. A row whose language this build does not offer — one written by an
 * older file, or an empty field — is left untagged, which is how such a row
 * reads today; a wrong direction is worse than none.
 */
export function rowTextTag(
  language: string,
  directions: LanguageDirections,
): { lang: string; dir: TextDirection } | Record<string, never> {
  const dir = directions.get(language);
  return dir ? { lang: language, dir } : {};
}

export interface TurnLine {
  language: SpokenLanguage;
  text: string;
  role: 'said' | 'means';
  /** Which way this line is written, so a mixed exchange is legible both ways. */
  dir: TextDirection;
}

/**
 * Wall-clock time of an event, 24-hour with seconds.
 *
 * A stored row is matched against what really happened in the room, so seconds
 * matter and a 12-hour clock would not survive a glance.
 */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * When a stored row happened: the moment it was spoken, or the moment it was
 * captured when it never reached speech.
 *
 * `spokenAt` is 0 for a frame that was not spoken — same as the previous one,
 * nothing to say, or a failed call — which is most of what the record keeps.
 * Rendering that stamp would print the epoch, so the capture time stands in.
 */
export function entryTime(entry: {
  capturedAt: number;
  spokenAt: number;
}): string {
  return clockTime(entry.spokenAt || entry.capturedAt);
}

/** Full local date and time, for the detail view where the day matters. */
export function fullTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

/** When a row reached speech, or an explicit note that it never did. */
export function spokenTime(ms: number): string {
  return ms ? fullTime(ms) : 'Not spoken';
}

/**
 * How one caption reads beside the sentence it is showing.
 *
 * `source-only` is the only one a listener has to notice: the channel's answer was
 * refused, so what is on the screen is the room's own words and not a translation
 * of them. Saying that quietly, in two words, is the difference between a listener
 * who knows and a listener who repeats somebody else's sentence as their own.
 */
const CAPTION_OUTCOME_LABEL: Record<string, string> = {
  ok: 'translated',
  partial: 'partly translated',
  'source-only': 'the words in the room',
};

export function captionOutcomeLabel(
  outcome: CaptionOutcome,
  mode: 'source' | 'target',
): string {
  if (mode === 'source') return 'as heard';
  return CAPTION_OUTCOME_LABEL[outcome] ?? outcome;
}

/**
 * How one segment of the room reads on a page.
 *
 * Most segments produce nothing, and most of those did nothing wrong: a cough, a
 * pause, a page turning. Only the last three are a fault, and they are the reason
 * the words for them are written to be read by someone who is not at the machine.
 */
const SEGMENT_OUTCOME_LABEL: Record<string, string> = {
  ok: 'heard',
  quiet: 'nothing said',
  'no-words': 'no sentence in it',
  timeout: 'ran out of time',
  failed: 'model failed',
};

export function segmentOutcomeLabel(outcome: SegmentInfo['outcome']): string {
  return SEGMENT_OUTCOME_LABEL[outcome] ?? outcome;
}

/** Why a stretch of the room will never have captions. */
const GAP_REASON_LABEL: Record<string, string> = {
  overflow: 'the models could not keep up with the room',
  stopped: 'the session ended before they were answered',
};

export function gapReasonLabel(reason: SessionGap['reason']): string {
  return GAP_REASON_LABEL[reason] ?? reason;
}
