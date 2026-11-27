/**
 * Everything the user can command, plus the browser's own speech settings.
 *
 * Speech lives here (not on the server) because a browser tab is what the user
 * has open: the server's `/usr/bin/say` would talk at whoever sits at that
 * machine. Autoplay policies also mean the browser only speaks after a gesture,
 * which is why `speak` defaults off and the mute button is prominent.
 */
'use client';

import { useState, type FormEvent } from 'react';
import type { Hud } from './use-hud';

export function Controls({ hud }: { hud: Hud }) {
  const [question, setQuestion] = useState('');
  const running = hud.stats?.running ?? false;

  const submitQuestion = (e: FormEvent): void => {
    e.preventDefault();
    hud.askQuestion(question);
  };

  return (
    <div className="flex flex-col items-start gap-[0.6rem]">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="border-accent bg-accent font-[650] text-[#06121f]"
          onClick={() => hud.setRunning(!running)}
          disabled={!hud.connected}
        >
          {running ? 'Stop' : 'Start'}
        </button>
        <button type="button" onClick={() => hud.describeNow()} disabled={!hud.connected}>
          Describe now
        </button>
        <button
          type="button"
          className={hud.speech.speak ? 'border-ok text-ok' : ''}
          aria-pressed={hud.speech.speak}
          onClick={hud.toggleMute}
        >
          {hud.speech.speak ? 'Voice on' : 'Voice off'}
        </button>
      </div>

      <form className="flex w-[min(460px,100%)] items-center gap-2" onSubmit={submitQuestion}>
        <label htmlFor="question">Ask</label>
        <input
          id="question"
          type="text"
          className="min-w-0 flex-1"
          value={question}
          placeholder={hud.state?.question ?? 'What is directly in front of me?'}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button type="submit" disabled={!question.trim() || !hud.connected}>
          Ask
        </button>
      </form>

      {hud.speechSupported ? (
        <details className="w-full [&>summary]:min-h-[40px] [&>summary]:cursor-pointer [&>summary]:text-muted">
          <summary>Voice settings</summary>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[0.6rem] pt-2">
            <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
              Rate
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={hud.speech.rate}
                onChange={(e) => hud.updateSpeech({ rate: Number(e.target.value) })}
              />
              <span className="font-mono text-[0.75rem] text-muted">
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
                onChange={(e) => hud.updateSpeech({ pitch: Number(e.target.value) })}
              />
              <span className="font-mono text-[0.75rem] text-muted">
                {hud.speech.pitch.toFixed(2)}
              </span>
            </label>
            <label className="flex flex-col gap-[0.3rem] text-[0.85rem] text-muted">
              Voice
              <select
                value={hud.speech.voice}
                onChange={(e) => hud.updateSpeech({ voice: e.target.value })}
              >
                <option value="">System default</option>
                {hud.voices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      ) : (
        <p className="m-0 text-muted">This browser has no speech engine; captions only.</p>
      )}
    </div>
  );
}
