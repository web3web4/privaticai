'use client';

/**
 * The phone surface: one thing to press, then two people reading what came
 * back. Everything is stacked in the order a hand reaches for it, and the only
 * controls are the two presses. The pair, the models and whether the other
 * person's sentence is spoken are shown as text and changed on `/talk`, where a
 * select has room to be a select.
 *
 * The camera reading keeps its press state here rather than in `useHud`: the
 * engine gives a forced analysis no id, so deciding which sentence belongs to
 * this press is this page's business. The rules are in `read-press.ts`; this file
 * owns the state and the clock.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppShell } from '../app-shell';
import { ExchangeCard, HeardCard } from '../exchange-card';
import { languageDirections, speakerLabel } from '../labels';
import {
  READ_WAIT_MS,
  readEnd,
  readStopLine,
  readWait,
  type ReadEnd,
  type ReadWait,
} from '../read-press';
import { Note, Section, field } from '../ui';
import { useHud } from '../use-hud';
import type { Hud } from '../use-hud';
import type { TalkRuntimeDto } from '../../shared/protocol';

/** How often a waiting press wakes up to look at the stream and the clock. */
const READ_POLL_MS = 500;

export function TranslateBoard() {
  const hud = useHud();
  const talk = hud.runtime?.talk;
  return (
    <AppShell hud={hud}>
      {!talk ? (
        <Note tone="warn">
          The page has not heard from the server yet. Reload it.
        </Note>
      ) : !talk.allowed ? (
        <Note tone="warn">
          Spoken conversation is switched off on this machine, by the server.
          This page cannot turn it back on.
        </Note>
      ) : !talk.on ? (
        <Section
          title="Say it"
          description="This page turns one voice into another, so it needs the conversation running."
        >
          <button
            type="button"
            onClick={() => void hud.setTalk(true)}
          >
            Start the conversation
          </button>
        </Section>
      ) : (
        <>
          <PressToTalk
            hud={hud}
            talk={talk}
          />
          <TheExchange
            hud={hud}
            talk={talk}
          />
          <ReadText hud={hud} />
          <ThePair talk={talk} />
        </>
      )}
    </AppShell>
  );
}

/**
 * The one control. It is filled, so it is obviously the button, and it is the
 * first thing on the screen. Its label is the phase, because a person who has
 * pressed and is not sure the press arrived needs the answer in the words, not
 * only in the level meter.
 */
function PressToTalk({ hud, talk }: { hud: Hud; talk: TalkRuntimeDto }) {
  const { mic } = hud;
  const samePair = talk.my === talk.their;
  const listening = mic.phase === 'listening';

  return (
    <Section
      title="Say it"
      description={
        samePair
          ? 'Both languages are set to the same one, so a sentence has nowhere to be answered into.'
          : 'Press it, speak, press it again. The answer appears under the button and is read out.'
      }
    >
      {samePair ? (
        <Note>
          <Link
            href="/talk"
            className="underline"
          >
            Choose two different languages at Talk
          </Link>
        </Note>
      ) : (
        <>
          <button
            type="button"
            aria-pressed={listening}
            disabled={mic.phase === 'off' || mic.phase === 'sending'}
            onClick={hud.toggleMic}
            className="flex min-h-[9rem] w-full flex-col items-center justify-center gap-4 rounded-card border-accent bg-accent px-6 py-8 text-on-accent"
          >
            <span className="text-caption font-caption leading-caption">
              {mic.phase === 'listening'
                ? 'Listening — press again when you have finished'
                : mic.phase === 'sending'
                  ? 'Answering…'
                  : mic.phase === 'off'
                    ? 'Microphone unavailable'
                    : 'Press and speak'}
            </span>
            {/* The one thing on screen that says the microphone is really open. */}
            {listening && (
              <span
                aria-hidden="true"
                className="block h-3 w-full max-w-sm overflow-hidden rounded-full border border-line bg-bg"
              >
                <span
                  className="block h-full rounded-full bg-ok"
                  style={{ width: `${Math.round(mic.level * 100)}%` }}
                />
              </span>
            )}
          </button>

          {listening && (
            <div className="inline-wrap mt-3">
              <button
                type="button"
                onClick={mic.cancel}
              >
                Throw away
              </button>
            </div>
          )}

          {mic.error && <Note tone="warn">{mic.error}</Note>}
          {!mic.canRecord && (
            <Note>
              This browser cannot record a microphone, so write the sentence
              below instead — the conversation works the same either way.
            </Note>
          )}

          <TypedSentence mic={mic} />
        </>
      )}
    </Section>
  );
}

