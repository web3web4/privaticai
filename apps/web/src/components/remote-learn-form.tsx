/**
 * Naming a ring button by pressing it.
 *
 * The map box asks something a person wearing a ring cannot easily do: press a
 * button, read a code out of a log, remember it, type it. This asks the question the
 * other way round — press first, then choose what that button should do — and says
 * every step out loud.
 *
 * The step machine lives in `remote-learn.ts` and the keys in `use-key-capture.ts`;
 * this only draws a step and says it. A binding is saved the moment it is made, so
 * closing the tab loses nothing, and the saved text is the same text the Advanced box
 * shows: there is no second copy of a mapping that could disagree with the first.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpokenLanguage } from '@web3web4/privatic-core/types';
import {
  canStop,
  choose,
  choicesFor,
  pressButton,
  reask,
  restingRemote,
  speakFor,
  startLearning,
  stopLearning,
  type LearnState,
} from './remote-learn';
import { loadSpeechSettings, speak } from './speech';
import { useKeyCapture } from './use-key-capture';

export interface RemoteLearnProps {
  /** The map as it is saved right now. */
  map: string;
  /** The language the page speaks, so a prompt is said in the voice already in use. */
  language: SpokenLanguage;
  /** Save a map with one more binding on it, and use it instead of a shipped map. */
  onBind(map: string): void;
}

export function RemoteLearnForm({ map, language, onBind }: RemoteLearnProps) {
  const [learn, setLearn] = useState<LearnState>(() => restingRemote(map));
  const promptRef = useRef<HTMLParagraphElement | null>(null);
  const startRef = useRef<HTMLButtonElement | null>(null);
  /** Whether a naming session has been started, so opening the page never takes focus. */
  const started = useRef(false);

  // A map saved somewhere else — the Advanced box, another tab — becomes the working
  // copy again as soon as nothing is being named. Mid-question it is left alone: the
  // binding in progress is written against the map it started from.
  useEffect(() => {
    setLearn((prev) =>
      prev.step.kind === 'arm' && prev.map !== map ? { ...prev, map } : prev,
    );
  }, [map]);

  const listening =
    learn.step.kind === 'waiting' || learn.step.kind === 'problem';

  const onKey = useCallback(
    (code: string, at: number) =>
      setLearn((prev) => pressButton(prev, code, at)),
    [],
  );
  const onCancel = useCallback(() => setLearn(stopLearning), []);
  const onWait = useCallback(() => setLearn((prev) => reask(prev)), []);
  useKeyCapture(listening, { onKey, onCancel, onWait });

  /**
   * Every step says itself once, and moves focus to the question.
   *
   * The button that started a step is usually gone by the time the next one is drawn,
   * and focus left on a removed element lands on the page body, where a screen reader
   * has nothing to read. The live region announces the step; the voice repeats it for
   * anyone using this page without a screen reader.
   */
  useEffect(() => {
    if (learn.step.kind === 'arm') {
      if (started.current) startRef.current?.focus();
      return;
    }
    started.current = true;
    const text = speakFor(learn);
    if (text !== '') speak(text, 'high', loadSpeechSettings(), language);
    promptRef.current?.focus();
  }, [learn, language]);

  function onChoice(value: string): void {
    const next = choose(learn, value);
    if (next.step.kind === 'bound' && next.map !== learn.map) onBind(next.map);
    setLearn(next);
  }

  const prompt: string = speakFor(learn);
  const options = choicesFor(learn);

  return (
    <div className="flex flex-col gap-3 rounded-card border border-line bg-panel p-[0.9rem]">
      <div>
        <h3 className="m-0 text-[0.85rem] font-bold">Name a button</h3>
        <p className="mt-1 mb-0 text-[0.8rem] text-muted">
          Press one button on the ring, then choose what it should do. Nothing
          is typed and no key code is read out. A button is saved as soon as it
          is named, and from then on this browser uses your own map.
        </p>
      </div>

      {learn.step.kind === 'arm' ? (
        <button
          ref={startRef}
          type="button"
          className="self-start"
          onClick={() => setLearn(startLearning)}
        >
          Name a button
        </button>
      ) : (
        <>
          <p
            ref={promptRef}
            tabIndex={-1}
            role="status"
            aria-live="assertive"
            className="m-0 text-[0.9rem] font-semibold outline-none"
          >
            {prompt}
          </p>

          {options.length > 0 && (
            <div
              role="group"
              aria-label="What this button should do"
              className="flex flex-wrap gap-2"
            >
              {options.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className="min-h-[44px]"
                  onClick={() => onChoice(choice.value)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          )}

          {canStop(learn) && (
            <button
              type="button"
              className="self-start"
              onClick={() => setLearn(stopLearning)}
            >
              Stop
            </button>
          )}
        </>
      )}
    </div>
  );
}
