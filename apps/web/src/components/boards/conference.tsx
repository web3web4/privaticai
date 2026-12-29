/**
 * `/conference` — one room, captioned into several languages at once.
 *
 * Two people use this page and they need different things from it. The presenter
 * declares what the room speaks, chooses which languages are on show, and decides
 * whether the sound of the room comes from this machine's microphone. A listener
 * opens the same address, picks one channel, and reads; optionally they hear it.
 * There is no pairing and no second address: every tab already receives every
 * caption, and a listener's choice of language is a property of their browser, so
 * it never leaves it (see `conference-settings.ts`).
 *
 * The captions a page holds are the last few sentences, not the transcript. A talk
 * lasts an hour and a machine that kept all of it in a tab would be doing the
 * record's job badly; the whole transcript is kept in the record file, and
 * `/api/captions` answers a page of it to anything that wants to read back.
 */
'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type {
  SessionChannel,
  SessionGap,
  VarietyId,
} from '@web3web4/privatic-core/types';
import { AppShell } from '../app-shell';
import {
  audioLabel,
  clockTime,
  gapReasonLabel,
  rowTextTag,
  segmentOutcomeLabel,
  spanLabel,
  stepTimeLabel,
  varietyDirections,
  varietyOf,
  type LanguageDirections,
} from '../labels';
import { channelKind, channelOptions, nameOf } from '../conference-channels';
import {
  buildCaptionLines,
  captionColumns,
  columnTiming,
  rowWaitQuiet,
  type CaptionRowData,
} from '../caption-lines';
import { PromptCard } from '../prompt-card';
import { StepTimes } from '../step-times';
import { Note, Pill, Section, Stat, Switch } from '../ui';
import { MAX_SESSION_CAPTIONS, useHud, type Hud } from '../use-hud';
import {
  DEFAULT_MIC_FILTERS,
  useRoomAudio,
  type MicFilters,
} from '../use-room-audio';
import {
  MAX_CONFERENCE_CHANNELS,
  type SessionRuntimeDto,
  type VarietyDto,
} from '../../shared/protocol';

export function ConferenceBoard() {
  const hud = useHud();
  const session = hud.runtime?.session;
  const varieties = hud.state?.varieties ?? [];
  const room = varieties.find((variety) => variety.id === session?.variety);
  // Only this page rewrites a dialect, so only here is that rule offered for
  // editing. Absent when the server cannot reach the speech model, which is the
  // only thing a rewrite runs on.
  const rewritePrompt = hud.runtime?.prompts.find(
    (prompt) => prompt.kind === 'rewrite',
  );
  const glossaryPrompt = hud.runtime?.prompts.find(
    (prompt) => prompt.kind === 'glossary',
  );

  // The room's sound for this session, if this tab is the one sending it. Reading
  // `session.running` rather than a local flag means a session stopped from the
  // other tab releases this microphone too.
  const capture = useRoomAudio({ running: session?.running ?? false });
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!session?.running && sending) {
      setSending(false);
      capture.stop();
    }
  }, [session?.running, sending, capture]);

  if (!session) {
    return (
      <AppShell hud={hud}>
        <Note tone="warn">
          The page has not heard from the server yet. Reload it.
        </Note>
      </AppShell>
    );
  }
  if (!session.allowed) {
    return (
      <AppShell hud={hud}>
        <Note tone="warn">
          Continuous translation is switched off on this machine, by the server.
          This page cannot turn it back on.
        </Note>
      </AppShell>
    );
  }

  return (
    <AppShell hud={hud}>
      <TheRoom
        hud={hud}
        session={session}
      />
      <PresentTheRoom
        hud={hud}
        session={session}
        room={room}
        varieties={varieties}
        capture={capture}
        sending={sending}
        setSending={setSending}
      />
      <FollowAChannel
        hud={hud}
        session={session}
        varieties={varieties}
      />
      {rewritePrompt && (
        <PromptCard
          hud={hud}
          prompt={rewritePrompt}
          description="What the model is told when the room speaks one variety of a language and the screen should show another — Egyptian Arabic heard, Standard Arabic shown. It runs on the words as they were heard, before any translation, so the row 'As the room said it' is what these rules produce."
          advice="Keep the instruction to keep a sentence that is already standard exactly as it is. The page drops an answer that adds to or answers the room's words, and an answer that is not written in the language named in the rules; both leave the sentence out of the captions rather than showing something invented."
        />
      )}
      {glossaryPrompt && (
        <PromptCard
          hud={hud}
          prompt={glossaryPrompt}
          description="Speakers' names, places and the words of the subject. The translator reads this list with every sentence, from the next sentence on."
          advice="Write one a line, with the translation where there is a settled one: 'white cane = Langstock = العصا البيضاء'. It guides the translation; the speech model does not read it."
        />
      )}
      <TheCaptions
        hud={hud}
        session={session}
        varieties={varieties}
      />
    </AppShell>
  );
}

