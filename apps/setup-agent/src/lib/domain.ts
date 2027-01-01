import { z } from 'zod';
import {
  HARDWARE,
  MARKETS,
  THIS_COMPUTER,
  priceText,
  recommend,
  searchUrl,
  type Market,
} from './market';

/** The facts the local model reads from the customer's words. */
export const READ_FIELDS = ['need', 'users', 'budget', 'data'] as const;
export type ReadField = (typeof READ_FIELDS)[number];

/** Every question. The last two are answered with buttons only. */
export const FIELDS = [...READ_FIELDS, 'purchase', 'market'] as const;
export type Field = (typeof FIELDS)[number];

export const CHOICES: Record<Field, Record<string, string>> = {
  need: {
    'live-captions':
      'Live captions of a talk in English, German, Turkish or Arabic',
    'describe-surroundings':
      'A camera that describes what it sees, reads text or finds things',
    'something-else': 'Something else',
    'not-sure': 'I am not sure',
  },
  users: {
    '1': 'One person',
    '2-10': '2 to 10 people',
    '11-50': '11 to 50 people',
    '51-plus': 'More than 50 people',
  },
  budget: {
    'under-1000': 'Under 1000 US dollars',
    '1000-3000': '1000 to 3000 US dollars',
    'over-3000': 'Over 3000 US dollars',
    'no-figure': 'I have no figure yet',
  },
  data: {
    'local-only': 'My data must stay on this computer',
    'cloud-allowed': 'Cloud services are acceptable',
    'not-sure': 'I am not sure',
  },
  purchase: {
    [THIS_COMPUTER]: 'This computer',
    new: 'A new computer',
    used: 'A used computer',
  },
  market: Object.fromEntries(
    MARKETS.map((market) => [market.id, market.label]),
  ),
};

export const LABELS: Record<Field, string> = {
  need: 'What you need',
  users: 'Who uses it',
  budget: 'Budget',
  data: 'Your data',
  purchase: 'Computer to use',
  market: 'Where to buy',
};

export const QUESTIONS: Record<Field, string> = {
  need: 'What should the software do for you?',
  users: 'How many people will use it?',
  budget: 'How much can you spend?',
  data: 'Where may your data go?',
  purchase: 'Which computer should run it?',
  market: 'Where should we look for prices?',
};

export const isReadField = (field: Field): field is ReadField =>
  READ_FIELDS.some((name) => name === field);

const answerSchema = z.object({
  value: z.string(),
  source: z.enum(['model', 'customer']),
  quote: z.string(),
});

const answersSchema = z.object({
  need: answerSchema.optional(),
  users: answerSchema.optional(),
  budget: answerSchema.optional(),
  data: answerSchema.optional(),
  purchase: answerSchema.optional(),
  market: answerSchema.optional(),
});

export type Answers = z.infer<typeof answersSchema>;

/** The chosen market, if it sells what the customer wants to buy. */
export function chosenMarket(answers: Answers): Market | undefined {
  return MARKETS.find(
    (market) =>
      market.id === answers.market?.value &&
      market.condition === answers.purchase?.value,
  );
}

/** The choices that make sense now: a market must sell new or used, as asked. */
export function choicesFor(field: Field, answers: Answers): [string, string][] {
  const all = Object.entries(CHOICES[field]);
  if (field !== 'market') return all;
  const condition = answers.purchase?.value;
  return all.filter(([id]) =>
    MARKETS.some((m) => m.id === id && m.condition === condition),
  );
}

/** The needs the agent can set up. Each one has its own fixed steps. */
export const SETUPS = ['live-captions', 'describe-surroundings'] as const;
export type Setup = (typeof SETUPS)[number];

export const setupOf = (answers: Answers): Setup | undefined =>
  SETUPS.find((setup) => setup === answers.need?.value);

