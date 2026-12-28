/**
 * The microphone as a stream of samples, for the conference page.
 *
 * A conversation sends one recording and waits for an answer. A room cannot: the
 * talk is continuous, and the same audio has to reach a caption in every channel.
 * So this hook does the opposite of `use-talk.ts` — it never stops at a pause, and
 * it sends what the microphone heard rather than a recording of it.
 *
 * The samples go out as raw 16 kHz mono signed 16-bit little-endian PCM:
 *
 * - `MediaRecorder` gives Opus or AAC on a schedule no caller controls, and the
 *   server would need a decoder per browser in the one path that has to keep up
 *   with a person talking.
 * - 16 kHz mono is what the speech model reads. Anything richer is thrown away on
 *   the way in, so resampling here makes the payload smaller and changes nothing.
 *
 * Four rules:
 *
 * - The microphone opens on a press and is released when the capture stops, when
 *   the session stops, and when the page is left. A recording light with no stream
 *   behind it is a promise this page does not keep. It is deliberately NOT
 *   released when the tab moves to the background: putting one language on a
 *   second screen opens a tab, and a room that stops being sent at that moment
 *   stops the captions in every language, which is the opposite of what that
 *   press asked for.
 * - A running capture whose audio clock has gone quiet is reported and nudged,
 *   not closed. See `room-audio-stall.ts`.
 * - Chunks go out in order, one at a time. The bounder on the server rebuilds
 *   sentences from the sample stream, so a chunk that arrives out of order cuts a
 *   word in half.
 * - When the server stops taking audio, the microphone is released and the reason
 *   is shown. A page that keeps capturing while nothing is being told is the worst
 *   kind of quiet: the light is on and nobody is listening.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  hearAudio,
  startWatch,
  tickWatch,
  type StallWatch,
} from './room-audio-stall';
import { createResampler } from './room-resample';

/** Sample rate the speech model reads. The room is resampled to this. */
const TARGET_RATE = 16_000;

/**
 * How much audio one request carries. The server caps a chunk at one second of
 * these samples; half a second keeps the delay low and leaves room for a tab that
 * was briefly throttled.
 */
const CHUNK_SAMPLES = TARGET_RATE / 2;

/**
 * Chunks allowed to wait their turn. At half a second each, four is two seconds
 * of room: enough to ride out a slow response, short enough that a machine which
 * cannot keep up says so instead of falling further behind with every sentence.
 */
const MAX_QUEUED_CHUNKS = 4;

/** Buffers the browser hands over at a time. 4096 samples is a quarter second. */
const BUFFER_SAMPLES = 4096;

/** Microphone level, scaled so the bar on screen moves with speech. */
const LEVEL_GAIN = 12;

/** How often the stall watcher looks at the clock. */
const STALL_TICK_MS = 1000;

/** What the capture control can be doing. */
export type CapturePhase = 'idle' | 'opening' | 'capturing';

/**
 * The browser's own clean-up of the microphone. It is made for calls, where one
 * person is close to the device, so a room may be heard better with some of it off.
 */
