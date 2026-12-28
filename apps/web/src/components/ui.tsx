/**
 * The pieces every page is built from.
 *
 * A page composes these instead of styling a control again: the box, the label,
 * the pending line, the note under a field and the small status word all appear
 * on several pages, and a demo is only convincing when they look the same in
 * each of them.
 *
 * A type kept out of the DOM: the controls are plain elements, so the same
 * markup works on the page and in a test of the derivations above it.
 */
import type { FormEvent, ReactNode } from 'react';

/** Text of the first non-empty field in a submitted form. */
export function field(form: FormEvent<HTMLFormElement>, name: string): string {
  const value = new FormData(form.currentTarget).get(name);
  return typeof value === 'string' ? value.trim() : '';
}

/** One panel of the page: a title, why it exists, then its controls. */
export function Section({
  id,
  title,
  description,
  aside,
  children,
}: {
  /** An anchor, so a page can link to one of its own panels. */
  id?: string;
  title: string;
  description: string;
  /** What the section does right now — a count, a state — shown by the title. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="panel m-0 scroll-mt-4 p-4 sm:p-5"
    >
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="mt-0 mb-0 text-body font-bold">{title}</h2>
        {aside}
      </div>
      <p className="mt-0 mb-4 text-micro text-muted">{description}</p>
      {children}
    </section>
  );
}

/** A switch that writes its value away as soon as it is moved. */
export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex min-h-control cursor-pointer items-center gap-2 text-meta">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span className="font-semibold">{label}</span>
    </label>
  );
}

/** A word with a state colour, for the live values a section reports. */
export function Pill({
  tone = 'idle',
  children,
}: {
  tone?: 'idle' | 'ok' | 'warn' | 'error' | 'off';
  children: ReactNode;
}) {
  return (
    <span
      /*
       * No `whitespace-nowrap`: a claim longer than a 320px screen is a whole
       * sentence, and a chip that cannot wrap pushes the page sideways instead.
       * It still sits on one line whenever the line it is on is wide enough.
       */
      className={`inline-flex items-center gap-[0.4em] rounded-full border px-[0.6em] py-[0.15em] font-semibold ${
        {
          idle: 'border-line text-fg',
          ok: 'border-ok/50 text-ok',
          warn: 'border-warn/50 text-warn',
          error: 'border-error/50 text-error',
          // A switched-off thing is dashed rather than greyed: the reason a
          // value is not coloured is on screen, not in the colour.
          off: 'border-dashed border-line text-muted',
        }[tone]
      }`}
    >
      {children}
    </span>
  );
}

/** A live value: the word the person reads, then the number or name beside it. */
export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stack min-w-0">
      <span className="text-micro font-semibold text-muted uppercase">
        {label}
      </span>
      <span className="truncate text-meta font-semibold">{value}</span>
    </div>
  );
}

/** Plain words for what a section should know but does not show. */
export function Note({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warn';
  children: ReactNode;
}) {
  return (
    <p
      className={`mb-0 mt-2 text-micro leading-normal ${
        tone === 'warn' ? 'text-warn' : 'text-muted'
      }`}
      role={tone === 'warn' ? 'status' : undefined}
    >
      {children}
    </p>
  );
}

/** Every notice the server sent since the page opened. */
export function Notices({ notices }: { notices: string[] }) {
  if (notices.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-card border border-warn/50 bg-warn/10 px-4 py-3 text-micro text-warn"
    >
      <ul className="stack m-0 list-disc gap-1 pl-4">
        {notices.map((notice) => (
          <li key={notice}>{notice}</li>
        ))}
      </ul>
    </div>
  );
}
