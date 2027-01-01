/**
 * The HUD's single client-side connection to the engine.
 *
 * One `EventSource` carries everything the server pushes; commands go back as
 * small POSTs. Keeping the transport in a hook means the components below are
 * plain rendering, and a second surface (a PWA, a smart-speaker page) can reuse
 * the same hook.
 */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MODE_ORDER,
  noQuestionSentence,
  spokenModeName,
  statusSentence,
} from '@web3web4/privatic-core/modes';
import type {
  AssistMode,
  CaptionRecord,
  ConversationTurn,
  HeardTurn,
  SegmentInfo,
  SessionGap,
  SpokenLanguage,
  StepTiming,
  TashkeelSelection,
  VarietyId,
} from '@web3web4/privatic-core/types';
import type {
  CaptionDto,
  ClientCommand,
  DiscardedDto,
  PromptKind,
  HealthDto,
  ModeDto,
  ServerEvent,
  SilentDto,
  StateDto,
  StatsDto,
  WebSourceKind,
} from '../shared/protocol';
import {
  normalizeEndpoint,
  readStoredConnection,
  writeStoredConnection,
} from '../shared/connection';
import {
  DEFAULT_CONFERENCE,
  hasStoredConference,
  loadConferenceSettings,
  onConferenceSettingsChanged,
  saveConferenceSettings,
  type ConferenceSettings,
} from './conference-settings';
import {
  captionSpeech,
  clearSpeechSettings,
  DEFAULT_SPEECH,
  hasStoredSpeechSettings,
  listVoices,
  loadSpeechSettings,
  onVoicesChanged,
  pauseSpeech,
  resumeSpeech,
  saveSpeechSettings,
  speak,
  speakableLanguages,
  speechSupported,
  stopSpeaking,
  turnSpeech,
  type SpeechSettings,
  voiceState,
} from './speech';
import { belongsToControl, keyFacts } from './remote-keys';
import { spokenRetiresDiscarded } from './status';
import { useRemote } from './use-remote';
import { useTalk } from './use-talk';
import type { RemoteRunCommand } from '@web3web4/privatic-remote';

const MAX_NOTICES = 5;

/**
 * Captions of the continuous session this tab remembers.
 *
 * A page shows the last few sentences of a talk; the whole transcript is the
 * record's job and is answered by `/api/captions`. The cap only stops a tab left
 * open for a three-hour conference from growing without limit.
 */
export const MAX_SESSION_CAPTIONS = 80;

/** Announced holes in the transcript, newest last. */
const MAX_SESSION_GAPS = 20;

/** A callback for when the voice starts, told how long that took. */
function whenVoiced(add: (ms: number) => void): () => void {
  const asked = performance.now();
  return () => add(Math.round(performance.now() - asked));
}

/** `output` with the time its voice took to start counted in. */
function voiced<
  T extends {
    latencyMs: number;
    steps: StepTiming[];
  },
>(output: T, ms: number): T {
  return {
    ...output,
    latencyMs: output.latencyMs + ms,
    steps: [...output.steps, { step: 'speech-start', ms }],
  };
}

