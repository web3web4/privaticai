/**
 * `/talk` — two people, two languages, one exchange at a time.
 *
 * This page holds the whole conversation; Live holds only the last exchange,
 * because a person who pressed a button needs to know it worked, and nobody needs
 * a transcript in the corner of a camera view.
 *
 * The pair of languages, the models and whether the other person's sentence is
 * spoken live on the server rather than in this page: a second tab showing the
 * same conversation must not offer a different pair, and a turn has to be answered
 * in the pair the server used, not the one a tab happens to be displaying.
 */
'use client';

import { useState } from 'react';
import type { SpokenLanguage } from '@web3web4/privatic-core/types';
import { AppShell } from '../app-shell';
import { ExchangeCard } from '../exchange-card';
import { useTranscript } from '../use-transcript';
import { useSources } from '../use-sources';
import { Note, Pill, Section, Switch, field } from '../ui';
import { useHud } from '../use-hud';
import { languageDirections, type LanguageDirections } from '../labels';

export function TalkBoard() {
  const hud = useHud();
  const directions = languageDirections(hud.languageChoices);
  const sources = useSources();
  const talk = hud.runtime?.talk;
  const mic = hud.mic;
  const transcript = useTranscript(hud.lastTurn);

  if (!talk) {
    return (
      <AppShell hud={hud}>
        <Section
          title="Two languages"
          description="Waiting for the server to say what it offers."
        >
          <Note>Loading the conversation settings.</Note>
        </Section>
      </AppShell>
    );
  }

  if (!talk.allowed) {
    return (
      <AppShell hud={hud}>
        <Section
          title="Two languages"
          description="This server was started without a conversation, so nothing here listens."
        >
          <Note>
            It is closed with <code>PRIVATIC_TALK=0</code> where the server is
            started. Every other page works as it always does.
          </Note>
        </Section>
      </AppShell>
    );
  }

  const samePair = talk.my === talk.their;

  return (
    <AppShell hud={hud}>
      <Section
        title="Two languages"
        description="Say one sentence. It comes back as itself, written and spoken in the other language, about a second later."
        aside={
          <Pill
            tone={talk.on ? (mic.phase === 'listening' ? 'ok' : 'idle') : 'off'}
          >
            {talk.on ? mic.phase : 'off'}
          </Pill>
        }
      >
        <Switch
          checked={talk.on}
          onChange={(on) => void hud.setTalk(on)}
          label="Have a conversation"
        />
        <Note>
          Nothing is listened to until this is on, and nothing leaves this
          machine: a recording goes to the model on this computer and is then
          thrown away.
        </Note>
      </Section>

      {talk.on && (
        <>
          <Section
            title="The two languages"
            description="Yours and theirs. A sentence is answered in whichever of the two it is not already in, so either person can speak first."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <LanguageSelect
                id="talk-my"
                label="I speak"
                value={talk.my}
                choices={hud.languageChoices}
                onChange={(my) => void hud.setTalkPair(my, talk.their)}
              />
              <LanguageSelect
                id="talk-their"
                label="They speak"
                value={talk.their}
                choices={hud.languageChoices}
                onChange={(their) => void hud.setTalkPair(talk.my, their)}
              />
            </div>
            {samePair && (
              <Note tone="warn">
                Both are the same language, so a sentence has nowhere to be
                answered into. Choose two different ones.
              </Note>
            )}
            <Switch
              checked={talk.speakTheirs}
              onChange={(on) => void hud.setTalkSpeakTheirs(on)}
              label="Speak their sentence too"
            />
            <Note>
              On, both sentences are read aloud — yours in your voice, theirs in
              theirs. Off, only yours is, and theirs stays on the screen.
            </Note>
          </Section>

          <Section
            title="Models"
            description="One to hear the sentence, one to write it in the other language. Neither is the model that looks at the camera."
          >
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                const speechModel = field(event, 'speech-model');
                const textModel = field(event, 'text-model');
                if (speechModel && textModel)
                  void hud.setTalkModels(speechModel, textModel);
                // Empty is a choice, not a skipped field: it hands the naming
                // back to the model that answers.
                void hud.setTalkLanguageModel(field(event, 'language-model'));
              }}
              key={`${talk.speechModel}|${talk.textModel}|${talk.languageModel}`}
            >
              <div className="stack gap-2">
                <label
                  htmlFor="speech-model"
                  className="text-micro font-semibold"
                >
                  Model that hears
                </label>
                <input
                  type="text"
                  id="speech-model"
                  name="speech-model"
                  list="model-names"
                  defaultValue={talk.speechModel}
                />
              </div>
              <div className="stack gap-2">
                <label
                  htmlFor="text-model"
                  className="text-micro font-semibold"
                >
                  Model that answers
                </label>
                <input
                  type="text"
                  id="text-model"
                  name="text-model"
                  list="model-names"
                  defaultValue={talk.textModel}
                />
              </div>
              <div className="stack gap-2">
                <label
                  htmlFor="language-model"
                  className="text-micro font-semibold"
                >
                  Model that names the language (optional)
                </label>
                <input
                  type="text"
                  id="language-model"
                  name="language-model"
                  list="model-names"
                  placeholder={talk.textModel}
                  defaultValue={talk.languageModel}
                />
              </div>
              <datalist id="model-names">
                {sources.models.map((model) => (
                  <option
                    key={model.name}
                    value={model.name}
                  />
                ))}
              </datalist>
              <div>
                <button type="submit">Use models</button>
              </div>
            </form>
            <Note>
              The model that hears has to accept audio. **/diagnostics** checks
              the pair before you press anything, and names the models on this
              server that can listen; a press on one that cannot answers with
              the reason instead of a sentence.
            </Note>
            <Note>
              {`A sentence has to be recognised as one language before it can be
              answered, and by default the model that answers does that itself —
              leave the last field empty unless one model is not naming the
              languages correctly. One conversation can use ${talk.modelCap}
              models at most. Every extra model is one more that Ollama may have
              to load before you hear the first word, and a press that waits
              that long is a press that failed, so a name past the limit is
              refused rather than tried.`}
            </Note>
          </Section>

          <Section
            title="Say something"
            description="Press Talk, say one sentence, press again — or stop talking and it ends by itself."
          >
            {samePair ? (
              // A sentence has nowhere to be answered into, so the page does not offer a
              // button whose only answer would be a refusal. The reason is written above,
              // beside the two selects that fix it.
              <Note>
                Choose two different languages above, then say something here.
              </Note>
            ) : (
              <>
                <div className="inline-wrap gap-3">
                  <button
                    type="button"
                    data-talk
                    disabled={mic.phase === 'sending'}
                    onClick={() =>
                      mic.phase === 'listening' ? mic.stop() : mic.start()
                    }
                  >
                    {mic.phase === 'listening'
                      ? 'Stop'
                      : mic.phase === 'sending'
                        ? 'Answering…'
                        : 'Talk'}
                  </button>
                  {mic.phase === 'listening' && (
                    <>
                      <span
                        aria-hidden="true"
                        className="h-3 w-[7rem] overflow-hidden rounded-full border border-line bg-bg"
                      >
                        <span
                          className="block h-full rounded-full bg-ok"
                          style={{ width: `${Math.round(mic.level * 100)}%` }}
                        />
                      </span>
                      <button
                        type="button"
                        onClick={mic.cancel}
                      >
                        Throw away
                      </button>
                    </>
                  )}
                </div>
                {mic.error && <Note tone="warn">{mic.error}</Note>}
                {!mic.canRecord && (
                  <Note tone="warn">
                    This browser cannot record a microphone. Write the sentence
                    below instead — the conversation works the same either way.
                  </Note>
                )}

                <form
                  className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void mic.say(field(event, 'said'));
                  }}
                >
                  <div className="stack min-w-0 grow gap-2">
                    <label
                      htmlFor="said"
                      className="text-micro font-semibold"
                    >
                      Or write it
                    </label>
                    <input
                      type="text"
                      id="said"
                      name="said"
                      autoComplete="off"
                      placeholder="One sentence, in either language"
                    />
                  </div>
                  <button type="submit">Send</button>
                </form>
              </>
            )}
          </Section>

          <Transcript
            transcript={transcript}
            directions={directions}
            myLanguage={talk.my}
            onClear={() => void hud.clearTurns()}
          />
        </>
      )}
    </AppShell>
  );
}

