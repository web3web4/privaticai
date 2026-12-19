/**
 * Taking every key for one question.
 *
 * Someone naming a ring button has to be able to press *anything* — the key the page
 * answers with, the key the ring answers with, a key neither has heard of. So this
 * listens on `window` in the capture phase and stops the event where it stands:
 * nothing below it sees the press, which is why neither the page's own shortcuts nor
 * the ring's listener have to know a naming session is happening.
 *
 * Media buttons are the one kind of key that does not arrive as a key event: a page
 * only receives play, pause and stop after it claims the browser's media session, and
 * only one owner can hold that claim. So the page keeps the claim it already holds for
 * the ring and hands the press here instead while a question waits — see
 * {@link captureMediaButton}. A button is named as the same code the map line it ends
 * up in is written against, which is what makes a media button answer to the same press
 * afterwards.
 */
'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { keyFacts, type KeyboardLike } from './remote-keys';

/** How long to wait for a press before the question is said again. */
export const CAPTURE_TIMEOUT_MS = 8000;

/**
 * The media buttons a page can claim, and the key each one arrives as.
 *
 * The code is what a map line is written against, so the claim and the naming have to
 * agree on it. The browser reports play and pause as one button, so both read as
 * `MediaPlayPause`.
 */
export const MEDIA_SESSION_ACTIONS: [MediaSessionAction, string][] = [
  ['play', 'MediaPlayPause'],
  ['pause', 'MediaPlayPause'],
  ['stop', 'MediaStop'],
];

export interface KeyCaptureHandlers {
  /** A key arrived while the question was waiting. */
  /**
   * A key was pressed. `at` is this machine's clock at the moment it arrived, which
   * is what lets a setup tell the two letters of one button from two button presses.
   */
  onKey(code: string, at: number): void;
  /** Escape: the person changed their mind. */
  onCancel(): void;
  /** Nothing arrived in time — the question is worth saying again. */
  onWait(): void;
}

/** How many questions are waiting right now. */
let holders = 0;
const watchers = new Set<() => void>();

/** Who hears a media button right now, or nobody. */
let mediaSink: ((code: string) => void) | null = null;

/**
 * Reports a media button to a naming session, and says whether it took it.
 *
 * The page holds the browser's claim on those buttons for the ring, so it is the one
 * who receives them and has to say where a press goes: to the question, when one is
 * waiting, and to the ring otherwise.
 */
export function captureMediaButton(code: string): boolean {
  if (mediaSink === null) return false;
  mediaSink(code);
  return true;
}

/**
 * Whether a naming session holds the keys and the media buttons right now.
 *
 * A key handler reads this synchronously, so it stands down whether or not React has
 * re-rendered since the question was asked.
 */
export function keyCaptureHeld(): boolean {
  return holders > 0;
}

function subscribe(handler: () => void): () => void {
  watchers.add(handler);
  return () => watchers.delete(handler);
}

/**
 * Whether a naming session is holding the keys and the media buttons.
 *
 * A server render has no keys to hold, so it always answers `false`: the page looks
 * the same in the HTML as in the first client render, and the answer arrives with
 * the first effect.
 */
export function useKeyCaptureHeld(): boolean {
  return useSyncExternalStore(subscribe, keyCaptureHeld, () => false);
}

/**
 * Listen for exactly one key while `active`.
 *
 * Handlers are read through a ref, so the listener is installed once per wait rather
 * than once per render — and a handler that closes over a fresh state cannot make a
 * key be missed.
 */
export function useKeyCapture(
  active: boolean,
  handlers: KeyCaptureHandlers,
): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!active) return;
    holders += 1;
    for (const notify of watchers) notify();
    const sink = (code: string): void =>
      handlersRef.current.onKey(code, Date.now());
    mediaSink = sink;

    // Said again until something is pressed: a person who was reading the page, or
    // who did not hear it the first time, should not have to guess that the page is
    // still waiting.
    const timer = setInterval(
      () => handlersRef.current.onWait(),
      CAPTURE_TIMEOUT_MS,
    );

    const onKeyDown = (event: KeyboardEvent): void => {
      // Nothing below this point may see the press, including the ring's own
      // listener and the page's shortcuts.
      event.stopImmediatePropagation();
      event.preventDefault();
      if (event.repeat) return;
      const facts = keyFacts(event as unknown as KeyboardLike);
      if (facts.code === 'Escape') {
        handlersRef.current.onCancel();
        return;
      }
      // A browser shortcut the page cannot really take (Cmd+R, Ctrl+T) is still
      // reported: on some rings that is a button, and the next step can say no.
      handlersRef.current.onKey(facts.code, Date.now());
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });

    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      if (mediaSink === sink) mediaSink = null;
      holders -= 1;
      if (holders < 0) holders = 0;
      for (const notify of watchers) notify();
    };
  }, [active]);
}
