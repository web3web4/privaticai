/**
 * The HUD's single client-side connection to the engine.
 *
 * One `EventSource` carries everything the server pushes; commands go back as
 * small POSTs. Keeping the transport in a hook means the components below are
 * plain rendering, and a second surface (a PWA, a smart-speaker page) can reuse
 * the same hook.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MODE_ORDER } from '@web3web4/privatic-core/modes';
import type { AssistMode } from '@web3web4/privatic-core/types';
import type {
  CaptionDto,
  ClientCommand,
  HealthDto,
  ModeDto,
  ServerEvent,
  StateDto,
  StatsDto,
} from '../shared/protocol';
import {
  DEFAULT_SPEECH,
  hasStoredSpeechSettings,
  listVoices,
  loadSpeechSettings,
  onVoicesChanged,
  saveSpeechSettings,
  speak,
  speechSupported,
  stopSpeaking,
  type SpeechSettings,
} from './speech';

const MAX_NOTICES = 5;

export function useHud() {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<StateDto | null>(null);
  const [caption, setCaption] = useState<CaptionDto | null>(null);
  /** Sequence of the newest analysed frame, used to refetch the thumbnail. */
  const [frameSeq, setFrameSeq] = useState<number | null>(null);
  /** Latest "nothing worth saying" result, so the HUD is not mysteriously quiet. */
  const [silent, setSilent] = useState<string | null>(null);
  const [stats, setStats] = useState<StatsDto | null>(null);
  const [modes, setModes] = useState<ModeDto[]>([]);
  const [health, setHealth] = useState<HealthDto | null>(null);
  /** Errors and warnings worth showing, newest last. */
  const [notices, setNotices] = useState<string[]>([]);
  const [speech, setSpeech] = useState<SpeechSettings>(DEFAULT_SPEECH);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  /**
   * Detected after mount, not during render: `speechSupported()` is false on
   * the server and true in the browser, and answering it during render makes
   * the server HTML disagree with the first client render (React hydration
   * error #418).
   */
  const [browserSpeech, setBrowserSpeech] = useState(false);
  /**
   * The server's `PRIVATIC_SPEAK` is the first-run default only. Once it has
   * been applied (or once the user has their own saved choice) it must never
   * overwrite anything again, including on reconnect.
   */
  const serverVoiceApplied = useRef(false);

  // The SSE handler is registered once, so it reads the speech settings
  // through a ref instead of being rebuilt on every change.
  const speechRef = useRef(speech);
  speechRef.current = speech;

  useEffect(() => {
    setSpeech(loadSpeechSettings());
    setVoices(listVoices());
    setBrowserSpeech(speechSupported());
    return onVoicesChanged(() => setVoices(listVoices()));
  }, []);
  const notice = useCallback((text: string) => {
    setNotices((prev) => [...prev.filter((p) => p !== text), text].slice(-MAX_NOTICES));
  }, []);

  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onopen = () => setConnected(true);
    source.onerror = () => {
      setConnected(false);
      notice('Lost the connection to the server — retrying…');
    };

    const onEvent = (event: ServerEvent): void => {
      switch (event.type) {
        case 'state':
          setState(event.state);
          setCaption(event.state.caption);
          setStats(event.state.stats);
          setModes(event.state.modes);
          setFrameSeq(event.state.frameSeq);
          setConnected(true);
          // `PRIVATIC_SPEAK` is the default for a browser that has never
          // chosen. After that, the toggle in this page owns the setting.
          if (!serverVoiceApplied.current) {
            serverVoiceApplied.current = true;
            if (!hasStoredSpeechSettings()) {
              setSpeech((current) => {
                const next = { ...current, speak: event.state.speak };
                saveSpeechSettings(next);
                return next;
              });
            }
          }
          break;
        case 'caption':
          setCaption(event.caption);
          setSilent(null);
          speak(event.caption.text, event.caption.priority, speechRef.current);
          break;
        case 'frame':
          setFrameSeq(event.seq);
          break;
        case 'silent':
          setSilent(
            event.silent.reason === 'no-result'
              ? 'Looked, found nothing worth saying.'
              : 'The model returned nothing usable.',
          );
          break;
        case 'stats':
          setStats(event.stats);
          break;
        case 'mode':
          setState((prev) =>
            prev ? { ...prev, mode: event.mode, question: event.question } : prev,
          );
          break;
        case 'health':
          setHealth(event.health);
          break;
        case 'log':
          if (event.level === 'error' || event.level === 'warn') notice(event.text);
          break;
      }
    };

    source.onmessage = (message: MessageEvent<string>) => {
      try {
        onEvent(JSON.parse(message.data) as ServerEvent);
      } catch {
        // A malformed frame is not worth breaking the HUD over.
      }
    };

    return () => source.close();
  }, [notice]);

  const send = useCallback(
    async (command: ClientCommand): Promise<void> => {
      try {
        const res = await fetch('/api/command', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(command),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          notice(body?.error ?? `Command failed (HTTP ${res.status}).`);
        } else {
          setNotices([]);
        }
      } catch {
        notice('Could not reach the server.');
      }
    },
    [notice],
  );

  const setMode = useCallback(
    (mode: AssistMode) => {
      setSilent(null);
      void send({ type: 'mode', mode });
    },
    [send],
  );

  const describeNow = useCallback(
    (mode?: AssistMode) => {
      setSilent(null);
      void send(mode ? { type: 'describe', mode } : { type: 'describe' });
    },
    [send],
  );

  /** Asking a question also switches to the `ask` mode, exactly like `a` in the CLI. */
  const askQuestion = useCallback(
    (question: string) => {
      if (!question.trim()) return;
      setSilent(null);
      void send({ type: 'mode', mode: 'ask', question });
    },
    [send],
  );

  const setRunning = useCallback((run: boolean) => void send({ type: 'run', run }), [send]);
  const recheckHealth = useCallback(() => void send({ type: 'health' }), [send]);

  const updateSpeech = useCallback((patch: Partial<SpeechSettings>) => {
    setSpeech((prev) => {
      const next = { ...prev, ...patch };
      saveSpeechSettings(next);
      return next;
    });
  }, []);

  const toggleMute = useCallback(() => {
    setSpeech((prev) => {
      const next = { ...prev, speak: !prev.speak };
      saveSpeechSettings(next);
      if (!next.speak) stopSpeaking();
      return next;
    });
  }, []);

  const cycleMode = useCallback(() => {
    const i = state?.mode ? MODE_ORDER.indexOf(state.mode) : -1;
    setMode(MODE_ORDER[(i + 1) % MODE_ORDER.length] ?? 'guide');
  }, [state?.mode, setMode]);

  /**
   * Keyboard shortcuts mirroring the CLI's live keys, so muscle memory
   * transfers. Suppressed while typing so the question box accepts letters.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable))
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const mapped = modes.find((m) => m.keyHint === e.key.toLowerCase());
      if (mapped) {
        e.preventDefault();
        setMode(mapped.key);
        return;
      }
      switch (e.key) {
        case 'Tab':
          e.preventDefault();
          cycleMode();
          break;
        case ' ':
          e.preventDefault();
          describeNow();
          break;
        case 'm':
        case 'M':
          toggleMute();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modes, setMode, cycleMode, describeNow, toggleMute]);

  return {
    connected,
    state,
    caption,
    silent,
    stats,
    modes,
    frameSeq,
    health,
    notices,
    speech,
    speechSupported: browserSpeech,
    voices,
    /** The mode spec of the current mode, for labels and hints. */
    currentMode: modes.find((m) => m.key === state?.mode),
    setMode,
    describeNow,
    askQuestion,
    setRunning,
    recheckHealth,
    updateSpeech,
    toggleMute,
    cycleMode,
  };
}

export type Hud = ReturnType<typeof useHud>;
