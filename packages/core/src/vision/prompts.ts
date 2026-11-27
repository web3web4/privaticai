/**
 * Assistive prompts. Written for short, spoken-friendly output (no preamble),
 * because every sentence is sent straight to text-to-speech.
 *
 * Portability note: these are plain strings — swap for localized
 * versions (i18n) without touching the pipeline.
 */
import type { AssistMode, Priority } from '../types.js';

/** Global rules shared by every mode. */
const SYSTEM = [
  'You are a real-time vision assistant for a blind person. You see one camera frame.',
  'Speak directly to the user in second person ("you", "the").',
  'Rules:',
  '- Answer in ONE short sentence, max ~22 words.',
  '- No greetings, no "I see", no preamble, no emoji, no markdown.',
  '- Be concrete: name objects, positions, and directions.',
  '- Use clock-face and reach cues for position (e.g. "at 2 o\'clock", "just left of you", "ahead").',
  '- If the answer to the question is that nothing relevant is visible, reply with the single word: none',
  // Reasoning models burn seconds (and output tokens) on chain-of-thought.
  // `thinking_budget` in the API call does most of the work; this line covers
  // servers/models that ignore it. Keep it to one short line: measured on
  // qwen3-vl, verbose "do not think out loud / no reasoning / no analysis"
  // phrasing made the model reason *longer* and slower.
  '- Think as little as possible and answer immediately; never include your reasoning in the reply.',
].join('\n');

export interface ModeSpec {
  /** User-turn prompt sent alongside the image. */
  prompt: string;
  /** If true, the returned text is checked against "none"/"no" and may be silent. */
  canBeSilent: boolean;
  /** Short label for the UI. */
  label: string;
  /** Speech urgency for this mode. */
  priority: Priority;
  /** Extra system rules appended for this mode. */
  system?: string;
  /**
   * Keyboard key that selects this mode during a live run. Declared here so
   * that adding a mode cannot leave the key map, the help text and the tab
   * cycle out of sync (they are all derived from this table).
   */
  key: string;
  /** One-line description of the mode, shown by --help. */
  hint: string;
}

export const MODES: Record<AssistMode, ModeSpec> = {
  guide: {
    key: 'g',
    hint: 'describe the whole scene',
    label: 'Describe scene',
    canBeSilent: false,
    priority: 'normal',
    prompt:
      'Describe the scene in one short sentence: the main objects and where they are around the person.',
  },
  read: {
    key: 'r',
    hint: 'read signs / labels / screens aloud',
    label: 'Read text',
    canBeSilent: true,
    priority: 'normal',
    prompt:
      'Read aloud any large, clearly legible text (a sign, label, or screen). Say ONLY the text. If no readable text, say: none',
  },
  find: {
    key: 'f',
    hint: 'locate the nearest doorway',
    label: 'Find door',
    canBeSilent: true,
    priority: 'normal',
    prompt:
      'Locate the nearest doorway or entrance. Give one short direction sentence (clock position + distance). If none, say: none',
  },
  person: {
    key: 'p',
    hint: 'report people and where they are',
    label: 'Find person',
    canBeSilent: true,
    priority: 'normal',
    prompt:
      'Report any person you can see and where they are (clock position, approximate distance). If no people, say: none',
  },
  social: {
    key: 's',
    hint: 'who is here, what they are doing, their expression / mood',
    label: 'Read people',
    canBeSilent: true,
    priority: 'normal',
    // Social context a blind user cannot get from sound: who is there, what
    // they are doing, and the facial expression / mood that carries tone.
    prompt:
      'A person may be talking to the user. In one short sentence say: how many people are visible, what the closest person is doing, and their apparent expression or mood. If no people, say: none',
  },
  hazard: {
    key: 'h',
    hint: 'urgent obstacle warnings only',
    label: 'Hazards',
    canBeSilent: true,
    priority: 'high',
    system: 'When there is no hazard, reply with the single word: none',
    prompt:
      'Report ONLY an immediate walking hazard in the path (obstacle, step, liquid, object, open door). One urgent short sentence. If none, say: none',
  },
  ask: {
    key: 'a',
    hint: 'answer YOUR question about each frame (see --question)',
    label: 'Answer a question',
    canBeSilent: true,
    priority: 'normal',
    // The one mode whose prompt the user supplies (--question). The fixed
    // frame below teaches the "not in view -> none" contract so a question
    // with no visible answer stays silent instead of being guessed.
    system:
      'Answer only from what is visible. If the image does not answer the question, reply with the single word: none',
    prompt:
      'Answer the question at the end of this message using only what is visible. One short sentence. If the image does not answer it, say: none',
  },
};

