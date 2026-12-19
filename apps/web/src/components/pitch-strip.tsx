/**
 * The line that says what this is, on the page a visitor lands on.
 *
 * Its one job is to make the next ten seconds obvious: the claims are only
 * worth printing because they are true of this build, and the button is chosen
 * from the live source so it is always the step that actually makes a sentence
 * appear. On a demo source that step is to ask for one; on a camera it is to
 * stop waiting for a permission nobody has granted yet.
 */
'use client';

import { pitchActionFor, PITCH_CLAIMS } from './status';
import { Pill } from './ui';
import type { Hud } from './use-hud';

export function PitchStrip({ hud }: { hud: Hud }) {
  const action = pitchActionFor(hud.stats?.source);
  const running = hud.stats?.running ?? false;

  return (
    <section
      aria-label="What this is"
      className="rounded-card border border-accent/40 bg-[linear-gradient(135deg,rgba(77,163,255,0.14),rgba(26,26,33,0)_60%)] p-4 sm:p-5"
    >
      <p className="m-0 text-[1.05rem] leading-[1.35] font-semibold sm:text-[1.2rem]">
        A camera that reads the room to you, in one sentence — on this machine,
        with no cloud in the way.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {PITCH_CLAIMS.map((claim) => (
          <Pill
            key={claim}
            tone="ok"
          >
            {claim}
          </Pill>
        ))}
      </div>
      {action !== 'wait' && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {action === 'demo' ? (
            <button
              type="button"
              className="border-accent bg-accent font-[650] text-[#06121f]"
              disabled={!hud.connected}
              onClick={() => {
                hud.setSource('demo');
                if (!running) hud.setRunning(true);
              }}
            >
              Show it working on demo frames
            </button>
          ) : (
            <button
              type="button"
              className="border-accent bg-accent font-[650] text-[#06121f]"
              disabled={!hud.connected}
              onClick={() => hud.describeNow()}
            >
              Say what it sees, right now
            </button>
          )}
          <span className="text-[0.78rem] text-muted">
            {action === 'demo'
              ? 'Drawn frames: no camera to allow, nothing plugged in.'
              : 'One model call, and the answer lands below in the caption.'}
          </span>
        </div>
      )}
    </section>
  );
}