export function useHud() {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<StateDto | null>(null);
  const [caption, setCaption] = useState<CaptionDto | null>(null);
  /** Sequence of the newest analysed frame, used to refetch the thumbnail. */
  const [frameSeq, setFrameSeq] = useState<number | null>(null);
  /** Latest "nothing worth saying" result, so the HUD is not mysteriously quiet. */
  const [silent, setSilent] = useState<string | null>(null);
  /**
   * The same event as it arrived. The rendered line above tells a person what
   * happened; a page that pressed the button also needs to know which mode it
   * was about and why, which is all in this.
   */
  const [silentResult, setSilentResult] = useState<SilentDto | null>(null);
  /**
   * The last answer the model wrote in two scripts. Kept after the repair so the
   * leak can be read next to the sentence that replaced it; never spoken.
   */
  const [discarded, setDiscarded] = useState<DiscardedDto | null>(null);
  const [stats, setStats] = useState<StatsDto | null>(null);
  const [modes, setModes] = useState<ModeDto[]>([]);
  const [health, setHealth] = useState<HealthDto | null>(null);
  /**
   * The last exchange. Held here rather than on the conversation page so Live can
   * show what was last said, and so a tab opened after the press is not empty.
   */
  const [lastTurn, setLastTurn] = useState<ConversationTurn | null>(null);
  /** The words of the exchange being answered, until it arrives. */
  const [heard, setHeard] = useState<HeardTurn | null>(null);
  /**
   * Captions of the continuous session this tab has seen, oldest first.
   *
   * Held here rather than on the conference page because they arrive over the one
   * connection every page shares, and because a listener who opens a second tab
   * mid-talk must not wait for the next sentence to see anything.
   */
  const [sessionCaptions, setSessionCaptions] = useState<CaptionRecord[]>([]);
  /** Segments that will never be captioned, newest last. */
  const [sessionGaps, setSessionGaps] = useState<SessionGap[]>([]);
  /**
   * The last segment the server read, whether or not it said anything. This is
   * what tells a page the room is still being heard: a room that has gone quiet
   * has to look quiet, not broken.
   */
  const [lastSegment, setLastSegment] = useState<SegmentInfo | null>(null);
  /** What this browser does with the room: the channel it follows, and speech. */
  const [conference, setConference] =
    useState<ConferenceSettings>(DEFAULT_CONFERENCE);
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
  /**
   * A connection saved in this tab is pushed to the server once, on the first
   * snapshot. `sessionStorage` is gone when the tab closes, so a reload starts
   * from the server's own configuration only if the user never chose one.
   */
  const connectionRestored = useRef(false);
  /**
   * Bearer token for the current endpoint. Held in this component's memory
   * only: the server never sends it back, and it is written to `sessionStorage`
   * rather than `localStorage` so it cannot outlive the tab.
   */
  const [endpointToken, setEndpointToken] = useState('');

  // The SSE handler is registered once, so it reads the speech settings
  // through a ref instead of being rebuilt on every change.
  const speechRef = useRef(speech);
  speechRef.current = speech;
  // Same reason for the frame switch and the spoken language: `running` arrives
  // over SSE and the language lives in `state`, but both are read from closures
  // that are installed once.
  const statsRef = useRef(stats);
  statsRef.current = stats;
  /** Read by the SSE handler and the ring's rules, which are installed once. */
  const modeRef = useRef(state?.mode);
  modeRef.current = state?.mode;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const questionPhaseRef = useRef('off');
  const languageRef = useRef<SpokenLanguage>(state?.language ?? 'en');
  languageRef.current = state?.language ?? 'en';
  // Whether the other person's sentence is spoken too. It is a server setting, but
  // the voice lives here, so the switch is read from a ref the same way.
  const speakTheirsRef = useRef(true);
  speakTheirsRef.current = stats?.runtime.talk.speakTheirs ?? true;
  /** The last sentence handed to the voice, for "say that again". */
  const lastSpokenRef = useRef('');
  // Which channel this browser follows, and whether it speaks it. Both are read
  // inside the one SSE handler, which is installed once.
  const conferenceRef = useRef(conference);
  conferenceRef.current = conference;
  // A caption is written in a variety; the voice needs a language, and only the
  // server's variety table connects the two.
  const varietiesRef = useRef(state?.varieties ?? []);
  varietiesRef.current = state?.varieties ?? [];

  useEffect(() => {
    setSpeech(loadSpeechSettings());
    setConference(loadConferenceSettings());
    setVoices(listVoices());
    setBrowserSpeech(speechSupported());
    return onVoicesChanged(() => setVoices(listVoices()));
  }, []);

  // The conference choice is per browser, so a second tab of this page follows
  // the first rather than showing a channel nobody is reading.
  useEffect(
    () =>
      onConferenceSettingsChanged(() =>
        setConference(loadConferenceSettings()),
      ),
    [],
  );

  /**
   * The server's `PRIVATIC_CONFERENCE_SPEAK` is the first-run default only, in
   * exactly the sense of `speech`: applied once, and never again once this
   * browser has its own choice. A phone in the room nobody configured gets the
   * behaviour its operator asked for; the person holding it owns it from then on.
   */
  useEffect(() => {
    const fallback = stats?.runtime.session.speakDefault;
    if (fallback === undefined || hasStoredConference()) return;
    setConference((current) => {
      if (current.speak === fallback) return current;
      const next = { ...current, speak: fallback };
      saveConferenceSettings(next);
      return next;
    });
  }, [stats?.runtime.session.speakDefault]);

  // A sentence still being read when this page goes away has no caption left to
  // go with it, and the page that arrives starts a voice of its own on top.
  useEffect(() => () => stopSpeaking(), []);

  const notice = useCallback((text: string) => {
    setNotices((prev) =>
      [...prev.filter((p) => p !== text), text].slice(-MAX_NOTICES),
    );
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
          // A page opened after the press still shows what was last said. A turn
          // this tab has already heard is the newer of the two.
          setLastTurn((prev) => prev ?? event.state.lastTurn);
          setHeard(null);
          // Same for the room: a tab opened in the middle of a talk shows the
          // sentence the room is on instead of a blank panel. Captions this tab
          // has already heard are newer than anything in a snapshot.
          setSessionCaptions((prev) =>
            prev.length > 0 ? prev : event.state.lastCaptions,
          );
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
          setSilentResult(null);
          // A sentence from a later frame is the last word on the refused one; the
          // replacement the repair spoke for that same frame is not.
          setDiscarded((current) =>
            spokenRetiresDiscarded(current, event.caption.frameSeq)
              ? null
              : current,
          );
          lastSpokenRef.current = event.caption.text;
          // While a question is recorded or read, only a warning may talk.
          if (
            event.caption.priority !== 'high' &&
            (questionPhaseRef.current === 'listening' ||
              questionPhaseRef.current === 'sending')
          )
            break;
          speak(
            event.caption.text,
            event.caption.priority,
            speechRef.current,
            languageRef.current,
            whenVoiced((ms) =>
              setCaption((c) => (c === event.caption ? voiced(c, ms) : c)),
            ),
          );
          break;
        case 'frame':
          setFrameSeq(event.seq);
          break;
        case 'silent':
          setSilentResult(event.silent);
          setSilent(
            event.silent.reason === 'no-result'
              ? 'Looked, found nothing worth saying.'
              : 'The model returned nothing usable.',
          );
          break;
        case 'discarded':
          setDiscarded(event.discarded);
          break;
        case 'stats':
          setStats(event.stats);
          break;
        case 'mode':
          setState((prev) =>
            prev
              ? { ...prev, mode: event.mode, question: event.question }
              : prev,
          );
          break;
        case 'language':
          setState((prev) =>
            prev ? { ...prev, language: event.language } : prev,
          );
          break;
        case 'health':
          setHealth(event.health);
          break;
        case 'log':
          if (event.level === 'error' || event.level === 'warn')
            notice(event.text);
          break;
        case 'turn': {
          // The sentences of an exchange arrive here and nowhere else, so a second
          // tab hears them at the same moment as the page that pressed. A turn the
          // engine refused carries nothing to speak.
          const { turn } = event;
          setHeard(null);
          setLastTurn(turn);
          turnSpeech(turn, speakTheirsRef.current).forEach((line, index) => {
            speak(
              line.text,
              'normal',
              speechRef.current,
              line.language,
              index === 0
                ? whenVoiced((ms) =>
                    setLastTurn((t) => (t === turn ? voiced(t, ms) : t)),
                  )
                : undefined,
            );
          });
          break;
        }
        case 'heard':
          setHeard(event.heard);
          break;
        case 'sessionCaption':
          // One caption of one segment in one channel. Two channels of the same
          // segment arrive as two events, so the pair is keyed, not merged: a
          // listener following one language still needs to see that the sentence
          // they are reading is the same one the room is on.
          setSessionCaptions((prev) => {
            const kept = prev.filter(
              (row) =>
                !(
                  row.segment === event.caption.segment &&
                  row.channel === event.caption.channel
                ),
            );
            return [...kept, event.caption].slice(-MAX_SESSION_CAPTIONS);
          });
          {
            const line = captionSpeech(
              event.caption,
              conferenceRef.current,
              varietiesRef.current,
            );
            if (line) {
              speak(
                line.text,
                'normal',
                speechRef.current,
                line.language,
                whenVoiced((ms) =>
                  setSessionCaptions((rows) =>
                    rows.map((row) =>
                      row === event.caption ? voiced(row, ms) : row,
                    ),
                  ),
                ),
              );
            }
          }
          break;
        case 'sessionSegment':
          setLastSegment(event.segment);
          break;
        case 'sessionGap':
          setSessionGaps((prev) =>
            [...prev, event.gap].slice(-MAX_SESSION_GAPS),
          );
          break;
        case 'session':
          // The full block, not a delta, so a tab that subscribed late or missed
          // an event is correct after the next one.
          setStats((prev) =>
            prev
              ? {
                  ...prev,
                  runtime: { ...prev.runtime, session: event.session },
                }
              : prev,
          );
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
          const body = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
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
      setSilentResult(null);
      void send({ type: 'mode', mode });
    },
    [send],
  );

  const describeNow = useCallback(
    (mode?: AssistMode) => {
      setSilent(null);
      setSilentResult(null);
      void send(mode ? { type: 'describe', mode } : { type: 'describe' });
    },
    [send],
  );

  /** Asking a question also switches to the `ask` mode, exactly like `a` in the CLI. */
  const askQuestion = useCallback(
    (question: string) => {
      if (!question.trim()) return;
      setSilent(null);
      setSilentResult(null);
      void send({ type: 'mode', mode: 'ask', question });
    },
    [send],
  );

  const setLanguage = useCallback(
    (language: SpokenLanguage) => {
      setState((prev) => (prev ? { ...prev, language } : prev));
      void send({ type: 'language', language });
    },
    [send],
  );

  const setRunning = useCallback(
    (run: boolean) => void send({ type: 'run', run }),
    [send],
  );
  const recheckHealth = useCallback(
    () => void send({ type: 'health' }),
    [send],
  );

  /**
   * Start reading a room. The room's variety and the channels go with the press:
   * a session with no channels has nothing to do, and starting with a channel
   * list other than the one on the screen is the mistake a control should not be
   * able to make. The transcript is emptied here so the old talk's captions are
   * not shown under the new one.
   */
  const startSession = useCallback(
    (variety: VarietyId, channels: string[]) => {
      if (channels.length === 0) return;
      setSessionCaptions([]);
      setSessionGaps([]);
      setLastSegment(null);
      void send({ type: 'sessionStart', variety, channels });
    },
    [send],
  );

  const stopSession = useCallback(
    () => void send({ type: 'sessionStop' }),
    [send],
  );

  /** Channels while the room is being read. The room's variety never changes here. */
  const setSessionChannels = useCallback(
    (channels: string[]) => {
      if (channels.length === 0) return;
      void send({ type: 'sessionChannels', channels });
    },
    [send],
  );

  /** Forgets the stored captions, and this tab's copy of them. */
  const setSessionKeepAudio = useCallback(
    (on: boolean) => {
      void send({ type: 'sessionKeepAudio', on });
    },
    [send],
  );

  const clearSessionCaptions = useCallback(() => {
    setSessionCaptions([]);
    setSessionGaps([]);
    void send({ type: 'sessionClear' });
  }, [send]);

  /**
   * Which channel this browser follows. Empty means every channel, which is what
   * the presenter wants; a listener picks one. Nothing goes to the server: every
   * tab already receives every caption, and one person's choice of language is
   * nobody else's business.
   */
  const setConferenceChannel = useCallback((channel: string) => {
    setConference((current) => {
      const next = { ...current, channel };
      saveConferenceSettings(next);
      return next;
    });
  }, []);

  /** Whether this browser reads its channel out loud. */
  const setConferenceSpeak = useCallback((on: boolean) => {
    setConference((current) => {
      const next = { ...current, speak: on };
      saveConferenceSettings(next);
      return next;
    });
    // Switching off has to be heard as well as seen: a sentence already queued
    // would otherwise keep talking at a person who asked for quiet.
    if (!on) stopSpeaking();
  }, []);

  /**
   * Runtime settings the page may change while the server runs.
   *
   * None of them is stored optimistically: the server answers a successful
   * change with a `stats` event carrying the new value, so the page shows what
   * the engine is really doing. A failed change leaves the old value in place
   * and `send()` surfaces the reason as a notice.
   */
  const setSource = useCallback(
    (kind: WebSourceKind, device = '') =>
      void send({ type: 'source', kind, device }),
    [send],
  );
  const setIntervalSec = useCallback(
    (intervalSec: number) => void send({ type: 'interval', intervalSec }),
    [send],
  );
  const setModel = useCallback(
    (model: string) => void send({ type: 'model', model }),
    [send],
  );
  const setTashkeelModel = useCallback(
    (model: string) => void send({ type: 'tashkeelModel', model }),
    [send],
  );
  const setTashkeelSelection = useCallback(
    (selection: TashkeelSelection) =>
      send({ type: 'tashkeelSelection', selection }),
    [send],
  );
  /**
   * Point the engine at `url`, optionally with the bearer token that unlocks
   * it. An omitted token means "keep what this tab already holds"; the empty
   * string drops it. Both go into the command and the tab's storage
   * synchronously, so a second change made before React re-renders cannot send
   * the previous token.
   */
  const setEndpoint = useCallback(
    (url: string, authorization?: string) => {
      const normalized = normalizeEndpoint(url);
      if (!normalized) return;
      const token =
        authorization === undefined ? endpointToken : authorization.trim();
      writeStoredConnection(window.sessionStorage, {
        url: normalized,
        authorization: token || undefined,
        origin: window.location.origin,
      });
      setEndpointToken(token);
      void send(
        authorization === undefined
          ? { type: 'ollama', url: normalized }
          : { type: 'ollama', url: normalized, authorization: token },
      );
    },
    [endpointToken, send],
  );
  const setHazard = useCallback(
    (every: number) => void send({ type: 'hazard', every }),
    [send],
  );
  const setDedup = useCallback(
    (on: boolean) => void send({ type: 'dedup', on }),
    [send],
  );
  const setRecord = useCallback(
    (on: boolean) => void send({ type: 'record', on }),
    [send],
  );
  const clearRecord = useCallback(
    () => void send({ type: 'clearRecord' }),
    [send],
  );
  const setTashkeel = useCallback(
    (on: boolean) => void send({ type: 'tashkeel', on }),
    [send],
  );
  const setHistoryLimit = useCallback(
    (rows: number) => void send({ type: 'historyLimit', rows }),
    [send],
  );
  const setTalk = useCallback(
    (on: boolean) => void send({ type: 'talk', on }),
    [send],
  );
  const setTalkPair = useCallback(
    (my: SpokenLanguage, their: SpokenLanguage) =>
      void send({ type: 'talkPair', my, their }),
    [send],
  );
  const setTalkModels = useCallback(
    (speechModel: string, textModel: string) =>
      void send({ type: 'talkModels', speechModel, textModel }),
    [send],
  );
  const setTalkLanguageModel = useCallback(
    (model: string) => void send({ type: 'talkLanguageModel', model }),
    [send],
  );
  const setTalkSpeakTheirs = useCallback(
    (on: boolean) => void send({ type: 'talkSpeakTheirs', on }),
    [send],
  );
  /** Empty means the conversation's model. */
  const setConferenceModels = useCallback(
    (speechModel: string, textModel: string) =>
      void send({ type: 'conferenceModels', speechModel, textModel }),
    [send],
  );
  const downloadModel = useCallback(
    (model: string) => void send({ type: 'modelDownload', model }),
    [send],
  );
  const cancelDownload = useCallback(
    (model: string) => void send({ type: 'modelDownloadCancel', model }),
    [send],
  );
  /**
   * Rewrite one rule the models are given; empty text hands it back to the one
   * this build ships with. The server re-sends the live values, so a rule it
   * refuses leaves the old text on screen.
   */
  const setPrompt = useCallback(
    (kind: PromptKind, text: string) =>
      void send({ type: 'prompt', kind, text }),
    [send],
  );
  // The page has already dropped its own list; the last exchange leaves with it,
  // because what was erased is not something to keep showing underneath.
  const clearTurns = useCallback(() => {
    setLastTurn(null);
    void send({ type: 'clearTurns' });
  }, [send]);
  const resetStoredSettings = useCallback(
    () => void send({ type: 'resetSettings' }),
    [send],
  );

  // The server starts from its own env; a connection saved in this tab is the
  // user's later choice, so it wins. Pushed up once on the first snapshot, and
  // never read back down.
  const serverEndpoint = stats?.runtime.ollamaUrl;
  useEffect(() => {
    if (connectionRestored.current || serverEndpoint === undefined) return;
    connectionRestored.current = true;
    const stored = readStoredConnection(
      window.sessionStorage,
      window.location.origin,
    );
    if (!stored) return;
    setEndpointToken(stored.authorization ?? '');
    // Sent even when the address already matches: after a reload the server
    // has no credential, and the address alone does not say so.
    if (stored.url !== serverEndpoint || stored.authorization) {
      void send({
        type: 'ollama',
        url: stored.url,
        authorization: stored.authorization,
      });
    }
  }, [serverEndpoint, send]);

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

  /**
   * Whether a browser with no voice choice of its own should read sentences out
   * loud. The same flip is applied to this browser too, so the switch does what
   * it looks like on the machine it is being used on.
   */
  const setSpeakDefault = useCallback(
    (on: boolean) => {
      void send({ type: 'speak', on });
      updateSpeech({ speak: on });
      if (!on) stopSpeaking();
    },
    [send, updateSpeech],
  );

  /**
   * Forget what *this browser* remembered: the voice choices, and the endpoint
   * with its token. The settings the server remembers are a separate command —
   * one visitor's machine must not silently undo another's choices.
   */
  const clearBrowserSettings = useCallback(() => {
    clearSpeechSettings();
    writeStoredConnection(window.sessionStorage, { url: '' });
    setEndpointToken('');
    // With nothing stored, the server default owns this browser again, so the
    // next snapshot may apply it — and this one is applied right away.
    serverVoiceApplied.current = false;
    setSpeech((prev) => ({ ...prev, speak: state?.speak ?? prev.speak }));
  }, [state?.speak]);

  /**
   * Which of the server's language rows this browser can speak. A row the
   * browser cannot speak stays visible but disabled, so the reason is legible.
   */
  const speakable = useMemo(
    () => speakableLanguages(state?.languages ?? [], voices),
    [state?.languages, voices],
  );
  const language = state?.language ?? 'en';
  const languageRtl =
    state?.languages.some((option) => option.code === language && option.rtl) ??
    false;

  /**
   * The microphone, held here rather than on the conversation page: the ring's
   * microphone button is bound on every page, and a press that only worked on one
   * screen would be a dead button on the others. What was said is a page's
   * business — the transcript is on `/talk`, the last exchange on Live — but the
   * recording itself belongs with the rest of what a press can ask for.
   */
  const mic = useTalk({
    on: Boolean(stats?.runtime.talk.allowed && stats?.runtime.talk.on),
  });
  /** A microphone this page may open now: the browser can record, and a conversation is on. */
  const canListen = mic.phase !== 'off' && mic.canRecord;
  /** Read by the ring's rules, which are installed once and must see the live phase. */
  const micRef = useRef(mic);
  micRef.current = mic;

  /** Said at once, over whatever the voice is doing or holding. */
  const announce = useCallback((text: string): void => {
    stopSpeaking();
    resumeSpeech();
    speak(text, 'high', speechRef.current, languageRef.current);
  }, []);

  const sendQuestion = useCallback(
    async (body: FormData): Promise<string | null> => {
      let reason = 'The server could not be reached.';
      try {
        const res = await fetch('/api/question', { method: 'POST', body });
        const payload: unknown = await res.json().catch(() => null);
        const fields =
          payload && typeof payload === 'object'
            ? (payload as { question?: unknown; error?: unknown })
            : {};
        if (res.ok && typeof fields.question === 'string') {
          announce(fields.question);
          describeNow('ask');
          return null;
        }
        reason =
          typeof fields.error === 'string'
            ? fields.error
            : 'No question was heard.';
      } catch {
        // The reason above stands.
      }
      notice(reason);
      return reason;
    },
    [announce, describeNow, notice],
  );

  /** The ring's question microphone: it needs no conversation switched on. */
  const questionMic = useTalk({
    on: Boolean(stats?.runtime.talk.allowed),
    send: sendQuestion,
    onFailure: () => {
      const sentence = noQuestionSentence(languageRef.current);
      notice(sentence);
      announce(sentence);
    },
  });
  const canAsk = questionMic.phase !== 'off' && questionMic.canRecord;
  const questionRef = useRef(questionMic);
  questionRef.current = questionMic;
  questionPhaseRef.current = questionMic.phase;

  const cycleMode = useCallback(() => {
    const i = state?.mode ? MODE_ORDER.indexOf(state.mode) : -1;
    setMode(MODE_ORDER[(i + 1) % MODE_ORDER.length] ?? 'guide');
  }, [state?.mode, setMode]);

  const repeatLast = useCallback(() => {
    const text = lastSpokenRef.current;
    if (!text) return;
    speak(text, 'normal', speechRef.current, languageRef.current);
  }, []);

  /**
   * One accepted ring press, carried out with the page's own actions.
   *
   * Nothing here is a second way to do something: each command calls the same
   * callback a click or a keyboard key calls, so the ring cannot leave the HUD
   * showing something the page does not know about. `quit` never arrives — a page
   * cannot close its own tab, so the shared rules refuse that button here.
   */
  const runRemote = useCallback(
    (command: RemoteRunCommand): void => {
      /** A wearer cannot see the mode change, so it is named and answered at once. */
      const select = (mode: AssistMode): void => {
        announce(spokenModeName(mode, languageRef.current));
        setMode(mode);
        describeNow(mode);
      };
      const step = (by: number): void => {
        const at = modeRef.current ? MODE_ORDER.indexOf(modeRef.current) : -1;
        const n = MODE_ORDER.length;
        select(MODE_ORDER[(at + by + n) % n] ?? 'guide');
      };
      switch (command.action) {
        case 'describe':
          describeNow();
          break;
        case 'stop':
          // The stop button means "be quiet", and a recording left open is the
          // loudest thing the page is doing: it is thrown away rather than left
          // running with nobody holding it.
          micRef.current.cancel();
          questionRef.current.cancel();
          stopSpeaking();
          break;
        case 'repeat-last':
          repeatLast();
          break;
        case 'speech-pause':
          pauseSpeech();
          break;
        case 'speech-resume':
          resumeSpeech();
          break;
        case 'listen':
          questionRef.current.cancel();
          micRef.current.start();
          break;
        case 'listen-question':
          micRef.current.cancel();
          // The page's own voice must not end up in the recording.
          stopSpeaking();
          questionRef.current.start();
          break;
        case 'send':
          if (questionRef.current.phase === 'listening') {
            questionRef.current.stop();
          } else {
            micRef.current.stop();
          }
          break;
        case 'status':
          announce(
            statusSentence(
              {
                mode: modeRef.current ?? 'guide',
                running: statsRef.current?.running ?? false,
                fault: !connectedRef.current
                  ? 'offline'
                  : statsRef.current?.modelFault
                    ? 'model'
                    : null,
              },
              languageRef.current,
            ),
          );
          break;
        case 'mute':
          toggleMute();
          break;
        case 'run':
          setRunning(true);
          break;
        case 'pause':
          setRunning(false);
          break;
        case 'mode-next':
          step(1);
          break;
        case 'mode-previous':
          step(-1);
          break;
        case 'mode': {
          // A map names a mode as text, and the map a browser remembers may be
          // older than the modes this build has. One that no longer exists does
          // nothing rather than putting the HUD in a mode it cannot render.
          const wanted = MODE_ORDER.find((mode) => mode === command.mode);
          if (wanted) select(wanted);
          break;
        }
        case 'quit':
          break;
      }
    },
    [announce, describeNow, repeatLast, toggleMute, setRunning, setMode],
  );

  /**
   * One press of the microphone: open it, or end the sentence that is running and
   * send what was heard. The same branch the Talk button uses, so a ring press, a
   * click, and the button in the picture of the ring all mean one thing.
   */
  const toggleMic = useCallback((): void => {
    if (questionRef.current.phase === 'listening') questionRef.current.stop();
    else if (micRef.current.phase === 'listening') micRef.current.stop();
    else micRef.current.start();
  }, []);

  const remote = useRemote({
    // Read live rather than captured: the same button means "be quiet" while a
    // sentence is still being said, "give it back" while one is held, and "tell me
    // now" in the quiet after it. `running` is the engine's answer over SSE, not what
    // the page last asked for, so a press cannot be fooled by a start that failed.
    appState: () => ({
      speech: voiceState(),
      running: statsRef.current?.running ?? false,
      recording:
        micRef.current.phase === 'listening' ||
        questionRef.current.phase === 'listening',
    }),
    isMuted: () => !speechRef.current.speak,
    mic: canListen,
    spokenQuestion: canAsk,
    run: runRemote,
  });
  // The page's shortcuts ask the ring's rules whether a key is theirs, so one
  // press is never counted twice. Kept in a ref because the listener is
  // installed once and the bridge is a new object on every render.
  const remoteOwnsRef = useRef(remote.owns);
  remoteOwnsRef.current = remote.owns;

  /**
   * Keyboard shortcuts mirroring the CLI's live keys, so muscle memory
   * transfers. Suppressed while typing so the question box accepts letters, and
   * below the focused control so `Tab` and `Space` keep working there. `Tab` is
   * never a page shortcut here the way it is in the terminal: a browser needs it
   * to move focus, and the mode picker is reachable without it.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // A button on the ring acts first: the same letter typed on a keyboard is
      // the page's, but a ring press that maps to this key must not run the page's
      // shortcut on top of the command the remote layer is already carrying out.
      if (remoteOwnsRef.current(e)) return;
      const facts = keyFacts(e);
      if (facts.meta || facts.ctrl || facts.alt) return;
      // A field the user types in keeps every letter, and on a focused control
      // `Tab` moves focus and `Space` presses the button. The page's shortcuts
      // start below both — the same rule the ring follows, or a keyboard user
      // could not leave the control they are on.
      if (facts.inTextField || belongsToControl(facts)) return;

      const mapped = modes.find((m) => m.keyHint === e.key.toLowerCase());
      if (mapped) {
        e.preventDefault();
        setMode(mapped.key);
        return;
      }
      switch (e.key) {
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
  }, [modes, setMode, describeNow, toggleMute]);

  return {
    connected,
    state,
    caption,
    silent,
    silentResult,
    discarded,
    stats,
    // Live settings. `state.settings` is the startup snapshot and never changes.
    runtime: stats?.runtime ?? null,
    modes,
    frameSeq,
    health,
    notices,
    speech,
    speechSupported: browserSpeech,
    voices,
    language,
    /** One row per language the model can answer in, with the server's verdict. */
    languageChoices: state?.languages ?? [],
    /** The subset of `languageChoices` this browser can speak out loud. */
    speakable,
    languageRtl,
    /** The mode spec of the current mode, for labels and hints. */
    currentMode: modes.find((m) => m.key === state?.mode),
    setMode,
    describeNow,
    askQuestion,
    setRunning,
    recheckHealth,
    updateSpeech,
    setLanguage,
    toggleMute,
    cycleMode,
    setSource,
    setIntervalSec,
    setModel,
    setTashkeelModel,
    setTashkeelSelection,
    setEndpoint,
    endpointToken,
    setHazard,
    setDedup,
    setRecord,
    clearRecord,
    setTashkeel,
    setHistoryLimit,
    /** The conversation: the last exchange, and everything the page can change. */
    lastTurn,
    heard,
    /** The microphone, and whether this page may open one now. See `use-talk.ts`. */
    mic,
    canListen,
    toggleMic,
    setTalk,
    setTalkPair,
    setTalkModels,
    setTalkLanguageModel,
    setTalkSpeakTheirs,
    setConferenceModels,
    downloadModel,
    cancelDownload,
    clearTurns,
    /** The room: its captions and holes, and everything the page can change. */
    sessionCaptions,
    sessionGaps,
    lastSegment,
    startSession,
    stopSession,
    setSessionChannels,
    setSessionKeepAudio,
    clearSessionCaptions,
    setConferenceChannel,
    setConferenceSpeak,
    /** This browser's own view of the room: its channel, and whether it speaks. */
    conference,
    setPrompt,
    resetStoredSettings,
    setSpeakDefault,
    clearBrowserSettings,
    /** The ring: its mapping, its notices, its key log. See `use-remote.ts`. */
    remote,
  };
}

export type Hud = ReturnType<typeof useHud>;
