/**
 * The shell: which page a control belongs to, and what the always-on bar says.
 *
 * There is no DOM here — `apps/web` runs Vitest in Node — so what is under test
 * is the pair of decisions the shell is made of: where a route lives (so a nav
 * item can never point at a page that does not exist), and what the status bar
 * shows for a given server state (so a value a person cannot hear for themselves
 * is never quietly dropped). The React side is checked in a browser.
 */
import { existsSync, readFileSync } from 'node:fs';
import { MODE_ORDER, MODES } from '@web3web4/privatic-core/modes';
import type { LanguageOption } from '@web3web4/privatic-core/types';
import type {
  DiscardedDto,
  ModeDto,
  RuntimeDto,
  StatsDto,
} from '../src/shared/protocol';
import { describe, expect, it } from 'vitest';
import {
  isActive,
  NAV,
  railGroups,
  railSections,
  sectionFor,
} from '../src/components/nav';
import {
  duration,
  languageLabel,
  modeLabel,
  pitchActionFor,
  PITCH_CLAIMS,
  spokenRetiresDiscarded,
  statusItems,
  ringLabel,
} from '../src/components/status';

/** The mode list the server sends, rebuilt the same way from the mode table. */
const MODES_SENT: ModeDto[] = MODE_ORDER.map((key) => ({
  key,
  label: MODES[key].label,
  hint: MODES[key].hint,
  keyHint: MODES[key].key,
}));

/** Two of the languages the server sends; only the name and code matter here. */
const LANGUAGES_SENT: LanguageOption[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    tag: 'en-US',
    rtl: false,
    voice: '',
    supports: true,
    known: true,
  },
  {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    tag: 'ar-SA',
    rtl: true,
    voice: '',
    supports: true,
    known: true,
  },
];

function runtime(over: Partial<RuntimeDto> = {}): RuntimeDto {
  return {
    sourceKind: 'demo',
    device: '',
    intervalSec: 5,
    model: 'qwen3-vl:2b-instruct',
    ollamaUrl: 'http://127.0.0.1:11434',
    hazardCheckEvery: 3,
    tashkeelModel: 'qwen3:4b',
    tashkeelSelection: { engines: ['ichkil'], preferred: 'ichkil' },
    tashkeelEngines: {
      ichkil: {
        installed: false,
        ready: false,
        failed: false,
        loading: false,
        detail: '',
      },
      catt: {
        installed: false,
        ready: false,
        failed: false,
        loading: false,
        detail: '',
      },
      kuwain: {
        installed: false,
        ready: false,
        failed: false,
        loading: false,
        detail: '',
      },
    },
    speechEngine: { state: 'off', detail: '' },
    dedup: true,
    recording: false,
    tashkeel: false,
    historyLimit: 200,
    speak: true,
    talk: {
      allowed: true,
      on: true,
      my: 'en',
      their: 'tr',
      speechModel: 'gemma4:e4b',
      textModel: 'gemma4:e4b',
      languageModel: '',
      modelCap: 3,
      speakTheirs: true,
    },
    session: {
      allowed: true,
      running: false,
      variety: 'en',
      channels: [{ id: 'en', variety: 'en', mode: 'source' }],
      segments: 0,
      captions: 0,
      dropped: 0,
      noise: 0,
      backlog: 0,
      lastError: null,
      refusal: null,
      speechModel: 'gemma4:e4b',
      textModel: 'gemma4:e4b',
      speechChoice: '',
      textChoice: '',
      speakDefault: true,
      storedCaptions: null,
      keepAudio: false,
      audioDir: '/tmp/conference-audio',
    },
    prompts: [],
    settingsFile: '/home/tester/.privatic/settings.db',
    downloads: [],
    ...over,
  };
}

function stats(over: Partial<StatsDto> = {}): StatsDto {
  return {
    running: true,
    source: 'demo',
    sourceError: null,
    analyses: 12,
    descriptions: 3,
    noResult: 1,
    empty: 0,
    lastLatencyMs: 1800,
    modelFault: false,
    stored: null,
    runtime: runtime(),
    ...over,
  };
}

