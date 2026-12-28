/**
 * The one card shape every editable rule uses, so the Setup page's translation
 * rules and the conference page's rewrite rules behave identically: the box is
 * seeded with what is in force, saving sends the text, and empty text hands the
 * rule back to the one this build ships with.
 *
 * The text is the server's, never a copy kept here: `stats.runtime.prompts` is
 * re-sent after every accepted change, so a rule the server refuses leaves the
 * old text on screen and appears as a notice. The `key` on the form is what
 * re-seeds the box when new text arrives.
 */
'use client';

import { useState, type FormEvent } from 'react';
import { MAX_PROMPT } from '@web3web4/privatic-settings/limits';
import type { PromptDto } from '../shared/protocol';
import { field, Note, Section } from './ui';
import type { Hud } from './use-hud';

/** The two names the code puts back before the model ever sees the text. */
const FROM_PLACEHOLDER = '{{from}}';
const TO_PLACEHOLDER = '{{to}}';

export function PromptCard({
  hud,
  prompt,
  description,
  advice,
}: {
  hud: Hud;
  prompt: PromptDto;
  description: string;
  /** What this build does with the answer, in the words that belong to the page. */
  advice: string;
}) {
  const [draft, setDraft] = useState(prompt.value);
  const trimmed = draft.trim();
  // A card with no built-in holds a list the presenter writes, not rules.
  const list = prompt.builtIn === '';
  // Blank is treated as an accident, not as a request: going back to the
  // built-in rules is the button beside this one, so nobody loses a paragraph
  // by pressing enter with an empty box.
  const unchanged = trimmed === prompt.value.trim();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmed || unchanged) return;
    hud.setPrompt(prompt.kind, field(event, 'rules'));
  }

  return (
    <Section
      title={prompt.label}
      description={description}
      aside={
        <span className="text-micro text-muted">
          Applies to: {prompt.pages.join(', ')}
        </span>
      }
    >
      <form
        // The server's text re-seeds the box after a change it accepted, so an
        // edit that was refused never stays on screen as though it had worked.
        key={`${prompt.kind}:${prompt.edited}:${prompt.value}`}
        onSubmit={submit}
        className="stack gap-2"
      >
        <label
          htmlFor={`rules-${prompt.kind}`}
          className="text-micro font-semibold"
        >
          {list ? 'One name or term on a line' : 'The rules the model is given'}
        </label>
        <textarea
          id={`rules-${prompt.kind}`}
          name="rules"
          rows={list ? 6 : 10}
          maxLength={MAX_PROMPT}
          spellCheck={false}
          className="w-full font-mono text-micro"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="inline-wrap gap-3">
          <button
            type="submit"
            disabled={!trimmed || unchanged}
          >
            Save {list ? 'the list' : 'rules'}
          </button>
          {prompt.edited && (
            <button
              type="button"
              onClick={() => {
                setDraft(prompt.builtIn);
                hud.setPrompt(prompt.kind, '');
              }}
            >
              {list ? 'Clear the list' : 'Use the built-in rules'}
            </button>
          )}
        </div>
      </form>

      {!list && (
        <Note>
          <code>{FROM_PLACEHOLDER}</code> and <code>{TO_PLACEHOLDER}</code> are
          filled in with the two languages or varieties of the moment. Leave
          both out and the sentence naming them is added back for you — a rule
          that never names the language the answer must be written in cannot be
          checked, and an answer in the wrong language is never shown or spoken.
        </Note>
      )}
      <Note>{advice}</Note>
      {prompt.edited && !list && (
        <details className="mt-2">
          <summary className="cursor-pointer text-micro font-semibold text-muted">
            Show the built-in rules
          </summary>
          <pre className="mt-2 mb-0 overflow-x-auto whitespace-pre-wrap rounded-card border border-line px-3 py-2 font-mono text-micro text-muted">
            {prompt.builtIn}
          </pre>
        </details>
      )}
    </Section>
  );
}
