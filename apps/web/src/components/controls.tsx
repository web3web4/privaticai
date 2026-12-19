/**
 * The things a person can command, plus this browser's own speech settings.
 *
 * Speech lives here (not on the server) because a browser tab is what the user
 * has open: the server's `/usr/bin/say` would talk at whoever sits at that
 * machine. Autoplay policies also mean the browser only speaks after a gesture,
 * which is why `speak` defaults off and the voice button is prominent.
 *
 * Each control is deliberately small and takes the commands it needs, so a page
 * can put the run button in its status bar, the language picker on the Voice
 * page and both anywhere else they belong.
 */
'use client';

import { useState, type FormEvent } from 'react';
import type { LanguageOption } from '@web3web4/privatic-core/types';
import type { Hud } from './use-hud';

/** Start or stop the loop. Stopping keeps the source open, so it restarts fast. */
export function RunButton({
  running,
  disabled,
  onToggle,
}: {
  running: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="border-accent bg-accent font-[650] text-[#06121f]"
      onClick={onToggle}
      disabled={disabled}
    >
      {running ? 'Stop' : 'Start'}
    </button>
  );
}

/** One analysis, now, without changing the standing mode. */
export function DescribeButton({
  disabled,
  onDescribe,
}: {
  disabled: boolean;
  onDescribe: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onDescribe}
      disabled={disabled}
    >
      Describe now
    </button>
  );
}

/** This tab's speech switch. `m` does the same thing. */
export function VoiceButton({
  on,
  disabled = false,
  onToggle,
}: {
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={on ? 'border-ok text-ok' : ''}
      aria-pressed={on}
      onClick={onToggle}
      disabled={disabled}
    >
      {on ? 'Voice on' : 'Voice off'}
    </button>
  );
}

/**
 * Ask one question. Sending it also makes `ask` the standing mode, exactly like
 * `a` in the terminal, so the next look answers the same question.
 */
export function AskBox({ hud }: { hud: Hud }) {
  const [question, setQuestion] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    hud.askQuestion(question);
  }

  return (
    <form
      className="flex w-full items-center gap-2"
      onSubmit={submit}
    >
      <label
        htmlFor="question"
        className="shrink-0 text-[0.85rem] font-[600]"
      >
        Ask
      </label>
      <input
        id="question"
        type="text"
        className="min-w-0 flex-1"
        value={question}
        placeholder={hud.state?.question ?? 'What is directly in front of me?'}
        onChange={(event) => setQuestion(event.target.value)}
      />
      <button
        type="submit"
        disabled={!question.trim() || !hud.connected}
      >
        Ask
      </button>
    </form>
  );
}

/** Which language the answer comes in, with the reason a row is not speakable. */
export function LanguagePicker({ hud }: { hud: Hud }) {
  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor="language"
        className="text-[0.8rem] font-[600]"
      >
        Spoken language
      </label>
      <select
        id="language"
        value={hud.language}
        disabled={!hud.connected}
        onChange={(event) => {
          const chosen = hud.languageChoices.find(
            (option) => option.code === event.target.value,
          );
          if (chosen) hud.setLanguage(chosen.code);
        }}
      >
        {hud.languageChoices.map((option) => (
          <option
            key={option.code}
            value={option.code}
            disabled={!option.supports}
          >
            {option.nativeName} ({option.name})
            {option.supports && !option.known ? ' — untested' : ''}
            {option.supports &&
            hud.speechSupported &&
            !hud.speakable.has(option.code)
              ? ' — captions only'
              : ''}
          </option>
        ))}
      </select>
      <p className="m-0 text-[0.78rem] text-muted">
        {languageNote(
          hud.languageChoices,
          hud.language,
          hud.speechSupported,
          hud.speakable,
        )}
      </p>
    </div>
  );
}

/**
 * The line under the picker. Selection is gated only by `supports` — the model
 * must answer in the language — so every other limitation is explained here:
 * an unrecognised family is untested, and a language with no installed voice is
 * captions-only. A browser with no speech engine shows captions anyway.
 */
function languageNote(
  options: readonly LanguageOption[],
  current: LanguageOption['code'],
  speechSupported: boolean,
  speakable: ReadonlySet<LanguageOption['code']>,
): string {
  const option = options.find((o) => o.code === current);
  if (!option) return '';
  if (!option.supports)
    return `The selected model cannot answer in ${option.name}.`;
  if (!option.known) {
    return `${option.name} is untested with this model — it may answer in English. See docs/SPEECH-LANGUAGES.md.`;
  }
  if (speechSupported && !speakable.has(option.code)) {
    return `No installed voice speaks ${option.name} — captions only. See docs/SPEECH-LANGUAGES.md.`;
  }
  return option.rtl ? `${option.name} is written right to left.` : '';
}

/**
 * The voice this browser speaks with, and how fast and how high. Nothing here
 * reaches the server: `speechSynthesis` is the operating system's voice in this
 * tab, chosen per browser.
 */
export function VoiceSliders({ hud }: { hud: Hud }) {
  if (!hud.speechSupported) {
    return (
      <p className="m-0 text-[0.85rem] text-muted">
        This browser has no speech engine, so sentences appear as captions only.
        Everything else on this page still works.
      </p>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
      <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
        Rate
        <input
          type="range"
          min={0.5}
          max={2}
          step={0.05}
          value={hud.speech.rate}
          onChange={(event) =>
            hud.updateSpeech({ rate: Number(event.target.value) })
          }
        />
        <span className="font-mono text-[0.8rem] text-muted">
          {hud.speech.rate.toFixed(2)}×
        </span>
      </label>
      <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
        Pitch
        <input
          type="range"
          min={0.5}
          max={1.8}
          step={0.05}
          value={hud.speech.pitch}
          onChange={(event) =>
            hud.updateSpeech({ pitch: Number(event.target.value) })
          }
        />
        <span className="font-mono text-[0.8rem] text-muted">
          {hud.speech.pitch.toFixed(2)}
        </span>
      </label>
      <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
        Voice
        <select
          value={hud.speech.voice}
          onChange={(event) => hud.updateSpeech({ voice: event.target.value })}
        >
          <option value="">System default</option>
          {hud.voices.map((voice) => (
            <option
              key={voice.name}
              value={voice.name}
            >
              {voice.name} ({voice.lang})
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