/** The bar for one server state, as `id` → `value`. */
function bar(
  over: Partial<StatsDto> = {},
  input: {
    mode?: string;
    language?: string;
    voiceIsOn?: boolean;
    lastNotice?: string;
    ring?: string;
  } = {},
) {
  return Object.fromEntries(
    items(over, input).map((item) => [item.id, item.value]),
  );
}

/** The same bar, with the whole item, for the tests about where a chip leads. */
function items(
  over: Partial<StatsDto> = {},
  input: {
    mode?: string;
    language?: string;
    voiceIsOn?: boolean;
    lastNotice?: string;
    ring?: string;
  } = {},
) {
  return statusItems({
    stats: stats(over),
    modes: MODES_SENT,
    connected: true,
    hasState: true,
    mode: input.mode,
    language: input.language,
    languages: LANGUAGES_SENT,
    lastNotice: input.lastNotice,
    voiceIsOn: input.voiceIsOn ?? true,
    ring: input.ring,
  });
}

function tone(id: string, over: Partial<StatsDto> = {}): string | undefined {
  return statusItems({
    stats: stats(over),
    modes: MODES_SENT,
    connected: true,
    hasState: true,
    mode: 'guide',
    lastNotice: undefined,
    voiceIsOn: true,
  }).find((item) => item.id === id)?.tone;
}

describe('nav', () => {
  const routes = [
    '/',
    '/modes',
    '/talk',
    '/translate',
    '/conference',
    '/ring',
    '/models',
    '/voice',
    '/record',
    '/setup',
    '/diagnostics',
  ];

  it('lists each page once, and only pages that exist', () => {
    const hrefs = NAV.map((section) => section.href);
    expect(hrefs).toEqual(routes);

    for (const section of NAV) {
      const page =
        section.href === '/'
          ? 'src/app/page.tsx'
          : `src/app/${section.href}/page.tsx`;
      expect(existsSync(page), `${section.href} has no ${page}`).toBe(true);
    }
  });

  it('lists every section whatever the server closed, and marks the closed one', () => {
    expect(
      railSections({ talk: true, conference: true }).map((entry) => entry.href),
    ).toEqual(routes);
    expect(
      railSections({ talk: true, conference: true }).every(
        (entry) => entry.closed === null,
      ),
    ).toBe(true);

    const closed = railSections({ talk: false, conference: true });
    // The pages are prerendered, so the rail may not depend on a runtime answer:
    // a missing row makes the browser redraw the whole page. See `railSections`.
    expect(closed.map((entry) => entry.href)).toEqual(routes);
    for (const href of ['/talk', '/translate']) {
      expect(closed.find((entry) => entry.href === href)?.closed).toContain(
        'PRIVATIC_TALK',
      );
    }
    const conferenceClosed = railSections({ talk: true, conference: false });
    expect(
      conferenceClosed.find((entry) => entry.href === '/conference')?.closed,
    ).toContain('PRIVATIC_CONFERENCE');
    expect(
      conferenceClosed.find((entry) => entry.href === '/talk')?.closed,
    ).toBeNull();

    // Everything this server still does is unmarked and keeps its place.
    const gated = new Set(
      NAV.filter((section) => section.needs).map((section) => section.href),
    );
    expect(
      closed
        .filter((entry) => !gated.has(entry.href))
        .every((entry) => entry.closed === null),
    ).toBe(true);
    expect(
      conferenceClosed
        .filter((entry) => !gated.has(entry.href))
        .every((entry) => entry.closed === null),
    ).toBe(true);
  });

  it('groups every section, contiguously and in first-appearance order', () => {
    const groups = NAV.map((section) => section.group);
    expect(groups.every((group) => group.length > 0)).toBe(true);

    // One run per group: a group that reappears later renders its label twice.
    const runs: string[] = [];
    for (const group of groups) {
      if (runs[runs.length - 1] !== group) runs.push(group);
    }
    expect(runs).toEqual([...new Set(groups)]);
  });

  it('puts each page in the group whose question it answers', () => {
    // The groups are not labels someone can shuffle: each answers one question,
    // so a page that looks like it could sit in two has to be re-read, not
    // duplicated. See the `NavGroup` doc.
    const byGroup = Object.fromEntries(
      ['now', 'doing', 'machine'].map((group) => [
        group,
        NAV.filter((section) => section.group === group).map(
          (section) => section.href,
        ),
      ]),
    );
    expect(byGroup).toEqual({
      now: ['/'],
      doing: ['/modes', '/talk', '/translate', '/conference', '/ring'],
      machine: ['/models', '/voice', '/record', '/setup', '/diagnostics'],
    });
  });

  it('cuts the rail into groups without adding or dropping a row', () => {
    for (const open of [true, false]) {
      const grouped = railGroups({ talk: open, conference: open });
      expect(grouped.flatMap((group) => group.entries)).toEqual(
        railSections({ talk: open, conference: open }),
      );
      expect(grouped.map((group) => group.label)).toEqual([
        'Now',
        'Doing',
        'This machine',
      ]);
      for (const group of grouped) {
        expect(group.entries.length).toBeGreaterThan(0);
        expect(group.entries.length).toBeLessThanOrEqual(NAV.length);
      }
    }
  });

  it('labels every page with one word and a line about what happens there', () => {
    for (const section of NAV) {
      expect(section.label).not.toContain(' ');
      expect(section.hint.length).toBeGreaterThan(section.label.length);
    }
  });

  it('replaces the pages it took over', () => {
    for (const gone of [
      'src/app/settings/page.tsx',
      'src/app/history/page.tsx',
    ]) {
      expect(existsSync(gone), `${gone} still answers the old address`).toBe(
        false,
      );
    }
  });

  it('highlights exactly one item for any route', () => {
    for (const href of routes) {
      expect(routes.filter((route) => isActive(href, route))).toEqual([href]);
    }
  });

  it('keeps a nested route with the page that owns it', () => {
    expect(sectionFor('/record/12')?.label).toBe('Record');
    expect(sectionFor('/nope')).toBeUndefined();
  });
});