export interface MicFilters {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export const DEFAULT_MIC_FILTERS: MicFilters = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/**
 * Whether this browser can read a microphone and hand over its samples.
 *
 * Asked after mount, never during render: `AudioContext` does not exist on the
 * server, and a first render that said this browser cannot capture would disagree
 * with the browser's own answer. Note that `MediaRecorder` is *not* part of this —
 * the page sends samples, not a recording, and a browser that can only make
 * recordings is of no use here.
 */
export function browserCanCapture(): boolean {
  return (
    typeof window !== 'undefined' &&
    'mediaDevices' in window.navigator &&
    'getUserMedia' in window.navigator.mediaDevices &&
    typeof window.AudioContext !== 'undefined'
  );
}

export interface RoomAudio {
  phase: CapturePhase;
  /** Microphone level, 0 to 1, while the room is being sent. */
  level: number;
  /** Why the room is not being sent, or null. */
  error: string | null;
  /** Whether this browser can read a microphone at all. */
  canCapture: boolean;
  /** Samples of the room this tab has sent since the capture began. */
  samples: number;
  /**
   * The microphone is open but the browser has stopped handing over audio, so
   * the room is not reaching the server right now. The capture stays open and
   * the page is asked to try again; a stall is not a stopped capture.
   */
  stalled: boolean;
  /** Open the microphone and start sending. */
  start: (filters?: MicFilters) => void;
  /** Close the microphone and stop sending. */
  stop: () => void;
}

/** A capture in flight, from the moment the microphone opens. */
interface Stream {
  /** Close the microphone and drop anything still queued. */
  close: () => void;
  /** Ask the browser for its audio clock back, if it stopped handing one out. */
  resume: () => void;
}

export function useRoomAudio(options: {
  /** Whether a session on the server is reading a room. */
  running: boolean;
}): RoomAudio {
  const [phase, setPhase] = useState<CapturePhase>('idle');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [samples, setSamples] = useState(0);
  const [canCapture, setCanCapture] = useState(false);
  const [stalled, setStalled] = useState(false);

  const stream = useRef<Stream | null>(null);
  /** When the browser last handed over audio, and what has been said about it. */
  const watch = useRef<StallWatch | null>(null);
  /** True while the permission prompt is open and no microphone exists yet. */
  const opening = useRef(false);
  /** True when the press is ended while its prompt is still open. */
  const abandoned = useRef(false);
  /** False once this component is gone, so a late failure sets nothing. */
  const mounted = useRef(false);
  /** Read from callbacks installed once, which must see the live value. */
  const running = useRef(options.running);
  running.current = options.running;

  useEffect(() => {
    mounted.current = true;
    setCanCapture(browserCanCapture());
    return () => {
      mounted.current = false;
      abandoned.current = true;
      stream.current?.close();
      stream.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    if (opening.current) {
      abandoned.current = true;
      setPhase('idle');
      return;
    }
    if (!stream.current) return;
    stream.current.close();
    stream.current = null;
    watch.current = null;
    setLevel(0);
    setStalled(false);
    setPhase('idle');
  }, []);

  /** Ends the capture and explains it: a stream that failed alone must not go quiet. */
  const fail = useCallback((reason: string) => {
    stream.current?.close();
    stream.current = null;
    watch.current = null;
    if (!mounted.current) return;
    setLevel(0);
    setStalled(false);
    setPhase('idle');
    setError(reason);
  }, []);

  const start = useCallback(
    (filters: MicFilters = DEFAULT_MIC_FILTERS) => {
      if (stream.current || opening.current) return;
      setError(null);
      setSamples(0);
      setStalled(false);
      watch.current = null;
      // Checked here as well as on the control: a press from the ring has no view of
      // the switch, and a microphone that sends samples to nothing would light the
      // browser's recording dot for no reason.
      if (!running.current) {
        setError('Start the session first — there is no room to send to yet.');
        return;
      }
      opening.current = true;
      abandoned.current = false;
      setPhase('opening');
      // The prompt belongs to this press. Asking when the page opens would spend a
      // microphone on someone who only came to read the captions.
      navigator.mediaDevices
        .getUserMedia({ audio: filters })
        .then((media) => {
          opening.current = false;
          if (!mounted.current || abandoned.current) {
            media.getTracks().forEach((track) => track.stop());
            setPhase('idle');
            return;
          }
          // A session that stopped while the prompt was open has nowhere to put the
          // samples, so releasing the microphone is the honest answer.
          if (!running.current) {
            media.getTracks().forEach((track) => track.stop());
            setPhase('idle');
            setError('The session stopped before the microphone opened.');
            return;
          }
          stream.current = sendRoom(media, {
            onLevel: setLevel,
            onSamples: (count) => setSamples((prev) => prev + count),
            onAudio: () => {
              const now = Date.now();
              const prev = watch.current;
              watch.current = hearAudio(prev ?? startWatch(now), now);
              if (prev?.warned && mounted.current) setStalled(false);
            },
            onFail: fail,
          });
          watch.current = startWatch(Date.now());
          setPhase('capturing');
        })
        .catch(() => {
          opening.current = false;
          if (!mounted.current) return;
          setPhase('idle');
          setError('This browser will not let this page use the microphone.');
        });
    },
    [fail],
  );

  // A session that stops has stopped hearing the room, and the microphone goes
  // with it: nobody is served by a browser that keeps asking for permission.
  useEffect(() => {
    if (options.running) return;
    if (stream.current || opening.current) stop();
    setLevel(0);
  }, [options.running, stop]);

  // A browser throttles a background tab, and a machine that sleeps or an audio
  // device taken by another app both stop the clock too. None of them is a reason
  // to give up on the room: pressing "Full screen" on a language opens a tab and
  // hides this one, and a capture that quit there would stop the captions in
  // every language, which is the opposite of what that press asked for. So a
  // capture that goes quiet is reported and prodded for as long as it stays
  // quiet, and the warning clears itself the moment the audio returns.
  useEffect(() => {
    if (phase !== 'capturing') return;
    const timer = setInterval(() => {
      const current = watch.current;
      if (!current || !stream.current) return;
      const next = tickWatch(current, Date.now());
      watch.current = next.watch;
      if (!mounted.current) return;
      if (next.quiet) setStalled(true);
      else setStalled(false);
      if (next.resume) stream.current?.resume();
    }, STALL_TICK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  return { phase, level, error, canCapture, samples, stalled, start, stop };
}

/**
 * Turn one microphone into an ordered stream of chunks.
 *
 * The work per sample has to stay tiny: a browser that misses an audio buffer
 * there loses real audio, not one painted frame. So the callback only resamples
 * into a growing buffer and hands each full chunk to a queue drained one request
 * at a time — the queue is what keeps the sample order, which is the one property
 * the server's sentence bounder depends on.
 */
function sendRoom(
  media: MediaStream,
  handlers: {
    onLevel: (value: number) => void;
    onSamples: (count: number) => void;
    /** Called for every buffer the browser hands over, even a silent one. */
    onAudio: () => void;
    onFail: (reason: string) => void;
  },
): Stream {
  const context = new AudioContext();
  const source = context.createMediaStreamSource(media);
  // A script processor rather than an audio worklet: a worklet needs its own
  // module file at its own URL, which is a build artifact this page has no other
  // use for. The callback only copies samples, which is the cheap part.
  const processor = context.createScriptProcessor(BUFFER_SAMPLES, 1, 1);
  const resample = createResampler(context.sampleRate, TARGET_RATE);

  /** Resampled samples waiting for enough of them to make one request. */
  const pending = new Int16Array(CHUNK_SAMPLES);
  let filled = 0;
  let closed = false;
  /** Requests sent and not yet answered. */
  let queued = 0;
  /** The last response, so the next chunk waits for it. */
  let turn: Promise<void> = Promise.resolve();

  const flush = () => {
    if (filled === 0 || closed) return;
    const chunk = pending.slice(0, filled);
    filled = 0;
    queued += 1;
    if (queued > MAX_QUEUED_CHUNKS) {
      handlers.onFail(
        'This browser could not send the room fast enough, so it stopped.',
      );
      return;
    }
    handlers.onSamples(chunk.length);
    turn = turn.then(() =>
      postChunk(chunk.buffer).then((reason) => {
        queued -= 1;
        if (reason && !closed) handlers.onFail(reason);
      }),
    );
  };

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (closed) return;
    handlers.onAudio();
    const input = event.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < input.length; i += 1) {
      const sample = input[i] ?? 0;
      sum += sample * sample;
    }
    handlers.onLevel(Math.min(1, Math.sqrt(sum / input.length) * LEVEL_GAIN));

    for (const value of resample(input)) {
      const raw = value * 32767;
      pending[filled] = raw < -32768 ? -32768 : raw > 32767 ? 32767 : raw;
      filled += 1;
      if (filled >= CHUNK_SAMPLES) {
        flush();
        if (closed) return;
      }
    }
  };

  source.connect(processor);
  // Nothing here is played, but a script processor is only scheduled when it is
  // connected all the way to the destination. A muted gain keeps it running.
  const silent = context.createGain();
  silent.gain.value = 0;
  processor.connect(silent);
  silent.connect(context.destination);

  return {
    close: () => {
      closed = true;
      media.getTracks().forEach((track) => track.stop());
      processor.disconnect();
      silent.disconnect();
      source.disconnect();
      void context.close().catch(() => undefined);
      handlers.onLevel(0);
    },
    // The one thing to try when the clock stops: ask for it back. A context the
    // browser suspended answers; one that is still running ignores this, and a
    // closed one throws, which is why the answer is not looked at.
    resume: () => {
      if (context.state === 'closed') return;
      void context.resume().catch(() => undefined);
    },
  };
}

/**
 * One chunk to the server. The answer is the line to show when the room has to
 * stop being sent, or null when the server took it. Captions never come back here;
 * they arrive as events, so every tab sees them at the same moment.
 *
 * A 409 is named rather than lumped in with a network failure: it means the
 * session stopped, which the person at this microphone can act on, while "the
 * server could not be reached" is something they cannot.
 */
async function postChunk(body: ArrayBuffer): Promise<string | null> {
  try {
    const response = await fetch('/api/session/audio', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body,
    });
    if (response.ok) return null;
    if (response.status === 409) {
      return 'The session stopped, so the room is no longer being sent.';
    }
    const payload: unknown = await response.json().catch(() => null);
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error: unknown }).error
        : undefined;
    if (typeof message === 'string' && message) return message;
    return `The server would not take the audio (HTTP ${response.status}).`;
  } catch {
    return 'The server could not be reached, so the room stopped being sent.';
  }
}
