/**
 * `/voice` — how the sentence reaches the ear.
 *
 * Speech is a browser thing, not a server thing: the operating-system voice that
 * answers is the one in this tab, and the browser only speaks after a gesture. So
 * this page reports what *this* browser can do — which languages it has a voice
 * for, which ones the model can answer in — rather than what some machine elsewhere
 * could do.
 */
'use client';

import { AppShell } from '../app-shell';
import { LanguagePicker, VoiceSliders } from '../controls';
import { TashkeelCard } from '../settings-cards';
import { Note, Section, Switch } from '../ui';
import { useSources } from '../use-sources';
import { useHud } from '../use-hud';

export function VoiceBoard() {
  const hud = useHud();
  const sources = useSources();

  return (
    <AppShell hud={hud}>
      <Section
        title="Speak in this browser"
        description="The voice is the operating system's, chosen per browser. Nothing here changes the terminal or any other tab."
        aside={
          <span className="text-[0.8rem] text-muted">
            {hud.speechSupported
              ? `${hud.voices.length} installed voices`
              : 'no speech engine'}
          </span>
        }
      >
        <Switch
          checked={hud.speech.speak}
          onChange={hud.toggleMute}
          label="Read each new sentence out loud"
        />
        <Note>
          A browser stays silent until you have pressed something on the page,
          so the first sentence after opening it may appear as a caption only.
        </Note>
        <div className="mt-4 border-t border-line pt-4">
          <VoiceSliders hud={hud} />
        </div>
        <div className="mt-4 border-t border-line pt-4">
          <LanguagePicker hud={hud} />
        </div>
      </Section>

      <Section
        title="What can be spoken here"
        description="One row per language the server offers. The model decides whether it can answer in a language; this browser decides whether it has a voice for it."
      >
        <LanguageTable
          rows={hud.languageChoices.map((option) => ({
            code: option.code,
            name: `${option.nativeName} (${option.name})`,
            answers: option.supports
              ? option.known
                ? 'yes'
                : 'untested'
              : 'no',
            speaks: hud.speakable.has(option.code) ? 'yes' : 'captions only',
            chosen: option.code === hud.language,
          }))}
        />
      </Section>

      <Section
        title="A browser that has never been here"
        description="What a new browser does with its first sentence. A browser whose own switch you have used keeps its own choice."
      >
        <Switch
          checked={hud.runtime?.speak ?? false}
          onChange={(on) => hud.setSpeakDefault(on)}
          label="Read sentences by default"
        />
        <Note>
          Stored on the machine that runs the server, so it is the same for the
          command line and for every browser that connects to it.
        </Note>
      </Section>

      <TashkeelCard
        hud={hud}
        sources={sources}
      />
    </AppShell>
  );
}

/**
 * The two independent gates, side by side, so a language that shows captions
 * instead of speech is explained by the table rather than by a guess.
 */
function LanguageTable({
  rows,
}: {
  rows: {
    code: string;
    name: string;
    answers: string;
    speaks: string;
    chosen: boolean;
  }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-[0.85rem]">
        <caption className="sr-only">
          Each offered language, whether the model answers in it, and whether
          this browser has a voice for it
        </caption>
        <thead>
          <tr className="border-b border-line text-[0.78rem] text-muted uppercase">
            <th
              scope="col"
              className="py-2 pr-3 font-semibold"
            >
              Language
            </th>
            <th
              scope="col"
              className="py-2 pr-3 font-semibold"
            >
              Model answers
            </th>
            <th
              scope="col"
              className="py-2 font-semibold"
            >
              Voice here
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.code}
              className={`border-b border-line last:border-b-0 ${row.chosen ? 'text-accent' : ''}`}
            >
              <th
                scope="row"
                className="py-2 pr-3 text-left font-[600]"
              >
                {row.name}
                {row.chosen && (
                  <span className="ml-2 text-[0.78rem] uppercase">now</span>
                )}
              </th>
              <td className="py-2 pr-3">{row.answers}</td>
              <td className="py-2">{row.speaks}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