describe('status bar', () => {
  it('shows the state a person cannot hear for themselves', () => {
    expect(bar({ running: true }, { mode: 'guide' })).toMatchObject({
      run: 'running',
      mode: 'Describe scene',
      source: 'demo',
      model: 'qwen3-vl:2b-instruct',
      answer: '1.8 s',
      looks: '12 · 3',
      record: 'off',
      voice: 'on',
      ring: 'off',
      link: 'live',
    });
    expect(bar({ running: false }).run).toBe('paused');
    expect(bar({}, { voiceIsOn: false }).voice).toBe('muted');
  });

  it('says which ring this browser drives the page with', () => {
    expect(bar({}, { ring: 'off' }).ring).toBe('off');
    expect(bar({}, { ring: 'r1-keys' }).ring).toBe('R1-KEYS');
    expect(bar({}, { ring: 'r1-stick' }).ring).toBe('R1-STICK');
    expect(bar({}, { ring: 'custom' }).ring).toBe('own map');
    // a profile this app has never seen must not read as "no ring"
    expect(bar({}, { ring: 'orbit-3' }).ring).toBe('ORBIT-3');
    expect(ringLabel(undefined)).toBe('off');
  });

  it('names a mode in the words the mode table uses, never a copy of them', () => {
    expect(bar({}, { mode: 'hazard' }).mode).toBe('Hazards');
    expect(bar({}, { mode: 'ask' }).mode).toBe('Answer a question');
    expect(modeLabel('newmode', MODES_SENT)).toBe('newmode');
  });

  it('shows the language the sentences come in, in its own words', () => {
    expect(bar({}, { language: 'en' }).language).toBe('English');
    expect(bar({}, { language: 'ar' }).language).toBe('العربية');
    // A code the server's list has not landed for is shown as it arrived, not
    // dropped: the bar keeps no copy of the language table.
    expect(languageLabel('tr', undefined)).toBe('tr');
    expect(languageLabel('tr', LANGUAGES_SENT)).toBe('tr');
  });

  it('links every chip that reports a changeable setting to its page', () => {
    // Each setting lives on exactly one page, so the bar is what makes a
    // setting reachable from anywhere. A new setting chip without an address
    // reads as a fixed fact — that is how a control looks like it went missing.
    const withLanguage = items({}, { mode: 'guide', language: 'en' });
    expect(
      Object.fromEntries(
        withLanguage
          .filter((item) => item.href)
          .map((item) => [item.id, item.href]),
      ),
    ).toEqual({
      mode: '/modes',
      source: '/setup',
      model: '/models',
      language: '/voice',
      pace: '/modes',
      record: '/record',
      ring: '/ring',
    });
    for (const item of withLanguage) {
      if (!item.href) continue;
      const owner = NAV.find((section) => section.href === item.href);
      expect(
        owner,
        `${item.id} links to ${item.href}, which is not a page`,
      ).toBeDefined();
    }
    // Facts are not settings: they have no page that changes them.
    expect(
      withLanguage
        .filter((item) =>
          ['run', 'answer', 'looks', 'voice', 'link'].includes(item.id),
        )
        .every((item) => item.href === undefined),
    ).toBe(true);
  });

  it('shows the record count only while something is being written', () => {
    expect(bar({ stored: null }).record).toBe('off');
    expect(
      bar({ stored: 41, runtime: runtime({ recording: true }) }).record,
    ).toBe('41');
    expect(tone('record', { runtime: runtime({ recording: true }) })).toBe(
      'ok',
    );
  });

  it('shows how often the engine looks, though the setting lives on another page', () => {
    expect(bar({ runtime: runtime({ intervalSec: 2 }) }).pace).toBe('2 s');
  });

  it('warns about a slow answer instead of printing a number nobody reads', () => {
    expect(bar({ lastLatencyMs: 9000 }).answer).toBe('9.0 s');
    expect(tone('answer', { lastLatencyMs: 9000 })).toBe('warn');
    expect(tone('answer', { lastLatencyMs: 1800 })).toBe('idle');
  });

  it('says nothing it does not know yet', () => {
    const first = bar({ lastLatencyMs: null, analyses: 0 });
    expect(first.answer).toBeUndefined();
    expect(first.looks).toBeUndefined();

    const waiting = statusItems({
      stats: null,
      modes: MODES_SENT,
      connected: false,
      hasState: false,
      mode: undefined,
      lastNotice: undefined,
      voiceIsOn: true,
    });
    expect(waiting.map((item) => [item.id, item.value])).toEqual([
      ['run', 'waiting for the server'],
      ['link', 'no server'],
    ]);
  });

  it('keeps a failure in the bar, where it is still visible after the notice line scrolls past', () => {
    const bad = statusItems({
      stats: stats(),
      modes: MODES_SENT,
      connected: true,
      hasState: true,
      mode: 'guide',
      lastNotice: 'model “x” is not installed',
      voiceIsOn: true,
    });
    const notice = bad.find((item) => item.id === 'notice');
    expect(notice).toMatchObject({
      value: 'model “x” is not installed',
      tone: 'error',
    });
  });

  it('puts the record, the voice and the ring last, where a person checks them least', () => {
    const ids = statusItems({
      stats: stats(),
      modes: MODES_SENT,
      connected: true,
      hasState: true,
      mode: 'guide',
      lastNotice: undefined,
      voiceIsOn: true,
      ring: 'r1',
    }).map((item) => item.id);
    expect(ids.indexOf('run')).toBe(0);
    expect(ids.indexOf('mode')).toBe(1);
    expect(ids.slice(-4)).toEqual(['record', 'voice', 'ring', 'link']);
  });
});

