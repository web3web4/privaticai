/**
 * When a room that is being sent counts as gone quiet, and what is said about it.
 *
 * The bug this holds: the capture used to release the microphone the moment the
 * tab was hidden. Pressing "Full screen" on a language opens a tab, which hides
 * the tab sending the room, so the control that puts a caption on a second screen
 * stopped the captions in every language. The rule is now about audio that
 * actually stopped, not about visibility, and these tests pin the parts of that
 * rule a person can see: one warning per stall, the warning cleared by returning
 * audio, and a nudge that keeps being tried while the room stays quiet.
 */
import { describe, it, expect } from 'vitest';
import {
  RESUME_COOLDOWN_MS,
  STALL_MS,
  hearAudio,
  startWatch,
  tickWatch,
} from '../src/components/room-audio-stall.js';

const T0 = 1_000_000;

describe('room audio stall watch', () => {
  it('says nothing while the audio is flowing', () => {
    const watch = startWatch(T0);
    const tick = tickWatch(watch, T0 + STALL_MS - 1);
    expect(tick.quiet).toBe(false);
    expect(tick.resume).toBe(false);
    expect(tick.watch.warned).toBe(false);
  });

  it('calls a room quiet once the audio has been gone long enough', () => {
    const watch = startWatch(T0);
    const tick = tickWatch(watch, T0 + STALL_MS);
    expect(tick.quiet).toBe(true);
    expect(tick.watch.warned).toBe(true);
  });

  it('nudges the audio clock once, then waits out the cooldown', () => {
    const first = tickWatch(startWatch(T0), T0 + STALL_MS);
    expect(first.resume).toBe(true);

    const second = tickWatch(first.watch, T0 + STALL_MS + 1000);
    expect(second.quiet).toBe(true);
    expect(second.resume).toBe(false);

    const third = tickWatch(
      second.watch,
      T0 + STALL_MS + RESUME_COOLDOWN_MS + 1000,
    );
    expect(third.resume).toBe(true);
  });

  it('warns once per stall instead of rewriting the page every tick', () => {
    const first = tickWatch(startWatch(T0), T0 + STALL_MS);
    const second = tickWatch(first.watch, T0 + STALL_MS + 2000);
    expect(second.quiet).toBe(true);
    expect(second.watch.warned).toBe(true);
  });

  it('clears the warning when the room comes back', () => {
    const stalled = tickWatch(startWatch(T0), T0 + STALL_MS).watch;
    expect(stalled.warned).toBe(true);

    const heard = hearAudio(stalled, T0 + STALL_MS + 500);
    const tick = tickWatch(heard, T0 + STALL_MS + 1500);
    expect(tick.quiet).toBe(false);
    expect(tick.watch.warned).toBe(false);
  });

  it('fresh audio alone is enough to end a reported stall', () => {
    const stalled = tickWatch(startWatch(T0), T0 + STALL_MS).watch;
    const heard = hearAudio(stalled, T0 + STALL_MS + 100);
    expect(heard.warned).toBe(false);
    expect(heard.lastAudioAt).toBe(T0 + STALL_MS + 100);
  });

  it('chases a stall from the first tick after it begins', () => {
    // A watcher created at the moment the capture opened must not make a person
    // wait two cooldowns for the first attempt to bring the audio back.
    const watch = startWatch(T0);
    const tick = tickWatch(watch, T0 + STALL_MS);
    expect(tick.resume).toBe(true);
  });
});
