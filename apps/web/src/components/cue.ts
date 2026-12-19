/**
 * The sound and buzz that answer a ring press in the browser.
 *
 * A person wearing a ring is not looking at the page, so every press has to
 * answer them where they can feel it: something happened, it stopped the voice,
 * or the press was dropped. Three tones that differ in pitch, length and volume
 * carry that, and the lowest, longest one is reserved for "the voice stopped",
 * because that is the answer that must never be mistaken for the others.
 *
 * Where the browser can buzz (`navigator.vibrate`) it does the same three
 * patterns. That is the phone or laptop this page is open on, not the ring: no
 * browser can make a paired ring buzz. A browser with neither API stays silent
 * without complaining, and the page's own mute switch silences both.
 */
import type { RemoteCue } from '@web3web4/privatic-remote';

/** A tone: pitch, length and how loud, chosen to be told apart in half a second. */
interface ToneSpec {
  hz: number;
  seconds: number;
  gain: number;
}

const TONES: Record<RemoteCue, ToneSpec> = {
  accept: { hz: 784, seconds: 0.07, gain: 0.16 },
  stop: { hz: 262, seconds: 0.22, gain: 0.22 },
  ignore: { hz: 392, seconds: 0.045, gain: 0.07 },
};

/** Milliseconds of buzz. Two pulses for "stopped", so it reads as its own event. */
const PATTERNS: Record<RemoteCue, number[]> = {
  accept: [16],
  stop: [50, 40, 50],
  ignore: [8],
};

/** The slice of `AudioParam` a tone needs. */
interface AudioParamLike {
  setValueAtTime(value: number, at: number): void;
  linearRampToValueAtTime(value: number, at: number): void;
}

/** The slice of `OscillatorNode` a tone needs. */
interface OscillatorLike {
  type: string;
  frequency: AudioParamLike;
  connect(destination: unknown): void;
  start(at: number): void;
  stop(at: number): void;
}

interface GainLike {
  gain: AudioParamLike;
  connect(destination: unknown): void;
}

/** The slice of `AudioContext` this module uses. */
export interface ToneContext {
  readonly currentTime: number;
  readonly destination: unknown;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
  resume?(): unknown;
  close?(): unknown;
}

/** What a cue player is allowed to touch in the browser, so a test can pass an object. */
export interface CueHost {
  /** A live audio context, or null where the browser has none. Asked for on the
   *  first press, not at module load: a context made outside a user gesture
   *  starts suspended, and a press is the gesture. */
  audio(): ToneContext | null;
  /** Let go of a context handed out above. */
  close?(context: ToneContext | null): void;
  /** `navigator.vibrate`, where the browser has one. */
  vibrate(pattern: number[]): void;
  /** The page's own voice switch: a muted page makes no sound. */
  isMuted(): boolean;
}

/** Answers a press, and gives up cleanly at unload. */
export interface CuePlayer {
  play(cue: RemoteCue): void;
  close(): void;
  /** What the user is about to hear, for the panel that describes the setup. */
  readonly description: string;
}

/** Safari's prefixed name, typed so the lookup below is not `any`. */
interface WebkitAudio {
  webkitAudioContext?: new () => ToneContext;
}

/**
 * One audio context per page. Browsers cap how many a page may open, and React
 * mounts a client component twice in development, so the second player has to
 * share the first rather than make another.
 */
let shared: ToneContext | null | undefined;

function browserHost(isMuted: () => boolean): CueHost {
  return {
    audio() {
      if (typeof window === 'undefined') return null;
      if (shared !== undefined) return shared;
      const Ctor =
        window.AudioContext ??
        (window as unknown as WebkitAudio).webkitAudioContext;
      try {
        shared = Ctor ? new Ctor() : null;
      } catch {
        // A browser that refuses an audio context is not worth a notice: the
        // press is still confirmed by the log, and the buzz still comes.
        shared = null;
      }
      return shared;
    },
    close(context) {
      shared = undefined;
      try {
        void context?.close?.();
      } catch {
        /* already gone */
      }
    },
    vibrate(pattern) {
      if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
      try {
        navigator.vibrate(pattern);
      } catch {
        // Some browsers only allow a buzz after a real tap. A missing buzz is not a fault.
      }
    },
    isMuted,
  };
}

/**
 * A player that cannot throw. Every browser difference — no WebAudio, no
 * vibration, a context that will not start, a page that is muted — ends the same
 * way: silence, and the press still recorded in the log.
 */
export function createCuePlayer(options: {
  isMuted: () => boolean;
  host?: CueHost;
}): CuePlayer {
  const host = options.host ?? browserHost(options.isMuted);
  /** Until when a tone is still sounding, measured on the audio clock. */
  let busyUntil = 0;
  let closed = false;
  /** Set once this browser has proved it cannot make a tone, so it is not asked again. */
  let toneFailed = false;

  function tone(cue: RemoteCue): void {
    if (toneFailed) return;
    let context: ToneContext | null;
    try {
      context = host.audio();
    } catch {
      // A browser that refuses the context outright is the same case as one that
      // hands back nothing: no tone from now on, and the buzz still comes.
      toneFailed = true;
      return;
    }
    if (!context) {
      toneFailed = true;
      return;
    }
    try {
      const now = context.currentTime;
      // Two presses in the same moment: the second tone is dropped rather than
      // stacked, because two tones on top of each other describe neither press.
      if (now < busyUntil) return;
      void context.resume?.();
      const spec = TONES[cue];
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      oscillator.type = cue === 'stop' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(spec.hz, now);
      // A tone that begins and ends at full volume sounds like a click.
      volume.gain.setValueAtTime(spec.gain, now);
      volume.gain.linearRampToValueAtTime(0.0001, now + spec.seconds);
      oscillator.connect(volume);
      volume.connect(context.destination);
      oscillator.start(now);
      oscillator.stop(now + spec.seconds + 0.01);
      busyUntil = now + spec.seconds + 0.03;
    } catch {
      toneFailed = true;
    }
  }

  return {
    play(cue: RemoteCue): void {
      if (closed || options.isMuted()) return;
      tone(cue);
      // Buzz whatever happened to the tone. On a phone this is the cue a person
      // feels in a pocket, and it needs no audio context.
      try {
        host.vibrate(PATTERNS[cue]);
      } catch {
        /* no vibration here */
      }
    },
    close(): void {
      if (closed) return;
      closed = true;
      host.close?.(host.audio());
    },
    get description(): string {
      if (closed) return 'off';
      if (toneFailed) return 'no tone this browser will make';
      return 'a short tone, and a buzz where the browser can';
    },
  };
}