describe('how long an answer took', () => {
  it('uses the unit that reads best for its size', () => {
    expect(duration(1800)).toBe('1.8 s');
    expect(duration(900)).toBe('900 ms');
  });

  it('has no answer before there has been one', () => {
    expect(duration(null)).toBe('');
    expect(duration(0)).toBe('');
  });
});

describe('what to do next on the Live page', () => {
  it('asks for a sentence when a demo frame is already on screen', () => {
    expect(pitchActionFor('demo:kitchen')).toBe('describe');
  });

  it('switches to the demo source when a real camera is open', () => {
    expect(pitchActionFor('avfoundation:0')).toBe('demo');
  });

  it('waits while the server is still opening the source', () => {
    expect(pitchActionFor(null)).toBe('wait');
    expect(pitchActionFor(undefined)).toBe('wait');
  });
});

describe('the "not spoken" box', () => {
  function refused(frameSeq: number): DiscardedDto {
    return {
      mode: 'guide',
      frameSeq,
      raw: 'الْكُرْسِيُّ沙发上 أَمَامَكَ.',
      outcome: 'retried',
      spoken: 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ.',
      repairMs: 40,
    };
  }

  it('survives the sentence the repair spoke about the same frame', () => {
    expect(spokenRetiresDiscarded(refused(7), 7)).toBe(false);
  });

  it('is retired once a later frame has been spoken about', () => {
    expect(spokenRetiresDiscarded(refused(7), 8)).toBe(true);
  });

  it('has nothing to retire before the first leak', () => {
    expect(spokenRetiresDiscarded(null, 8)).toBe(false);
  });
});