/**
 * The box under the button. On a phone reached over the local network this is
 * not a fallback but the only path: a browser hands out the microphone only
 * over an encrypted address, and the app is served over a plain one.
 */
function TypedSentence({ mic }: { mic: Hud['mic'] }) {
  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void mic.say(field(event, 'said'));
      }}
    >
      <div className="stack min-w-0 grow gap-2">
        <label
          htmlFor="translate-said"
          className="text-micro font-semibold"
        >
          Or write it
        </label>
        <input
          type="text"
          id="translate-said"
          name="said"
          autoComplete="off"
          placeholder="One sentence, in either language"
        />
      </div>
      <button
        type="submit"
        disabled={mic.phase === 'sending'}
      >
        Say it
      </button>
    </form>
  );
}

/**
 * The last exchange, with the other person's sentence on top and larger, because
 * that is the sentence the reader came for whichever side of it they spoke. The
 * line beside the title says who spoke last and is the only way to tell whose
 * turn it is; pressing it swaps the pair, so the next press answers the other
 * person.
 */
function TheExchange({ hud, talk }: { hud: Hud; talk: TalkRuntimeDto }) {
  const directions = languageDirections(hud.languageChoices);
  const turn = hud.lastTurn;
  const latest = hud.heard ?? turn;
  return (
    <Section
      title="The exchange"
      description="What was said, and what it came back as."
      aside={
        latest ? (
          <button
            type="button"
            onClick={() => void hud.setTalkPair(talk.their, talk.my)}
          >
            {`${speakerLabel(latest.heard, talk.my)} spoke last — swap languages`}
          </button>
        ) : null
      }
    >
      {turn && (
        <ExchangeCard
          turn={turn}
          directions={directions}
          myLanguage={talk.my}
          farFirst
        />
      )}
      {/* Below the last exchange, so the sentence being read does not move. */}
      {hud.heard && (
        <HeardCard
          heard={hud.heard}
          directions={directions}
          myLanguage={talk.my}
        />
      )}
      {!latest && (
        <p className="m-0 text-body text-muted">
          Nothing has been said yet. Press the button above, or write a
          sentence.
        </p>
      )}
    </Section>
  );
}

/**
 * One reading of the picture in front of the camera. The sentence it produces is
 * spoken by the ordinary caption path, so nothing here schedules speech; the
 * page shows the words so a misread can be fixed, then sends the corrected
 * sentence as though the person had said it.
 */
