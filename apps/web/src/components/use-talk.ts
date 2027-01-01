/**
 * The microphone for a spoken conversation.
 *
 * One press opens the microphone, one press closes it, and the recording goes to
 * the server to be heard. The two sentences come back over the events rather than
 * in the response, so this hook reports only whether the server took the
 * recording and what to say when it did not.
 *
 * Three rules keep a page with a microphone honest:
 *
 * - The microphone is opened by the first press and released when the recording
 *   ends, when the conversation is switched off, and when the page is left. A
 *   browser showing a recording dot while nothing is being recorded is a promise
 *   this page does not keep.
 * - A recording ends by itself. Nobody watches a timer while they are talking, so
 *   silence ends a sentence and a cap ends anything longer than one.
 * - A recording nobody spoke into is never sent. A quiet room is not a sentence,
 *   and a model asked to transcribe one writes something nobody said.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the microphone waits for the next words once it has heard some. */
const KEEP_LISTENING_MS = 700;

/** How long it waits for the first words at all. */
const LEAD_IN_MS = 4_000;

/** How long a sentence that has started may run. */
const MAX_RECORD_MS = 12_000;

/** A recording shorter than this heard a tap or a breath rather than speech. */
const MIN_RECORD_MS = 400;

/**
 * Root-mean-square level counted as a voice. Speech sits well above this and a
 * quiet room well below it; the number only has to separate the two.
 */
const VOICE_FLOOR = 0.01;

/** What the Talk button can be doing. */
export type TalkPhase = 'off' | 'idle' | 'listening' | 'sending';

/**
 * Whether this browser can open a microphone and record it. Asked after mount
 * rather than during render: `MediaRecorder` does not exist on the server, and a
 * first render that said this browser cannot record would disagree with the
 * browser's own answer.
 */
export function browserCanRecord(): boolean {
  return (
    typeof window !== 'undefined' &&
    'mediaDevices' in window.navigator &&
    'getUserMedia' in window.navigator.mediaDevices &&
    typeof window.MediaRecorder !== 'undefined'
  );
}

/** Where one press ended up, as the recording reports it. */
type Pressed =
  /** `waitedMs` is the silence between the last words and the end of the press. */
  | { kind: 'recorded'; blob: Blob; waitedMs: number }
  /** A recording with no speech in it. */
  | { kind: 'quiet' }
  /** A press the person ended on purpose: it explains nothing. */
  | { kind: 'discarded' };

/** A recording in flight, from the moment the microphone is open. */
interface Microphone {
  /** End it and keep what was heard. */
  stop: () => void;
  /** End it and throw it away. */
  discard: () => void;
}

export interface Talk {
  phase: TalkPhase;
  /**
   * Microphone level, 0 to 1, while a recording runs: the one thing on screen
   * that says the microphone is really open.
   */
  level: number;
  /** Why the last press did not produce a turn, or null. */
  error: string | null;
  /** Whether this browser can open a microphone and record it. */
  canRecord: boolean;
  /** Start a recording, opening the microphone the first time. */
  start: () => void;
  /** End the recording that is running and send what was heard. */
  stop: () => void;
  /** End it without sending anything and without explaining why. */
  cancel: () => void;
  /** The same turn from the keyboard instead of the microphone. */
  say: (text: string) => Promise<void>;
}