describe('the pitch strip', () => {
  it('makes three claims, and each one is a thing the audience can see happen', () => {
    expect(PITCH_CLAIMS).toEqual([
      'Runs on this machine',
      'No account, no upload',
      'One short sentence, spoken aloud',
    ]);
  });
});

describe('the shell itself', () => {
  /**
   * These two are the shell's whole promise and neither can be checked without a
   * browser, so they are checked where they are written: a route that forgets the
   * shell loses its navigation, and a notice line that loses its live region
   * stops being read out.
   */
  const shell = readFileSync('src/components/app-shell.tsx', 'utf8');

  it('wraps every board, which is what gives a page its navigation', () => {
    for (const board of [
      'live',
      'modes',
      'talk',
      'translate',
      'voice',
      'record',
      'ring',
      'setup',
      'diagnostics',
    ]) {
      const source = readFileSync(`src/components/boards/${board}.tsx`, 'utf8');
      expect(source, `/${board} does not render the shell`).toContain(
        '<AppShell hud={hud}>',
      );
      expect(source, `/${board} repeats the notice line`).not.toContain(
        '<Notices',
      );
    }
  });

  it('leaves the second-screen view outside the shell, on purpose', () => {
    // `/conference/<language>` is a screen at the front of a room: one language
    // and nothing else. A rail beside it invites somebody at a lectern to click
    // away from the captions, so this route is not a board and is not in `NAV`.
    // The language travels in the path so the address can be handed to somebody
    // else and reloaded without losing what it shows.
    expect(existsSync('src/app/conference/[channel]/page.tsx')).toBe(true);
    const viewer = readFileSync('src/components/conference-viewer.tsx', 'utf8');
    expect(viewer).not.toContain('<AppShell');

    const board = readFileSync('src/components/boards/conference.tsx', 'utf8');
    expect(board).toContain('/conference/${encodeURIComponent(channel.id)}');
    // The table is the presenter's own screen, so a column opens its viewer in a
    // second tab instead of navigating away from the table.
    const viewerLink = board.match(/<Link[^>]*target="_blank"[^>]*>/);
    expect(
      viewerLink,
      'a column must open its viewer in a new tab',
    ).not.toBeNull();
    expect(viewerLink?.[0]).toContain('rel="noopener"');
  });

  it('reads a failure out loud, on every page, without a second place to look', () => {
    const ui = readFileSync('src/components/ui.tsx', 'utf8');
    expect(shell).toContain('<Notices notices={hud.notices} />');
    expect(shell).toContain('<h1');
    // `role="alert"` is the live region: a notice that only changes colour is
    // news nobody hears.
    expect(ui).toContain('role="alert"');
  });
});