function ReadText({ hud }: { hud: Hud }) {
  const camera = hud.runtime?.sourceKind === 'webcam';
  const caption = hud.caption;
  const silent = hud.silentResult;
  const [wait, setWait] = useState<ReadWait | null>(null);
  const [end, setEnd] = useState<ReadEnd | null>(null);
  const [text, setText] = useState('');
  /** A sentence the person has started correcting is never overwritten. */
  const [held, setHeld] = useState(false);
  // The deadline is a moment, not an event, so the page has to wake itself to
  // notice it. Nothing reads this counter; writing it re-runs the effect below.
  const [tick, setTick] = useState(0);

  // A forced analysis carries no id, so the answer is found by watching the
  // stream. `read-press.ts` decides whether a caption or a "nothing" belongs to
  // this press, and the deadline covers the one case where no event ever
  // arrives: a reading of an unmoved sign that the engine filed away as a
  // repeat and emitted nothing at all.
  useEffect(() => {
    if (!wait) return;
    const outcome = readEnd({ wait, camera, caption, silent, at: Date.now() });
    if (outcome === 'answered') {
      if (!held) setText(caption?.text.trim() ?? '');
      setEnd(null);
      setWait(null);
      return;
    }
    if (outcome !== 'waiting') {
      setEnd(outcome);
      setWait(null);
      return;
    }
    const id = window.setTimeout(() => setTick((n) => n + 1), READ_POLL_MS);
    return () => window.clearTimeout(id);
  }, [wait, caption, silent, camera, held, tick]);

  const begin = () => {
    setText('');
    setHeld(false);
    setEnd(null);
    setWait(readWait(hud.frameSeq, hud.caption, Date.now()));
    hud.describeNow('read');
  };

  const stopLine = end
    ? readStopLine(end, hud.runtime?.sourceKind ?? null)
    : '';

  return (
    <Section
      title="Read what the camera sees"
      description="Point the phone at the sign and press. The sentence is read out, and you can fix a word before you say it back."
    >
      {!camera && (
        <div className="stack">
          <Note tone="warn">
            {readStopLine('no-camera', hud.runtime?.sourceKind ?? null)}
          </Note>
          <Link
            href="/setup"
            className="text-meta underline"
          >
            Open Setup and choose a camera
          </Link>
        </div>
      )}
      {camera && (
        <>
          <button
            type="button"
            className="min-h-[5rem] w-full text-lead font-strong"
            disabled={wait !== null}
            onClick={begin}
          >
            {wait !== null ? 'Reading the sign…' : 'Read this'}
          </button>

          {wait !== null && (
            <p
              className="m-0 mt-2 text-meta text-muted"
              role="status"
            >
              Reading. A sign takes about {Math.round(READ_WAIT_MS / 1000)}{' '}
              seconds.
            </p>
          )}
          {wait === null && stopLine && <Note tone="warn">{stopLine}</Note>}

          {wait === null && text.trim() && (
            <div className="stack mt-4 gap-3 border-t border-line pt-4">
              <label
                htmlFor="translate-read"
                className="stack gap-2"
              >
                <span className="text-micro font-semibold">
                  What it read — fix a word if you need to
                </span>
                <textarea
                  id="translate-read"
                  rows={3}
                  className="w-full"
                  value={text}
                  onChange={(event) => {
                    setHeld(true);
                    setText(event.currentTarget.value);
                  }}
                />
              </label>
              <div className="inline-wrap gap-3">
                <button
                  type="button"
                  disabled={hud.mic.phase === 'sending' || !text.trim()}
                  onClick={() => void hud.mic.say(text)}
                >
                  Say it in the other language
                </button>
                <button
                  type="button"
                  onClick={begin}
                >
                  Read again
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/**
 * The pair, as a sentence rather than as controls. It belongs on this screen
 * because a page whose languages are wrong is useless, and it belongs on
 * `/talk` for changing.
 */
function ThePair({ talk }: { talk: TalkRuntimeDto }) {
  return (
    <Section
      title="Languages"
      description={`Your language is ${talk.my}. The other person's is ${talk.their}. ${
        talk.speakTheirs
          ? 'Their sentence is read out to you as well as shown.'
          : 'Their sentence is shown to you, not read out.'
      } A microphone reads the voice into words with ${talk.speechModel}, and ${
        talk.textModel
      } writes the answer.`}
      aside={
        <Link
          href="/talk"
          className="underline"
        >
          Change these
        </Link>
      }
    >
      <p className="m-0 text-meta text-muted">
        Two people, two languages: the page answers in the language that is not
        yours.{' '}
        <Link
          href="/models"
          className="underline"
        >
          Change the models
        </Link>
      </p>
    </Section>
  );
}
