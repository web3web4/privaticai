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
    <div className="controls">
      <div className="control-row">
        <button
          type="button"
          className="primary"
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
          className={hud.speech.speak ? 'is-on' : ''}
          aria-pressed={hud.speech.speak}
          onClick={hud.toggleMute}
        >
          {hud.speech.speak ? 'Voice on' : 'Voice off'}
        </button>
      </div>

      <form className="ask" onSubmit={submitQuestion}>
        <label htmlFor="question">Ask</label>
        <input
          id="question"
          type="text"
          value={question}
          placeholder={hud.state?.question ?? 'What is directly in front of me?'}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button type="submit" disabled={!question.trim() || !hud.connected}>
          Ask
        </button>
      </form>

      {hud.speechSupported ? (
        <details className="speech-settings">
          <summary>Voice settings</summary>
          <div className="speech-grid">
            <label>
              Rate
              <input
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={hud.speech.rate}
                onChange={(e) => hud.updateSpeech({ rate: Number(e.target.value) })}
              />
              <span className="mono">{hud.speech.rate.toFixed(2)}×</span>
            </label>
            <label>
              Pitch
              <input
                type="range"
                min={0.5}
                max={1.8}
                step={0.05}
                value={hud.speech.pitch}
                onChange={(e) => hud.updateSpeech({ pitch: Number(e.target.value) })}
              />
              <span className="mono">{hud.speech.pitch.toFixed(2)}</span>
            </label>
            <label>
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
        <p className="muted">This browser has no speech engine; captions only.</p>
      )}
    </div>
  );
}