/* ------------------------------------------------------------------------ *
 * Everything below is DERIVED from the table above.
 *
 * The tab cycle, the key map, the CLI's list of valid modes and the help text
 * all come from MODES, so adding a mode means adding one entry here (plus its
 * name to the AssistMode union) - nothing else can drift out of sync.
 * ------------------------------------------------------------------------ */

/** Modes in help / tab-cycle order: declaration order in MODES. */
export const MODE_ORDER = Object.keys(MODES) as AssistMode[];

/** keyboard key -> mode, used by the live key handler. */
export const MODE_BY_KEY = Object.fromEntries(MODE_ORDER.map((m) => [MODES[m].key, m])) as Record<
  string,
  AssistMode
>;

/**
 * True when `value` names a mode. Hosts that accept a mode from an untrusted
 * boundary (argv, JSON body) validate with this before casting.
 */
export function isAssistMode(value: unknown): value is AssistMode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODES, value);
}

/**
 * The user-turn prompt for a mode. `ask` is the one mode whose prompt is not
 * fixed: the user supplies the question (--question, or typed at runtime).
 */
export function resolvePrompt(mode: AssistMode, question: string): string {
  if (mode === 'ask') {
    const q = question.trim();
    return (
      q ||
      'Describe anything in view that answers an everyday question: objects and their state, colour, or position.'
    );
  }
  return MODES[mode].prompt;
}

export function systemPrompt(mode: AssistMode): string {
  const extra = MODES[mode].system;
  return extra ? `${SYSTEM}\n${extra}` : SYSTEM;
}

/**
 * A bare non-answer ("none", "nothing", …). Even `guide` can produce one when
 * the model gives up (dark frame, blur), and speaking the word "none" at a
 * blind user is useless, so this is filtered in every mode.
 */
export function isBareNone(text: string): boolean {
  const t = text
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t === 'none' || t === 'no' || t === 'nothing' || t === 'no text' || t === 'no ne')
    return true;
  if (t === 'theres nothing' || t === 'there is nothing' || t === 'there is nothing here')
    return true;
  // "none" only means "nothing" when it is the whole answer; "none of the doors
  // are open, one is on the left" carries real information and must be spoken.
  return /^none\b/.test(t) && t.split(' ').length <= 3;
}

/** True when the model signalled "nothing to report" for a silent-capable mode. */
export function isNone(text: string): boolean {
  if (isBareNone(text)) return true;
  const t = text
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^no (readable )?(text|doors?|people|person|hazards?|obstacles?)\b/.test(t)) return true;
  // `ask` answers that the thing simply is not in view — a legitimate silence.
  return /^(i )?cannot|can'?t (see|tell|determine)/.test(t) && t.split(' ').length <= 8;
}

/**
 * Clean model output for speech: strip markdown, quotes, preamble like
 * "I see" / "The image shows", collapse whitespace.
 */
export function normalize(raw: string): string {
  // Trim *before* removing the quotes: models pad their answer with newlines,
  // and a quote after that whitespace is still framing, not part of the scene.
  let t = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/[*_#`>]/g, '')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  // Strip the "viewing a photo" framing. Instruct variants sometimes slip into
  // first person ("i'm sitting in a chair"), which would be nonsense spoken at a
  // blind user, so a leading first-person verb goes too.
  t = t.replace(
    /^(i can see|i see|the (image|photo|picture|frame) (shows|depicts|contains)|there (is|are|seems to be|appears to be))\s+(that\s+)?/i,
    '',
  );
  const FIRST_PERSON =
    /^(?:i(?:['’]m|\s+am)?|it(?:['’]s|\s+is))\s+(?=(?:sit|stand|li|lean|hold|wear|smil|look|talk|walk|pos|kneel|crouch|bend|read|show|sat|stoo|held|wore)[a-z]*\b)/i;
  t = t.replace(FIRST_PERSON, '');
  t = t.replace(/\s+/g, ' ').trim();
  if (t) t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}