export const ACTION_IDS = [
  'install-ollama',
  'pull-model',
  'pull-captions-model',
  'install-privaticeye',
  'verify-privaticeye',
  'benchmark-vision',
  'check-captions',
] as const;
export const actionIdSchema = z.enum(ACTION_IDS);
export type ActionId = z.infer<typeof actionIdSchema>;

export const STEPS: Record<Setup, readonly ActionId[]> = {
  'live-captions': [
    'install-ollama',
    'pull-captions-model',
    'install-privaticeye',
    'check-captions',
  ],
  'describe-surroundings': [
    'install-ollama',
    'pull-model',
    'install-privaticeye',
    'verify-privaticeye',
    'benchmark-vision',
  ],
};

const hardwareSchema = z.object({
  macOS: z.boolean(),
  chip: z.string(),
  memoryBytes: z.number(),
  freeBytes: z.number(),
  ollamaInstalled: z.boolean(),
  ollamaReachable: z.boolean(),
  modelInstalled: z.boolean(),
  captionsModelInstalled: z.boolean(),
  privaticEyeInstalled: z.boolean(),
  brew: z.boolean(),
});
export type HardwareProfile = z.infer<typeof hardwareSchema>;

const proposalSchema = z.object({
  id: z.string(),
  kind: z.enum(['setup', 'handoff']),
  useCase: z.string(),
  model: z.string(),
  hardware: z.string(),
  recommendation: z.string(),
  /** Market searches, one for each class of computer. */
  links: z.array(z.object({ option: z.string(), url: z.string() })),
  price: z.string(),
  fee: z.string(),
  checks: z.array(z.string()),
  status: z.enum(['pending', 'approved', 'rejected']),
  edited: z.boolean(),
  note: z.string(),
});
export type Proposal = z.infer<typeof proposalSchema>;

const resultSchema = z.object({
  ok: z.boolean(),
  skipped: z.boolean(),
  detail: z.string(),
  durationMs: z.number(),
});
export type StepResult = z.infer<typeof resultSchema>;

export const stateSchema = z.object({
  answers: answersSchema,
  confirmed: z.boolean(),
  proposal: proposalSchema.nullable(),
  results: z.partialRecord(actionIdSchema, resultSchema),
  notice: z.string(),
  startedAt: z.number().nullable(),
  consultantDecisions: z.number(),
});
export type SetupState = z.infer<typeof stateSchema>;

export function initialState(): SetupState {
  return {
    answers: {},
    confirmed: false,
    proposal: null,
    results: {},
    notice: '',
    startedAt: null,
    consultantDecisions: 0,
  };
}

const stepSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ask'), field: z.enum(FIELDS) }),
  z.object({ type: z.literal('confirm') }),
  z.object({ type: z.literal('done') }),
]);
export type Step = z.infer<typeof stepSchema>;

export const viewSchema = z.object({
  modelActive: z.boolean(),
  model: z.string(),
  running: z.string().nullable(),
  progress: z.string(),
  step: stepSchema,
  answers: answersSchema,
  notice: z.string(),
  underReview: z.boolean(),
  proposal: proposalSchema.nullable(),
  hardware: hardwareSchema,
  actions: z.array(
    z.object({
      id: actionIdSchema,
      label: z.string(),
      command: z.string(),
      size: z.string(),
      source: z.string(),
      skip: z.string().nullable(),
      blocked: z.string().nullable(),
      result: resultSchema.nullable(),
    }),
  ),
  consultantDecisions: z.number(),
});
export type SetupView = z.infer<typeof viewSchema>;

/* ----- reading the customer's words -------------------------------------- */

const ONE_PERSON =
  /\b(just me|only me|myself|alone|only user|only for (me|her|him)|for one person)\b/i;
const MONEY =
  /\$|\b(dollars?|usd|budget|price|cost|costs|spend|pay|afford|money)\b/i;
const OTHER_CURRENCY =
  /€|£|¥|₹|\b(aed|dirhams?|euros?|eur|pounds?|gbp|riyals?|sar|qar|omr|kwd|bhd|jod|egp|dinars?|rupees?|inr|lira|francs?|chf|yen|yuan)\b/i;
