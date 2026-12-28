/**
 * What the always-on status bar says, and what the Live page offers next.
 *
 * Kept out of the components because *which* value is worth showing, and with
 * which word, is the part that can be wrong: the state snapshot carries no
 * stats, the first stats arrive a moment later, and `0 ms` or `0 · 0` is not an
 * answer yet. The tests here prove a bar that has nothing to report stays quiet
 * instead of printing a placeholder.
 */
import {
  SOURCE_PENDING,
  type DiscardedDto,
  type ModeDto,
  type StatsDto,
} from '../shared/protocol';
import type { LanguageOption } from '@web3web4/privatic-core/types';
import { sourceLabel } from './labels';

export type PillTone = 'idle' | 'ok' | 'warn' | 'error' | 'off';

export interface StatusItem {
  id: string;
  /** The word the bar leads with, e.g. `Mode`. */
  label: string;
  /** The live value, e.g. `Describe scene`. */
  value: string;
  /** Only a value worth colouring says so; the rest are plain. */
  tone?: PillTone;
  /**
   * The page that changes this value, for the chips that report a setting.
   *
   * The bar is the only thing guaranteed to be on screen, and a person reads a
   * value there while standing on any page. Without the way to the control,
   * "Model: qwen3-vl:2b" tells them the value and leaves them to guess that
   * Setup is where it changes — which is how a changeable setting comes to look
   * like it has no control at all. A chip that reports a fact rather than a
   * setting (the engine, the link, the last notice) carries no address.
   */
  href?: string;
}

/** What the bar needs; every one of these can still be missing on first paint. */
export interface StatusInput {
  stats: StatsDto | null;
  modes?: ModeDto[];
  /** The page's own `EventSource`, not the engine's health. */
  connected: boolean;
  /** Whether a state snapshot has arrived yet — it separates "lost" from "not yet". */
  hasState: boolean;
  /** The standing mode's key, from `state.mode`; the name comes from `modes`. */
  mode?: string;
  /** The spoken language's code, from `state.language`; the name comes from `languages`. */
  language?: string;
  /** The server's language list, for the name of `language`. */
  languages?: LanguageOption[];
  /** The newest notice, `''` when nothing has gone wrong. */
  lastNotice?: string;
  /** This browser's own speech switch, which the server does not know. */
  voiceIsOn: boolean;
  /** The ring this browser drives the page with: its profile name, `''` when none. */
  ring?: string;
}

/**
 * The name of a mode, from the server's mode list.
 *
 * That list is built from core's `MODES` table, so this is the only way a host
 * learns what a mode is called: an unknown key is shown as it arrived rather
 * than guessed, and no host keeps a copy of the table.
 */
export function modeLabel(mode: string, modes: ModeDto[] | undefined): string {
  return modes?.find((entry) => entry.key === mode)?.label ?? mode;
}

/**
 * The name of a spoken language, from the server's language list.
 *
 * Same contract as `modeLabel`: shown as it arrived when the list has not
 * landed yet, so the bar never keeps its own copy of the language table.
 */
export function languageLabel(
  language: string,
  languages: LanguageOption[] | undefined,
): string {
  const option = languages?.find((entry) => entry.code === language);
  return option ? option.nativeName : language;
}

