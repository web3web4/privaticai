/**
 * The parts of the app, in the order a person reaches for them.
 *
 * The nav and the page titles both come from here, so a new page appears in the
 * rail with the same words it uses for itself. Each section owns the settings
 * that change the thing it shows: the plan is that nothing a demo needs is on a
 * different page from the feature it belongs to.
 *
 * Sections are grouped by what a person is doing, which is how they are looked
 * for: a section is a place to find a page, not a concept anywhere else. Each
 * group answers one question, so a page is only ever in one of them:
 *
 * - `now` — what is on the screen in front of me.
 * - `doing` — an activity I take through: I choose it, it does something.
 * - `machine` — how this box and this browser are set up: nothing here is an
 *   activity, it is the condition for the others working.
 *
 * The split matters most for Voice, which is easy to read as an activity. What
 * it changes is this browser's voices, this browser's language and this
 * browser's vowelling model, and its page says so: nothing on it affects the
 * terminal or another tab. It belongs with the other per-machine settings.
 */
export type NavGroup = 'now' | 'doing' | 'machine';

const GROUP_LABEL: Record<NavGroup, string> = {
  now: 'Now',
  doing: 'Doing',
  machine: 'This machine',
};

/** The page's own words for the rail, the `<h1>` and the document title. */
export function navLabel(href: string): string {
  return NAV.find((section) => section.href === href)?.label ?? 'the page';
}

export interface NavSection {
  href: string;
  /** Two words at most — the rail is narrow and read at a distance. */
  label: string;
  /** What the section is for, as its page subtitle. */
  hint: string;
  group: NavGroup;
  /** A feature this machine's server can close. */
  needs?: 'talk' | 'conference';
}

export const NAV: readonly NavSection[] = [
  {
    href: '/',
    label: 'Live',
    hint: 'The picture it is looking at and the sentence it said.',
    group: 'now',
  },
  {
    href: '/modes',
    label: 'Modes',
    hint: 'What to look for, and how often the loop looks.',
    group: 'doing',
  },
  {
    href: '/talk',
    label: 'Talk',
    hint: 'One sentence in, the same sentence back in another language.',
    group: 'doing',
    needs: 'talk',
  },
  {
    href: '/translate',
    label: 'Translate',
    hint: 'The phone page: one big button, then read the answer.',
    group: 'doing',
    needs: 'talk',
  },
  {
    href: '/conference',
    label: 'Conference',
    hint: 'One room talked through, captioned into several languages at once.',
    group: 'doing',
    needs: 'conference',
  },
  {
    href: '/ring',
    label: 'Ring',
    hint: 'What a press of the ring means while you wear it.',
    group: 'doing',
  },
  {
    href: '/models',
    label: 'Models',
    hint: 'Which model does each job, and which can be downloaded.',
    group: 'machine',
  },
  {
    href: '/voice',
    label: 'Voice',
    hint: 'How the sentence is spoken, in which language.',
    group: 'machine',
  },
  {
    href: '/record',
    label: 'Record',
    hint: 'Every picture, the words it was asked with, the answer.',
    group: 'machine',
  },
  {
    href: '/setup',
    label: 'Setup',
    hint: 'Camera, model server and file the engine runs on.',
    group: 'machine',
  },
  {
    href: '/diagnostics',
    label: 'Diagnostics',
    hint: 'What this machine checked, and what it found.',
    group: 'machine',
  },
];

/** What a closed feature's rail entry tells the person who reaches for it. */
const CLOSED: Record<NonNullable<NavSection['needs']>, string> = {
  talk: 'This server was started without a conversation. PRIVATIC_TALK=0 closes it.',
  conference:
    'This server was started without a conference. PRIVATIC_CONFERENCE=0 closes it.',
};

/** One row of the rail: where it goes and what to say when it is closed. */
export interface RailEntry {
  href: string;
  label: string;
  /** The words for `title` while this machine has the feature closed, else null. */
  closed: string | null;
}

/** A run of the rail under one group label. */
export interface RailGroup {
  group: NavGroup;
  label: string;
  entries: RailEntry[];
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
export function railSections(open: {
  talk: boolean;
  conference: boolean;
}): readonly RailEntry[] {
  return NAV.map((section) => ({
    href: section.href,
    label: section.label,
    closed:
      section.needs && !open[section.needs] ? CLOSED[section.needs] : null,
  }));
}

/**
 * The same rail, cut into its groups, for the shell to label.
 *
 * The group order is the first appearance of each group in `NAV`, so moving a
 * section in the table moves its group with it and no second list can disagree
 * with the first. The groups come from the static table, never from `open`: a
 * gate only marks a row closed, so the labelled structure the server ships is
 * always the structure the client hydrates.
 */
export function railGroups(open: {
  talk: boolean;
  conference: boolean;
}): readonly RailGroup[] {
  const entries = railSections(open);
  const groups: RailGroup[] = [];
  NAV.forEach((section, index) => {
    const entry = entries[index];
    if (!entry) return;
    const last = groups[groups.length - 1];
    if (last && last.group === section.group) last.entries.push(entry);
    else
      groups.push({
        group: section.group,
        label: GROUP_LABEL[section.group],
        entries: [entry],
      });
  });
  return groups;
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