const NO_FIGURE =
  /\b(no idea|do not know|don't know|not sure|no budget|no limit|unsure)\b/i;
const PRIVACY =
  /privac|private|\blocal|offline|internet|online|cloud|\bleave|\bsent\b|\bsend|server|remote/i;
const TALK =
  /\b(talks?|speeches|speakers?|lectures?|lessons?|class|classes|courses?|workshops?|meetings?|conferences?|seminars?|events?)\b/i;
const SIGHT =
  /blind|sight|vision|visual|camera|\b(see|seeing|eyes?|aloud|glasses)\b/i;
const NEGATION = /\b(no|not|never|nothing|cannot)\b|n't\b/i;

const NUMBER_WORDS = new Map(
  Object.entries({
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    sixteen: 16,
    seventeen: 17,
    eighteen: 18,
    nineteen: 19,
    twenty: 20,
    thirty: 30,
    forty: 40,
    fifty: 50,
    sixty: 60,
    seventy: 70,
    eighty: 80,
    ninety: 90,
  }),
);

/**
 * Every number a sentence states, in digits or English words. "5k" and
 * "5 thousand" are 5000, never 5.
 */
export function numbersIn(text: string): number[] {
  const found: number[] = [];
  let scaled = 0;
  let part = 0;
  let previous = '';
  const flush = () => {
    if (scaled + part > 0) found.push(scaled + part);
    scaled = 0;
    part = 0;
  };
  const scale = (by: number) => {
    scaled += (part || 1) * by;
    part = 0;
  };
  const tokens = text.toLowerCase().match(/\d+(?:,\d{3})*(?:\.\d+)?|[a-z]+/g);

  for (const token of tokens ?? []) {
    const small = NUMBER_WORDS.get(token);
    if (/^\d/.test(token)) {
      flush();
      part = Number(token.replaceAll(',', ''));
    } else if (small !== undefined) part += small;
    else if (token === 'hundred') part = (part || 1) * 100;
    else if (token === 'dozen') part = (part || 1) * 12;
    else if (token === 'thousand') scale(1000);
    else if (token === 'million') scale(1_000_000);
    else if ((token === 'k' || token === 'grand') && part > 0) scale(1000);
    // "one hundred and fifty" is one number.
    else if (token !== 'and' || !['hundred', 'thousand'].includes(previous)) {
      flush();
    }
    previous = token;
  }
  flush();
  return found;
}

const words = (text: string): string =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

const readingSchemas = {
  need: z.object({
    quote: z.string(),
    value: z.enum([...SETUPS, 'something-else', 'not-said']),
  }),
  users: z.object({ quote: z.string(), count: z.number().int() }),
  budget: z.object({
    quote: z.string(),
    amount: z.number(),
    noFigure: z.boolean(),
  }),
  data: z.object({
    quote: z.string(),
    value: z.enum(['local-only', 'cloud-allowed', 'not-said']),
  }),
};

export interface Accepted {
  value: string;
  quote: string;
}

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+/);

/**
 * The customer's whole sentences behind a quote, or nothing. The checks must
 * see whole sentences, because a fragment can cut off "AED" or "not". A small
 * model often changes one word when it copies, so a long quote may differ by one.
 */
function evidence(quote: string, message: string): string[] | null {
  const needle = words(quote);
  const wanted = needle.trim().split(' ');
  if (wanted[0] === '') return null;
  const sentences = sentencesOf(message.trim());
  for (let size = 1; size <= sentences.length; size++) {
    for (let start = 0; start + size <= sentences.length; start++) {
      const run = sentences.slice(start, start + size);
      if (words(run.join(' ')).includes(needle)) return run;
    }
  }
  if (wanted.length < 5) return null;
  const near = sentences.find((candidate) => {
    const present = words(candidate);
    return wanted.filter((word) => !present.includes(` ${word} `)).length <= 1;
  });
  return near ? [near] : null;
}