/**
 * Whether the room is being read, and what has come of it.
 *
 * The counters are the honest answer to the question a person in the room asks
 * first: is it keeping up. A session that is losing segments says so here, and
 * the same number is what the holes in the caption list below are made of.
 */
function TheRoom({ hud, session }: { hud: Hud; session: SessionRuntimeDto }) {
  return (
    <Section
      title="The room"
      description="One microphone, several languages. Every tab that opens this page reads the same session."
      aside={
        <Pill tone={session.running ? 'ok' : 'idle'}>
          {session.running ? 'reading the room' : 'not running'}
        </Pill>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Stat
          label="Room speaks"
          value={session.variety}
        />
        <Stat
          label="Channels on show"
          value={
            session.channels.length > 0
              ? session.channels.map((channel) => channel.id).join(', ')
              : 'none'
          }
        />
        <Stat
          label="Parts of the room read"
          value={String(session.segments)}
        />
        <Stat
          label="Captions"
          value={String(session.captions)}
        />
        <Stat
          label="Refused, could not keep up"
          value={String(session.dropped)}
        />
        <Stat
          label="Sounds that were not sentences"
          value={String(session.noise)}
        />
      </div>
      {hud.lastSegment && (
        <Note>
          Last part of the room: {segmentOutcomeLabel(hud.lastSegment.outcome)}
          {hud.lastSegment.forced ? ', cut by the time limit' : ''} —{' '}
          {audioLabel(hud.lastSegment.durationMs)}, read in{' '}
          {spanLabel(hud.lastSegment.latencyMs)}.
        </Note>
      )}
      {session.running && session.keepAudio && (
        <Note tone="warn">
          The audio and the words of this room are being kept on this machine.
          Tell the people in it.
        </Note>
      )}
      {session.lastError && <Note tone="warn">{session.lastError}</Note>}
    </Section>
  );
}

/**
 * The presenter's setup: what the room speaks, which languages are on show, and
 * whether this machine's microphone is the room.
 *
 * The room's variety is locked while a session runs, and the reason is on the
 * page rather than in the code: captions written before such a change were
 * standardised from a different declaration than the ones after it, so the two
 * halves of one list would not mean the same thing.
 */
function PresentTheRoom({
  hud,
  session,
  room,
  varieties,
  capture,
  sending,
  setSending,
}: {
  hud: Hud;
  session: SessionRuntimeDto;
  room: VarietyDto | undefined;
  varieties: VarietyDto[];
  capture: ReturnType<typeof useRoomAudio>;
  sending: boolean;
  setSending: (on: boolean) => void;
}) {
  const options = useMemo(
    () => channelOptions(room, varieties),
    [room, varieties],
  );
  const [picked, setPicked] = useState<string[]>(() =>
    session.channels.map((channel) => channel.id),
  );
  const [roomPick, setRoomPick] = useState<VarietyId>(session.variety);
  const [filters, setFilters] = useState<MicFilters>(DEFAULT_MIC_FILTERS);

  // Follow the server whenever its answer changes, so a box this page ticked and
  // the server refused is unticked again rather than left showing a language that
  // nobody is captioning.
  // A stored channel this room cannot offer — a second row of the room's own
  // words, say — has no box here, so it is left out of the pick rather than
  // taking a place in the limit that nothing can free.
  const offerable = new Set(options.map((option) => option.id));
  const serverKey = session.channels
    .filter((channel) => offerable.has(channel.id))
    .map((channel) => channel.id)
    .sort()
    .join(',');
  useEffect(() => {
    setPicked(serverKey === '' ? [] : serverKey.split(','));
  }, [serverKey]);

  // Every variety can be the room, dialects included: choosing one is what turns
  // the rewrite on. Only the caption channels are derived from its standard form.
  const roomOptions = varieties;
  const available = options.filter(
    (option) =>
      picked.includes(option.id) || picked.length < MAX_CONFERENCE_CHANNELS,
  );
  const full = picked.length >= MAX_CONFERENCE_CHANNELS;

  const toggle = (id: string, on: boolean) => {
    const next = on
      ? [...new Set([...picked, id])]
      : picked.filter((channel) => channel !== id);
    setPicked(next);
    // While the room is being read, a language is added or dropped from the next
    // sentence on; the presenter should not have to stop the talk to add a listener.
    if (session.running && next.length > 0) hud.setSessionChannels(next);
  };

  const start = () => {
    if (picked.length === 0) return;
    hud.startSession(roomPick, picked);
    // The permission prompt belongs to this press, exactly as it does for Talk: a
    // person who has just asked for a session should not have to find a second
    // button, and a browser that refuses is answered below, not with silence.
    if (capture.canCapture) {
      setSending(true);
      capture.start(filters);
    }
  };

  const stop = () => {
    hud.stopSession();
    setSending(false);
    capture.stop();
  };

  return (
    <Section
      title="Run it"
      description="Say what the room speaks and choose what the people in it can read. Starting also sends this machine's microphone."
    >
      <div className="stack gap-4">
        <div className="stack gap-2">
          <label
            htmlFor="room-variety"
            className="text-micro font-semibold"
          >
            The room speaks
          </label>
          <select
            id="room-variety"
            name="room-variety"
            value={session.running ? session.variety : roomPick}
            disabled={session.running}
            onChange={(event) => {
              const next = varieties.find(
                (variety) => variety.id === event.currentTarget.value,
              );
              if (next) setRoomPick(next.id);
            }}
          >
            {roomOptions.map((variety) => (
              <option
                key={variety.id}
                value={variety.id}
              >
                {variety.name} — {variety.nativeName}
                {variety.standard === variety.id
                  ? ''
                  : ` · rewritten into ${nameOf(varieties, variety.standard)}`}
              </option>
            ))}
          </select>
          <Note>
            A dialect is chosen here too, and it is what the transcription is
            asked for: the room's column keeps the dialect, and its standard
            variety is a channel you can open. A standard variety is rewritten
            into nothing. It cannot be changed while a session runs: the
            captions before such a change and the ones after it would not have
            been made the same way.
          </Note>
        </div>

        <fieldset
          className="m-0 min-w-0 border-0 p-0"
          disabled={false}
        >
          <legend className="text-micro font-semibold">
            Languages on show
          </legend>
          <div className="stack gap-1">
            {available.map((option) => (
              <label
                key={option.id}
                className="flex min-h-control cursor-pointer items-start gap-2"
              >
                <input
                  type="checkbox"
                  checked={picked.includes(option.id)}
                  onChange={(event) => toggle(option.id, event.target.checked)}
                />
                <span className="min-w-0">
                  <span className="block text-meta font-semibold">
                    {option.label}
                    {option.native && option.native !== option.label
                      ? ` — ${option.native}`
                      : ''}
                  </span>
                  <span className="block text-micro text-muted">
                    {option.hint}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {full && (
            <Note>
              This server shows at most {MAX_CONFERENCE_CHANNELS} languages at
              once.
            </Note>
          )}
        </fieldset>

        <div className="stack gap-2">
          <Switch
            checked={session.keepAudio}
            onChange={hud.setSessionKeepAudio}
            label="Keep the audio of this room"
          />
          <Note>
            Each part of the room is saved as audio, with the words heard and
            every caption, in a new folder per session under {session.audioDir}.
            Use it to check the captions and to compare models. It holds voices:
            tell the people in the room, and delete what you do not need.
          </Note>
        </div>

        <details>
          <summary className="cursor-pointer text-micro font-semibold">
            Microphone filters
          </summary>
          <div className="stack mt-2 gap-1">
            {MIC_FILTER_LABELS.map(([key, label]) => (
              <label
                key={key}
                className="flex min-h-control cursor-pointer items-center gap-2 text-meta"
              >
                <input
                  type="checkbox"
                  checked={filters[key]}
                  disabled={sending}
                  onChange={(event) =>
                    setFilters({ ...filters, [key]: event.target.checked })
                  }
                />
                {label}
              </label>
            ))}
            <Note>
              The browser makes these for calls. If a speaker far from this
              device is missed, try with them off. They apply the next time the
              microphone opens.
            </Note>
          </div>
        </details>

        <div className="inline-wrap items-center gap-3 border-t border-line pt-4">
          {session.running ? (
            <button
              type="button"
              onClick={stop}
            >
              Stop the session
            </button>
          ) : (
            <button
              type="button"
              onClick={start}
              disabled={
                session.refusal !== null || picked.length === 0 || !roomPick
              }
            >
              Start the session
            </button>
          )}
          {session.running ? (
            <Switch
              checked={sending}
              onChange={(on) => {
                setSending(on);
                if (on) capture.start(filters);
                else capture.stop();
              }}
              label="This tab sends the room"
            />
          ) : null}
        </div>

        {session.refusal && !session.running && (
          <Note tone="warn">{session.refusal}</Note>
        )}
        <Note>
          {session.speechModel} hears the room and {session.textModel} answers
          each language.{' '}
          <Link
            href="/models"
            className="underline"
          >
            Change models
          </Link>
        </Note>
        {sending && (
          <div className="inline-wrap items-center gap-3">
            <span
              aria-hidden="true"
              className="h-3 w-[7rem] overflow-hidden rounded-full border border-line bg-bg"
            >
              <span
                className="block h-full rounded-full bg-ok"
                style={{ width: `${Math.round(capture.level * 100)}%` }}
              />
            </span>
            <span className="text-micro text-muted">
              {Math.round(capture.samples / 1600) / 10}s of the room sent
            </span>
          </div>
        )}
        {capture.error && <Note tone="warn">{capture.error}</Note>}
        {sending && capture.stalled && !capture.error && (
          <Note tone="warn">
            The browser has stopped handing this page its microphone, so the
            room is not being sent at the moment. The page keeps asking for it
            back; bringing this tab to the front usually returns it at once.
          </Note>
        )}
        {!capture.canCapture && (
          <Note tone="warn">
            This browser cannot hand a microphone to the page, so it cannot be
            the room. Another tab or the terminal can still send it; this tab
            reads the captions like anyone else.
          </Note>
        )}
      </div>
    </Section>
  );
}

/**
 * What this browser reads and whether it says it out loud.
 *
 * Nothing here is sent anywhere: every tab already receives every caption, and a
 * row in the server's settings would let one listener change the language every
 * other listener is reading.
 */
function FollowAChannel({
  hud,
  session,
  varieties,
}: {
  hud: Hud;
  session: SessionRuntimeDto;
  varieties: VarietyDto[];
}) {
  const followed = hud.conference.channel;
  const known =
    followed === '' ||
    session.channels.some((channel) => channel.id === followed);
  const room = varieties.find((variety) => variety.id === session.variety);
  return (
    <Section
      title="Read it here"
      description="One listener's own view. It changes only this browser and survives a reload."
    >
      <div className="stack gap-4">
        <div className="stack gap-2">
          <label
            htmlFor="follow"
            className="text-micro font-semibold"
          >
            Follow one language
          </label>
          <select
            id="follow"
            name="follow"
            value={followed}
            onChange={(event) =>
              hud.setConferenceChannel(event.currentTarget.value)
            }
          >
            <option value="">Every language on show</option>
            {session.channels.map((channel) => (
              <option
                key={channel.id}
                value={channel.id}
              >
                {nameOf(varieties, varietyOf(channel.id))}
                {` — ${channelKind(channel, room)}`}
              </option>
            ))}
          </select>
          {followed !== '' && !known && (
            <Note>
              This session does not offer “{followed}”. Choose another language,
              or ask the person running it to add it.
            </Note>
          )}
        </div>
        <Switch
          checked={hud.conference.speak}
          onChange={hud.setConferenceSpeak}
          label="Say each sentence out loud"
        />
        {!hud.speechSupported && (
          <Note tone="warn">
            This browser has no speech to offer, so nothing here can be read
            out.
          </Note>
        )}
        {hud.conference.speak && followed === '' && (
          <Note tone="warn">
            Speech needs one language. Choose one above — several languages read
            out of one speaker are noise, not translation.
          </Note>
        )}
      </div>
    </Section>
  );
}

/**
 * The captions as a table: a row per part of the room, a column per language.
 *
 * Reading a talk in two languages means comparing them, and a list that
 * interleaves them makes the reader hold one sentence in memory while hunting
 * for its twin. Side by side, the comparison is one glance, and the room's own
 * words lead the row so a listener can see what a translation was made from.
 *
 * A gap is a row that spans every column, in position. A silent stretch of
 * transcript reads as a sentence nobody said, which is exactly the failure this
 * project will not have; the row says how much is missing and why.
 */
function TheCaptions({
  hud,
  session,
  varieties,
}: {
  hud: Hud;
  session: SessionRuntimeDto;
  varieties: VarietyDto[];
}) {
  const followed = hud.conference.channel;
  const directions = varietyDirections(varieties, hud.languageChoices);
  const room = varieties.find((variety) => variety.id === session.variety);
  const channels =
    followed === ''
      ? session.channels
      : session.channels.filter((channel) => channel.id === followed);
  const captions =
    followed === ''
      ? hud.sessionCaptions
      : hud.sessionCaptions.filter((caption) => caption.channel === followed);
  const gaps =
    followed === ''
      ? hud.sessionGaps
      : hud.sessionGaps.filter((gap) => gap.channels.includes(followed));

  const columns = captionColumns(channels);
  const lines = buildCaptionLines(captions, gaps, MAX_SESSION_CAPTIONS);

  return (
    <Section
      title="The room, in words"
      description={
        followed === ''
          ? 'Each sentence of the room is one row: when it was said, the room’s own words, then a column for each language on show. An empty cell is a language still working on that sentence. The whole record is on the Record page.'
          : 'The last few sentences of this session in the language you follow. The whole record is on the Record page.'
      }
      aside={
        <span className="text-micro text-muted">
          {captions.length} shown
          {session.storedCaptions === null
            ? ''
            : ` · ${session.storedCaptions} kept`}
        </span>
      }
    >
      {lines.length === 0 && (
        <Note>
          {session.running
            ? 'Nothing has been heard yet. It takes a sentence and a short silence before the first caption.'
            : 'No session has run since this server started.'}
        </Note>
      )}

      {columns.length > 0 && lines.length > 0 && (
        // The table keeps its columns and scrolls sideways inside the section,
        // so four languages stay readable on a phone instead of pushing the
        // whole page out of the window.
        <div className="overflow-x-auto">
          <table
            className="w-full table-fixed border-collapse text-left"
            style={{ minWidth: `${(columns.length + 1) * 14}rem` }}
          >
            <caption className="sr-only">
              One row per sentence of the room. The first column is the time it
              was said, then one column for each language.
            </caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  className={HEAD_CELL}
                >
                  Time
                </th>
                {columns.map((channel) => (
                  <th
                    key={channel.id}
                    scope="col"
                    className={HEAD_CELL}
                  >
                    <span
                      {...rowTextTag(channel.variety, directions)}
                      className="block truncate"
                    >
                      {nameOf(varieties, varietyOf(channel.id))}
                    </span>
                    <span className="block font-normal text-micro">
                      {channelKind(channel, room)}
                    </span>
                    {/* A second screen is opened beside this one, not instead of
                        it: the person running the room keeps the table. */}
                    <Link
                      href={`/conference/${encodeURIComponent(channel.id)}`}
                      target="_blank"
                      rel="noopener"
                      className="block font-normal text-micro underline"
                    >
                      Full screen
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((line) =>
                line.kind === 'row' ? (
                  <CaptionRowView
                    key={line.row.segment}
                    row={line.row}
                    columns={columns}
                    directions={directions}
                  />
                ) : (
                  <GapRow
                    key={`gap-${line.gap.firstSegment}-${line.gap.reason}`}
                    gap={line.gap}
                    columns={columns.length + 1}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      <StoredCaptions
        hud={hud}
        session={session}
      />
    </Section>
  );
}

const HEAD_CELL =
  'border-b border-line px-2 py-2 align-bottom text-micro font-semibold text-muted';

const MIC_FILTER_LABELS = [
  ['echoCancellation', 'Echo cancellation'],
  ['noiseSuppression', 'Noise suppression'],
  ['autoGainControl', 'Automatic volume'],
] as const satisfies readonly (readonly [keyof MicFilters, string])[];

function CaptionRowView({
  row,
  columns,
  directions,
}: {
  row: CaptionRowData;
  columns: readonly SessionChannel[];
  directions: LanguageDirections;
}) {
  const wait = rowWaitQuiet(row.cells.values());
  return (
    <tr className="align-top">
      <th
        scope="row"
        className="border-b border-line/60 px-2 py-2 text-left font-mono text-micro font-normal tabular-nums text-muted"
      >
        {clockTime(row.saidAt)}
        {row.audioMs !== undefined && (
          <span className="block">{audioLabel(row.audioMs)}</span>
        )}
        {/* The wait for quiet ends the sentence before any language has started
            work on it, so it is the row's, not each column's. */}
        {wait !== undefined && (
          <span className="block">{stepTimeLabel(wait)}</span>
        )}
      </th>
      {columns.map((channel) => {
        const caption = row.cells.get(channel.id);
        if (!caption) {
          return (
            <td
              key={channel.id}
              className="border-b border-line/60 px-2 py-2"
            >
              <span className="sr-only">Not ready yet</span>
            </td>
          );
        }
        const timing = columnTiming(caption, channel);
        return (
          <td
            key={channel.id}
            {...rowTextTag(caption.variety, directions)}
            className="border-b border-line/60 px-2 py-2"
          >
            <p className="m-0 text-body">{caption.text}</p>
            <div
              className="mt-1 text-micro text-muted"
              lang="en"
              dir="ltr"
            >
              <StepTimes
                latencyMs={timing.totalMs}
                steps={timing.steps}
                readyAt={caption.readyAt}
                last={timing.last}
                sinceStartMs={timing.sinceStartMs}
              />
            </div>
            {caption.outcome === 'source-only' && (
              <p className="mt-2 mb-0 text-micro text-warn">
                Not a translation — the answer was refused
                {caption.rule ? `: ${caption.rule}` : ''}. These are the room’s
                own words.
              </p>
            )}
            {caption.outcome === 'partial' && (
              <p className="mt-2 mb-0 text-micro text-warn">
                Not translated{caption.rule ? ` (${caption.rule})` : ''}:{' '}
                <bdi>{caption.untranslated}</bdi>
              </p>
            )}
            {caption.warning && (
              <p className="mt-2 mb-0 text-micro text-warn">
                {caption.warning}
              </p>
            )}
          </td>
        );
      })}
    </tr>
  );
}

function GapRow({ gap, columns }: { gap: SessionGap; columns: number }) {
  return (
    <tr>
      {/* The whole sentence of the room is gone, so every language of that row
          is gone with it: the row spans the table rather than lying about one
          column. */}
      <td
        colSpan={columns}
        className="border-b border-dashed border-warn/60 px-2 py-2 text-micro text-warn"
      >
        {gap.segments === 1
          ? 'One part of the room'
          : `${gap.segments} parts of the room`}{' '}
        was never captioned — {gapReasonLabel(gap.reason)}.
      </td>
    </tr>
  );
}

/**
 * The stored captions, and the one press that forgets them.
 *
 * The count appears only while a record is being written, which is the same rule
 * the record of pictures follows: a number that is always zero because nothing is
 * being kept is worse than no number.
 */
function StoredCaptions({
  hud,
  session,
}: {
  hud: Hud;
  session: SessionRuntimeDto;
}) {
  const [confirming, setConfirming] = useState(false);
  if (session.storedCaptions === null) return null;
  return (
    <div className="mt-4 inline-wrap items-center gap-3 border-t border-line pt-4">
      {confirming ? (
        <>
          <button
            type="button"
            onClick={() => {
              setConfirming(false);
              hud.clearSessionCaptions();
            }}
          >
            Yes, erase every caption
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
          >
            Keep them
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={session.storedCaptions === 0}
        >
          Erase stored captions
        </button>
      )}
      <span className="text-micro text-muted">
        Captions are kept while the record is on, in the same file as the
        pictures. Erasing them leaves the pictures alone.
      </span>
    </div>
  );
}