export function useTalk(options: {
  on: boolean;
  /** Where a recording goes. The conversation turn when left out. */
  send?: (body: FormData) => Promise<string | null>;
  /** Told when a press ends with nothing done, for a person who cannot read why. */
  onFailure?: () => void;
}): Talk {
  const sendRef = useRef(options.send);
  sendRef.current = options.send;
  const failureRef = useRef(options.onFailure);
  failureRef.current = options.onFailure;
  const [phase, setPhase] = useState<TalkPhase>(options.on ? 'idle' : 'off');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /**
   * Answered after mount rather than during render: `MediaRecorder` does not
   * exist on the server, and a first render that said this browser cannot record
   * would disagree with the browser's own answer.
   */
  const [canRecord, setCanRecord] = useState(false);

  /** Everything a recording owns, in one place, so leaving the page frees all of it. */
  const recording = useRef<Microphone | null>(null);
  /** True while a permission prompt is open and no microphone exists yet. */
  const opening = useRef(false);
  /** True when a press is ended while its prompt is still open. */
  const abandoned = useRef(false);
  /** False once this component is gone, so a finished upload sets nothing. */
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    setCanRecord(browserCanRecord());
    return () => {
      mounted.current = false;
      abandoned.current = true;
      recording.current?.discard();
      recording.current = null;
    };
  }, []);

  // Off releases the microphone. The level and the explained line go with it:
  // both describe a press that no longer applies.
  useEffect(() => {
    if (options.on) {
      setPhase((prev) => (prev === 'off' ? 'idle' : prev));
      return;
    }
    abandoned.current = true;
    recording.current?.discard();
    recording.current = null;
    setPhase('off');
    setLevel(0);
    setError(null);
  }, [options.on]);

  /** Where a press ended: send what was heard, or say that nothing was. */
  const onPress = useCallback((outcome: Pressed) => {
    if (outcome.kind === 'discarded') return;
    recording.current = null;
    setLevel(0);
    if (outcome.kind === 'quiet') {
      setPhase('idle');
      setError(
        'Nothing was heard. Press Talk, say the sentence, and press again.',
      );
      failureRef.current?.();
      return;
    }
    setPhase('sending');
    const body = new FormData();
    body.append('audio', outcome.blob, 'turn');
    body.append('waitedMs', String(outcome.waitedMs));
    void (sendRef.current ?? postTurn)(body).then((reason) => {
      if (!mounted.current) return;
      setError(reason);
      setPhase('idle');
      if (reason !== null) failureRef.current?.();
    });
  }, []);

  const start = useCallback(() => {
    if (recording.current || opening.current || !options.on) return;
    setError(null);
    opening.current = true;
    abandoned.current = false;
    // The permission prompt belongs to this press: asking when the page opens
    // would spend a microphone on someone who only came to read the transcript.
    navigator.mediaDevices
      .getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
      .then((stream) => {
        opening.current = false;
        if (!mounted.current || abandoned.current) {
          // Ended while the prompt was open: the microphone was never asked for.
          stream.getTracks().forEach((track) => track.stop());
          setPhase('idle');
          return;
        }
        recording.current = listen(stream, {
          onLevel: (value) => setLevel(value),
          onPress,
        });
        setPhase('listening');
      })
      .catch(() => {
        opening.current = false;
        if (!mounted.current) return;
        setPhase('idle');
        setError('This browser will not let this page use the microphone.');
        failureRef.current?.();
      });
  }, [onPress, options.on]);

  const stop = useCallback(() => {
    if (opening.current) {
      abandoned.current = true;
      return;
    }
    recording.current?.stop();
  }, []);

  const cancel = useCallback(() => {
    if (opening.current) {
      abandoned.current = true;
      setPhase('idle');
      return;
    }
    const microphone = recording.current;
    if (!microphone) return;
    recording.current = null;
    microphone.discard();
    setLevel(0);
    setPhase('idle');
  }, []);

  const say = useCallback(async (text: string) => {
    const sentence = text.trim();
    if (!sentence) return;
    setError(null);
    setPhase('sending');
    const body = new FormData();
    body.append('text', sentence);
    const reason = await postTurn(body);
    if (!mounted.current) return;
    setError(reason);
    setPhase('idle');
  }, []);

  return { phase, level, error, canRecord, start, stop, cancel, say };
}

/**
 * Record a microphone until one sentence ends, then release it.
 *
 * The microphone is released before `onPress` runs, so the browser's recording
 * indicator never outlives the press. A press reports `quiet` when nothing in the
 * recording was speech, and `discarded` when it was thrown away.
 *
 * A recording ends three ways: silence after the first words, silence for as long
 * as the lead-in allows, and a cap on a sentence that will not stop. The cap is
 * armed by the first words, so it cannot cut someone off before they began.
 */
function listen(
  stream: MediaStream,
  handlers: {
    onLevel: (value: number) => void;
    onPress: (outcome: Pressed) => void;
  },
): Microphone {
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);

  let frame: number | null = null;
  let timer: number | null = null;
  const startedAt = performance.now();
  let lastVoiceAt = startedAt;
  let heardVoice = false;
  let ended = false;
  let thrownAway = false;

  const stopTimers = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };

  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  // `onstop` is the first moment the whole recording exists to send, and the
  // microphone has no reason to stay open past it.
  recorder.onstop = () => {
    stopTimers();
    stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => undefined);
    handlers.onLevel(0);
    if (thrownAway) {
      handlers.onPress({ kind: 'discarded' });
      return;
    }
    const heldMs = performance.now() - startedAt;
    if (!heardVoice || heldMs < MIN_RECORD_MS || chunks.length === 0) {
      handlers.onPress({ kind: 'quiet' });
      return;
    }
    handlers.onPress({
      kind: 'recorded',
      blob: new Blob(chunks),
      waitedMs: Math.round(performance.now() - lastVoiceAt),
    });
  };

  const end = (discard: boolean) => {
    if (ended) return;
    ended = true;
    thrownAway = discard;
    stopTimers();
    if (recorder.state !== 'inactive') recorder.stop();
  };

  const watch = () => {
    if (ended) return;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const rms = Math.sqrt(sum / samples.length);
    handlers.onLevel(Math.min(1, rms * 12));
    if (rms >= VOICE_FLOOR) {
      if (!heardVoice) {
        heardVoice = true;
        // Quiet now means the end of a sentence rather than the start of one, and
        // a sentence may run longer than a person takes to begin.
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => end(false), MAX_RECORD_MS);
      }
      lastVoiceAt = performance.now();
    } else if (
      heardVoice &&
      performance.now() - lastVoiceAt >= KEEP_LISTENING_MS
    ) {
      end(false);
      return;
    }
    frame = requestAnimationFrame(watch);
  };

  recorder.start();
  frame = requestAnimationFrame(watch);
  timer = window.setTimeout(() => end(false), LEAD_IN_MS);

  return { stop: () => end(false), discard: () => end(true) };
}

/**
 * Post one recording. The answer is the line to show when no turn followed, or
 * null when the server took it. The sentences arrive as an event, so a page must
 * not read them from here as well.
 */
async function postTurn(body: FormData): Promise<string | null> {
  try {
    const response = await fetch('/api/talk', { method: 'POST', body });
    if (response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error: unknown }).error
        : undefined;
    if (typeof message === 'string' && message) return message;
    return 'The server did not answer that.';
  } catch {
    return 'The server could not be reached.';
  }
}