/**
 * The model only proposes. A value is kept when its quote comes from the
 * customer's message and one sentence of it is about that field. A number must
 * be the number that sentence states. Code sorts it into a range.
 */
export function acceptReading(
  field: ReadField,
  raw: unknown,
  message: string,
  asked: boolean,
): Accepted | null {
  const keep = (
    quote: string,
    value: string | null,
    about: (sentence: string) => boolean = () => true,
  ): Accepted | null => {
    const found = value === null ? null : evidence(quote, message);
    if (value === null || found === null) return null;
    // The shortest proof: the one sentence that is about the field.
    const proof = field === 'need' ? found.join(' ') : found.find(about);
    return proof ? { value, quote: proof } : null;
  };

  if (field === 'need' || field === 'data') {
    const reading = readingSchemas[field].safeParse(raw);
    if (!reading.success || reading.data.value === 'not-said') return null;
    const { quote, value } = reading.data;
    if (field === 'need') {
      // The small model can take "read the lesson" for reading aloud.
      const unclear =
        value === 'describe-surroundings' &&
        TALK.test(message) &&
        !SIGHT.test(message);
      return unclear ? null : keep(quote, value);
    }
    return keep(
      quote,
      value,
      (sentence) =>
        PRIVACY.test(sentence) &&
        !(value === 'cloud-allowed' && NEGATION.test(sentence)),
    );
  }

  if (field === 'users') {
    const reading = readingSchemas.users.safeParse(raw);
    if (!reading.success) return null;
    const { quote, count } = reading.data;
    // A number in a sentence about money is not a number of people.
    return keep(
      quote,
      userRange(count),
      (sentence) =>
        !MONEY.test(sentence) &&
        (numbersIn(sentence).includes(count) ||
          (count === 1 && ONE_PERSON.test(sentence))),
    );
  }

  const reading = readingSchemas.budget.safeParse(raw);
  if (!reading.success) return null;
  const { quote, amount, noFigure } = reading.data;
  // Without the budget question, only a sentence about money counts.
  const aboutMoney = (sentence: string) => asked || MONEY.test(sentence);
  if (noFigure) {
    return keep(
      quote,
      'no-figure',
      (sentence) => NO_FIGURE.test(sentence) && aboutMoney(sentence),
    );
  }
  return keep(
    quote,
    budgetRange(amount),
    (sentence) =>
      !OTHER_CURRENCY.test(sentence) &&
      numbersIn(sentence).includes(amount) &&
      aboutMoney(sentence),
  );
}

function userRange(count: number): string | null {
  if (count < 1) return null;
  if (count === 1) return '1';
  if (count <= 10) return '2-10';
  return count <= 50 ? '11-50' : '51-plus';
}

function budgetRange(amount: number): string | null {
  if (amount <= 0) return null;
  if (amount < 1000) return 'under-1000';
  return amount <= 3000 ? '1000-3000' : 'over-3000';
}

/* ----- deciding how to proceed ------------------------------------------- */

/** Why the agent must hand this request to a person, if it must. */
export function stopReason(answers: Answers): string | null {
  if (answers.need?.value === 'something-else') {
    return 'This service sets up PrivaticEye, for live captions of a talk or for describing what a camera sees. A consultant looks at other needs.';
  }
  if (answers.need?.value === 'not-sure') {
    return 'It is not clear what the software should do.';
  }
  if (answers.data?.value === 'not-sure') {
    return 'It is not clear where your data may go.';
  }
  return null;
}

export function nextStep(state: SetupState): Step {
  if (state.confirmed) return { type: 'done' };
  const { answers } = state;
  if (!stopReason(answers)) {
    const field =
      READ_FIELDS.find((name) => !answers[name]) ??
      (!answers.purchase ? 'purchase' : undefined) ??
      (answers.purchase?.value !== THIS_COMPUTER && !chosenMarket(answers)
        ? 'market'
        : undefined);
    if (field) return { type: 'ask', field };
  }
  return { type: 'confirm' };
}