/** One language of the pair. The list is the server's, so a tab cannot offer more. */
function LanguageSelect({
  id,
  label,
  value,
  choices,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  choices: { code: string; name: string; nativeName: string }[];
  onChange: (code: SpokenLanguage) => void;
}) {
  return (
    <div className="stack gap-2">
      <label
        htmlFor={id}
        className="text-micro font-semibold"
      >
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as SpokenLanguage)}
      >
        {choices.map((option) => (
          <option
            key={option.code}
            value={option.code}
          >
            {option.nativeName} ({option.name})
          </option>
        ))}
      </select>
    </div>
  );
}

/** Everything said, newest first, with the line that says why it may be empty. */
function Transcript({
  transcript,
  directions,
  myLanguage,
  onClear,
}: {
  transcript: ReturnType<typeof useTranscript>;
  directions: LanguageDirections;
  myLanguage: string;
  onClear: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (transcript.error) {
    return (
      <Section
        title="The conversation"
        description="Everything said since it was last cleared, newest first."
      >
        <Note tone="warn">{transcript.error}</Note>
      </Section>
    );
  }
  return (
    <Section
      title="The conversation"
      description="Everything said since it was last cleared, newest first."
      aside={
        <span className="text-micro text-muted">{transcript.total} kept</span>
      }
    >
      <div className="stack gap-2">
        {transcript.turns.length === 0 && (
          <Note>Nothing has been said yet.</Note>
        )}
        {transcript.turns.map((turn) => (
          <ExchangeCard
            key={turn.seq}
            turn={turn}
            directions={directions}
            myLanguage={myLanguage}
          />
        ))}
      </div>
      <div className="mt-4 inline-wrap gap-3 border-t border-line pt-4">
        {confirming ? (
          <>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                onClear();
              }}
            >
              Yes, erase every exchange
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
            disabled={transcript.total === 0}
          >
            Erase the conversation
          </button>
        )}
        <span className="text-micro text-muted">
          Exchanges are kept while the record of pictures is on, in the same
          file. Erasing them leaves the record of pictures alone.
        </span>
      </div>
    </Section>
  );
}
