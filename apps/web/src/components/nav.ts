/**
 * The parts of the app, in the order a person reaches for them.
 *
 * The nav and the page titles both come from here, so a new page appears in the
 * rail with the same words it uses for itself. Each section owns the settings
 * that change the thing it shows: the plan is that nothing a demo needs is on a
 * different page from the feature it belongs to.
 */
export interface NavSection {
  href: string;
  /** Two words at most — the rail is narrow and read at a distance. */
  label: string;
  /** What the section is for, as its page subtitle. */
  hint: string;
  /** A feature this machine's server can close. */
  needs?: 'talk';
}

export const NAV: readonly NavSection[] = [
  {
    href: '/',
    label: 'Live',
    hint: 'The picture it is looking at and the sentence it said.',
  },
  {
    href: '/modes',
    label: 'Modes',
    hint: 'What to look for, and how often the loop looks.',
  },
  {
    href: '/talk',
    label: 'Talk',
    hint: 'One sentence in, the same sentence back in another language.',
    needs: 'talk',
  },
  {
    href: '/voice',
    label: 'Voice',
    hint: 'How the sentence is spoken, in which language.',
  },
  {
    href: '/record',
    label: 'Record',
    hint: 'Every picture, the words it was asked with, the answer.',
  },
  {
    href: '/ring',
    label: 'Ring',
    hint: 'What a press of the ring means while you wear it.',
  },
  {
    href: '/setup',
    label: 'Setup',
    hint: 'Camera, model and file the engine runs on.',
  },
  {
    href: '/diagnostics',
    label: 'Diagnostics',
    hint: 'What this machine checked, and what it found.',
  },
];

/** What a closed feature's rail entry tells the person who reaches for it. */
const CLOSED: Record<NonNullable<NavSection['needs']>, string> = {
  talk: 'This server was started without a conversation. PRIVATIC_TALK=0 closes it.',
};

/** One row of the rail: where it goes and what to say when it is closed. */
export interface RailEntry {
  href: string;
  label: string;
  /** The words for `title` while this machine has the feature closed, else null. */
  closed: string | null;
}

/**
 * The rail, given what this machine's server closed.
 *
 * Every section is always listed. The pages are prerendered when the host is
 * built, so a row that depended on a runtime answer would make the browser's
 * first render disagree with the document it was handed, and React answers that
 * by throwing the document away and drawing the page again — the whole page
 * flashes. Only a row's look may depend on the answer, so a closed feature keeps
 * its place and says it is closed.
 *
 * The route stays mounted either way: a bookmarked `/talk` explains that this
 * server does not do conversations instead of failing to load.
 */
export function railSections(open: { talk: boolean }): readonly RailEntry[] {
  return NAV.map((section) => ({
    href: section.href,
    label: section.label,
    closed:
      section.needs && !open[section.needs] ? CLOSED[section.needs] : null,
  }));
}

/**
 * The one `/` and the sections that hold every other route: `/record/x` still
 * belongs to `/record`.
 */
export function isActive(href: string, pathname: string): boolean {
  return href === '/'
    ? pathname === '/'
    : pathname === href || pathname.startsWith(`${href}/`);
}

/** The section a pathname belongs to, `undefined` for an unknown route. */
export function sectionFor(pathname: string): NavSection | undefined {
  return NAV.find((section) => isActive(section.href, pathname));
}