export function choiceLabel(field: Field, value: string | undefined): string {
  return (value && CHOICES[field][value]) || 'not answered';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'unknown';
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const TO_CONFIRM = 'to be confirmed by the consultant';
/** The chips of the two recommended Mac classes. */
const LARGE_CHIP = /\bM\d+ (Max|Ultra)\b/;

const USE_CASES: Record<Setup, string> = {
  'live-captions':
    'PrivaticEye: live captions of a talk in several languages, on its Conference page',
  'describe-surroundings': 'PrivaticEye: a camera that describes what it sees',
};

export interface SetupModel {
  name: string;
  bytes: number;
  memory: string;
}

export function createProposal(
  answers: Answers,
  hardware: HardwareProfile,
  catalog: { models: Record<Setup, SetupModel>; fee: number | null },
  id: string,
): Proposal {
  const setup = setupOf(answers);
  const model = setup && catalog.models[setup];
  const installed =
    setup === 'live-captions'
      ? hardware.captionsModelInstalled
      : hardware.modelInstalled;
  const device = `${hardware.chip}, ${formatBytes(hardware.memoryBytes)} memory, ${formatBytes(hardware.freeBytes)} free storage`;
  const reason =
    stopReason(answers) ??
    (!hardware.macOS ? 'This setup supports macOS only.' : null) ??
    (model && !installed && hardware.freeBytes < model.bytes
      ? 'There is not enough free storage for the model.'
      : null);
  const base = {
    id,
    hardware: device,
    status: 'pending' as const,
    edited: false,
    note: '',
  };

  if (reason || !setup || !model) {
    return {
      ...base,
      kind: 'handoff',
      useCase: choiceLabel('need', answers.need?.value),
      model: 'none',
      recommendation: 'none',
      links: [],
      price: 'none',
      fee: 'none',
      checks: [reason ?? 'It is not clear what the software should do.'],
    };
  }

  const purchase = answers.purchase?.value ?? THIS_COMPUTER;
  const market = chosenMarket(answers);
  const checks = [
    `Budget: ${choiceLabel('budget', answers.budget?.value)}.`,
    'The catalog has no minimum hardware for this model. The verification step shows whether it works here.',
  ];
  if (market) {
    checks.push(
      'Open the market links, then enter the prices you find for the recommended computer.',
      `This model used ${model.memory} of memory in our test. Every listed class has more, so a smaller computer can be enough.`,
    );
  } else if (!LARGE_CHIP.test(hardware.chip)) {
    checks.push(
      'This computer has no Max or Ultra chip, so it is not one of the recommended classes.',
    );
  }
  if (!market && hardware.memoryBytes < model.bytes) {
    checks.push(
      'This computer has less memory than the size of the model. The check may fail.',
    );
  }
  if (setup === 'live-captions') {
    checks.push(
      'Captions work in English, German, Turkish and Arabic only. Confirm the languages of the talk and of the audience.',
      'Each room needs its own computer and microphone. Confirm the number of rooms.',
      'Captions show on that computer and on a screen connected to it. Phones of the audience cannot open them.',
      'Our tests used synthetic speech. Test with a real speaker in the room before the event.',
    );
  } else if (answers.users?.value !== '1') {
    checks.push(
      'More than one person: PrivaticEye has no user accounts. Confirm how many computers are needed.',
    );
  }
  if (answers.data?.value === 'cloud-allowed') {
    checks.push(
      'Cloud services are acceptable to the customer. This setup still runs on this computer only.',
    );
  }

  return {
    ...base,
    kind: 'setup',
    useCase: USE_CASES[setup],
    model: model.name,
    recommendation: recommend(
      purchase,
      setup === 'live-captions' || answers.users?.value === '1',
    ),
    links: market
      ? HARDWARE.map((option) => ({
          option: option.id,
          url: searchUrl(market, option.search),
        }))
      : [],
    price: market ? TO_CONFIRM : 'No computer to buy.',
    fee: catalog.fee === null ? TO_CONFIRM : `${catalog.fee} US dollars`,
    checks,
  };
}

export const proposalEditsSchema = z.object({
  useCase: z.string().trim().min(1).max(500),
  hardware: z.string().trim().min(1).max(500),
  recommendation: z.enum([
    THIS_COMPUTER,
    ...HARDWARE.map((option) => option.id),
  ]),
  price: z.string().trim().min(1).max(500),
  fee: z.string().trim().min(1).max(500),
});
export type ProposalEdits = z.infer<typeof proposalEditsSchema>;

/** The prices the consultant saw on the customer's market. */
export interface FoundPrices {
  prices: readonly number[];
  market: Market;
  budget: string | undefined;
  date: string;
}

export function decideProposal(
  proposal: Proposal,
  decision: 'approve' | 'reject',
  note: string,
  edits?: ProposalEdits,
  found?: FoundPrices,
): Proposal {
  if (decision === 'reject') {
    return { ...proposal, status: 'rejected', note };
  }
  if (proposal.kind === 'handoff') {
    throw new SetupError(
      'A request outside the scope cannot be approved. Send the customer a reply.',
    );
  }
  const next = { ...proposal, ...edits };
  if (found) {
    if (next.recommendation === THIS_COMPUTER) {
      throw new SetupError('Choose the computer these prices are for.');
    }
    next.price = priceText({ ...found, option: next.recommendation });
  }
  const changed = (
    ['useCase', 'hardware', 'recommendation', 'price', 'fee'] as const
  ).some((key) => next[key] !== proposal[key]);
  return {
    ...next,
    status: 'approved',
    edited: proposal.edited || changed,
    note,
  };
}

/**
 * What the customer may see of a proposal: nothing before the review, and of a
 * rejected draft only the consultant's note. The checks are for the consultant,
 * and of the market links only the recommended computer's.
 */
export function customerProposal(proposal: Proposal | null): Proposal | null {
  if (!proposal || proposal.status === 'pending') return null;
  const shown = {
    ...proposal,
    checks: [],
    links: proposal.links.filter(
      (link) => link.option === proposal.recommendation,
    ),
  };
  if (proposal.status === 'approved') return shown;
  return {
    ...shown,
    useCase: '',
    model: '',
    hardware: '',
    recommendation: 'none',
    links: [],
    price: '',
    fee: '',
  };
}

/** What a step would do on this device: nothing, not yet possible, or run. */
export function actionState(
  id: ActionId,
  hardware: HardwareProfile,
): { skip: string | null; blocked: string | null } {
  const run = { skip: null, blocked: null };
  const blocked = (why: string) => ({ skip: null, blocked: why });

  if (id === 'install-privaticeye') {
    return hardware.privaticEyeInstalled
      ? { skip: 'The PrivaticEye launcher is already there.', blocked: null }
      : run;
  }
  if (id === 'install-ollama') {
    if (hardware.ollamaReachable) {
      return { skip: 'Ollama is already running.', blocked: null };
    }
    if (hardware.ollamaInstalled) {
      return blocked(
        'Ollama is installed but not running. Start it yourself, then try again. The agent does not change how it starts.',
      );
    }
    return hardware.brew
      ? run
      : blocked('Homebrew was not found. Install Ollama from ollama.com.');
  }
  const captions = id === 'pull-captions-model' || id === 'check-captions';
  const download = id === 'pull-model' || id === 'pull-captions-model';
  const installed = captions
    ? hardware.captionsModelInstalled
    : hardware.modelInstalled;
  if (download && installed) {
    return { skip: 'The model is already downloaded.', blocked: null };
  }
  if (!hardware.ollamaReachable)
    return blocked('Ollama must be running first.');
  if (!download && !installed) {
    return blocked('The model must be downloaded first.');
  }
  return run;
}

/** A request the agent refuses. Its message is safe to show to a person. */
export class SetupError extends Error {}