/** A model call's duration, in the unit that reads best for its size. */
export function duration(ms: number | null): string {
  if (ms === null || ms <= 0) return '';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/**
 * The chosen ring, in the few characters a status chip has.
 *
 * A name the app has never seen is shown as it arrived: a profile added to
 * `@web3web4/privatic-remote` must not read as "no ring" on the bar.
 */
export function ringLabel(ring: string | undefined): string {
  if (!ring || ring === 'off') return 'off';
  if (ring === 'custom') return 'own map';
  return ring.toUpperCase();
}

/**
 * The bar's contents, in reading order, with items that have no value yet left
 * out.
 */
export function statusItems(input: StatusInput): StatusItem[] {
  const {
    stats,
    modes,
    connected,
    hasState,
    mode,
    language,
    languages,
    lastNotice,
    voiceIsOn,
    ring,
  } = input;
  const runtime = stats?.runtime;
  const items: StatusItem[] = [];

  if (!stats) {
    items.push({
      id: 'run',
      label: 'Engine',
      value: hasState ? 'connecting' : 'waiting for the server',
    });
  } else {
    items.push({
      id: 'run',
      label: 'Engine',
      value: stats.running ? 'running' : 'paused',
      tone: stats.running ? 'ok' : 'idle',
    });
    if (mode)
      items.push({
        id: 'mode',
        label: 'Looking for',
        value: modeLabel(mode, modes),
        href: '/modes',
      });
    // The engine's own source id only exists once a frame has been read, so the
    // source the server was told to open is shown until then.
    const source = sourceLabel(stats, runtime?.sourceKind);
    if (source !== SOURCE_PENDING)
      items.push({
        id: 'source',
        label: 'Source',
        value: source,
        href: '/setup',
      });
    if (runtime?.model)
      items.push({
        id: 'model',
        label: 'Model',
        value: runtime.model,
        href: '/models',
      });
    // The language the sentences come in is the other setting a person changes
    // while watching: the bar is where it is visible, Voice is where it changes.
    if (language)
      items.push({
        id: 'language',
        label: 'In',
        value: languageLabel(language, languages),
        href: '/voice',
      });
    // The pace is set on /modes, but it is a live fact: a person watching a
    // sentence arrive wants to know how long the next look is away.
    if (runtime)
      items.push({
        id: 'pace',
        label: 'Every',
        value: `${runtime.intervalSec} s`,
        href: '/modes',
      });
    const answer = duration(stats.lastLatencyMs);
    if (answer) {
      items.push({
        id: 'answer',
        label: 'Answer in',
        value: answer,
        tone: (stats.lastLatencyMs ?? 0) > 5000 ? 'warn' : 'idle',
      });
    }
    if (stats.analyses > 0) {
      items.push({
        id: 'looks',
        label: 'Looked · said',
        value: `${stats.analyses} · ${stats.descriptions}`,
      });
    }
    items.push({
      id: 'record',
      label: 'Record',
      value: runtime?.recording ? String(stats.stored ?? 0) : 'off',
      tone: runtime?.recording ? 'ok' : 'off',
      href: '/record',
    });
    items.push({
      id: 'voice',
      label: 'Voice',
      value: voiceIsOn ? 'on' : 'muted',
    });
    items.push({
      id: 'ring',
      label: 'Ring',
      value: ringLabel(ring),
      tone: ring ? 'ok' : 'off',
      href: '/ring',
    });
  }

  if (lastNotice)
    items.push({
      id: 'notice',
      label: 'Says',
      value: lastNotice,
      tone: 'error',
    });

  items.push(
    connected
      ? { id: 'link', label: 'Link', value: 'live', tone: 'ok' }
      : {
          id: 'link',
          label: 'Link',
          value: hasState ? 'reconnecting' : 'no server',
          tone: 'error',
        },
  );
  return items;
}

/** What the Live page can offer that makes the caption change on its own. */
export type PitchAction = 'demo' | 'describe' | 'wait';

/**
 * On a demo source the next step is to ask for a sentence. On a real camera the
 * first step is to stop waiting for a camera permission and show something.
 * Before the engine has opened anything, neither.
 */
export function pitchActionFor(source: string | null | undefined): PitchAction {
  if (!source || source === SOURCE_PENDING) return 'wait';
  return source.startsWith('demo:') || source === 'demo' ? 'describe' : 'demo';
}

/**
 * Whether the sentence just spoken for `frameSeq` retires the "not spoken" box.
 *
 * The repair reports the refused answer and its replacement from the same frame,
 * so a sentence for that frame is the pair the box exists to explain. Only a
 * sentence retires it: a frame that said nothing leaves the refused answer as
 * the newest thing the engine had and could not give the person.
 */
export function spokenRetiresDiscarded(
  discarded: DiscardedDto | null,
  frameSeq: number,
): boolean {
  return discarded !== null && frameSeq > discarded.frameSeq;
}

/** The three claims that are true of this build, for the Live page's lead. */
export const PITCH_CLAIMS: readonly string[] = [
  'Runs on this machine',
  'No account, no upload',
  'One short sentence, spoken aloud',
];
