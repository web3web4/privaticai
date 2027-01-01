import { describe, expect, it } from 'vitest';
import {
  acceptReading,
  actionState,
  choicesFor,
  createProposal,
  customerProposal,
  decideProposal,
  formatBytes,
  initialState,
  nextStep,
  numbersIn,
  type Answers,
  type HardwareProfile,
} from '../src/lib/domain';
import { HARDWARE, MARKETS } from '../src/lib/market';

const hardware: HardwareProfile = {
  macOS: true,
  chip: 'Apple M4',
  memoryBytes: 16 * 1024 ** 3,
  freeBytes: 100 * 1024 ** 3,
  ollamaInstalled: true,
  ollamaReachable: true,
  modelInstalled: true,
  captionsModelInstalled: false,
  privaticEyeInstalled: false,
  brew: true,
};
const catalog = {
  models: {
    'live-captions': { name: 'hears', bytes: 9 * 1024 ** 3, memory: '9 GB' },
    'describe-surroundings': {
      name: 'sees',
      bytes: 2 * 1024 ** 3,
      memory: '2 GB',
    },
  },
  fee: null,
};
const chosen = (value: string) => ({
  value,
  source: 'customer' as const,
  quote: '',
});
const complete: Answers = {
  need: chosen('describe-surroundings'),
  users: chosen('1'),
  budget: chosen('no-figure'),
  data: chosen('local-only'),
  purchase: chosen('this-computer'),
};

describe('reading the customer', () => {
  it('drops a value whose quote is not in the message', () => {
    const reading = { quote: 'stay offline', value: 'local-only' };
    expect(acceptReading('data', reading, 'Hello there', false)).toBeNull();
  });

  it('drops a quote that is not about the field', () => {
    const message = 'My mother is blind. It is only for her.';
    const reading = { quote: 'It is only for her', value: 'local-only' };
    expect(acceptReading('data', reading, message, false)).toBeNull();
    // Only the sentence about the field is kept as proof.
    expect(
      acceptReading('users', { quote: message, count: 1 }, message, false),
    ).toEqual({ value: '1', quote: 'It is only for her.' });
  });

  it('forgives one changed word, and shows the real sentence', () => {
    const message = 'Hello. He wants the computer to read his letters.';
    const reading = {
      quote: 'wants a computer to read his letters',
      value: 'describe-surroundings',
    };
    expect(acceptReading('need', reading, message, false)?.quote).toBe(
      'He wants the computer to read his letters.',
    );
    const other = { ...reading, quote: 'wants a robot to cook his dinner' };
    expect(acceptReading('need', other, message, false)).toBeNull();
  });

  it('asks again when a talk is read as a need for vision', () => {
    const read = (quote: string, message: string) =>
      acceptReading(
        'need',
        { quote, value: 'describe-surroundings' },
        message,
        true,
      );
    const lesson = 'They read the lesson in their own language.';
    expect(read('read the lesson', lesson)).toBeNull();
    const museum = 'Blind guests of our events need a camera that talks.';
    expect(read('need a camera that talks', museum)).not.toBeNull();
  });

  it('counts in code and never reads money as people', () => {
    const people = { quote: '200 people', count: 200 };
    expect(
      acceptReading('users', people, 'About 200 people', false)?.value,
    ).toBe('51-plus');
    const money = { quote: 'budget of 5000 dollars', count: 5000 };
    expect(
      acceptReading('users', money, 'A budget of 5000 dollars', false),
    ).toBeNull();
  });

  it('asks again for another currency or a number that is not money', () => {
    const dirham = { quote: '4000 AED', amount: 4000, noFigure: false };
    expect(
      acceptReading('budget', dirham, 'We have 4000 AED', true),
    ).toBeNull();
    const residents = { quote: '30 residents', amount: 30, noFigure: false };
    expect(
      acceptReading('budget', residents, 'We have 30 residents', false),
    ).toBeNull();
    const answer = { quote: '2000', amount: 2000, noFigure: false };
    expect(acceptReading('budget', answer, '2000', true)?.value).toBe(
      '1000-3000',
    );
  });

  it('ignores a reply that has the wrong shape', () => {
    expect(acceptReading('need', null, 'anything', true)).toBeNull();
    expect(acceptReading('users', { quote: '2' }, '2', true)).toBeNull();
  });

  it('checks the whole sentence, not the fragment the model picked', () => {
    const money = (amount: number, quote: string, message: string) =>
      acceptReading(
        'budget',
        { quote, amount, noFigure: false },
        message,
        true,
      );
    expect(money(4000, 'budget is 4000', 'Our budget is 4000 AED.')).toBeNull();
    const privacy = { quote: 'sent to the cloud', value: 'cloud-allowed' };
    expect(
      acceptReading('data', privacy, 'Nothing may be sent to the cloud.', true),
    ).toBeNull();
  });

  it('takes only the number the customer wrote', () => {
    const reading = {
      quote: 'we have about 5000 dollars',
      amount: 5000,
      noFigure: false,
    };
    expect(
      acceptReading('budget', reading, 'We have about 500 dollars.', false),
    ).toBeNull();
    expect(numbersIn('Two thousand dollars for 1,200 people')).toEqual([
      2000, 1200,
    ]);
  });

  it.each([
    ['5 thousand dollars', [5000]],
    ['a 5k budget', [5000]],
    ['2.5 thousand dollars', [2500]],
    ['two thousand five hundred', [2500]],
    ['one hundred and fifty people', [150]],
    ['$1.500', [1.5]],
    ['between 1000 and 3000', [1000, 3000]],
  ])('reads the numbers in "%s"', (text, numbers) => {
    expect(numbersIn(text)).toEqual(numbers);
  });

  it('asks again for rupees', () => {
    const reading = { quote: '50000 rupees', amount: 50000, noFigure: false };
    expect(
      acceptReading('budget', reading, 'We can spend 50000 rupees.', false),
    ).toBeNull();
  });

  it('reads "not sure" as a budget only when it is about money', () => {
    const reading = { quote: 'I am not sure', amount: 0, noFigure: true };
    const message = 'I am not sure where my data may go.';
    expect(acceptReading('budget', reading, message, false)).toBeNull();
  });
});

describe('deciding how to proceed', () => {
  const step = (answers: Answers) => nextStep({ ...initialState(), answers });

  it('asks for the first missing fact, then asks to confirm', () => {
    expect(step({ need: complete.need })).toEqual({
      type: 'ask',
      field: 'users',
    });
    const { purchase: _purchase, ...facts } = complete;
    expect(step(facts)).toEqual({ type: 'ask', field: 'purchase' });
    expect(step(complete)).toEqual({ type: 'confirm' });
  });

  it('stops asking when the need is outside the scope', () => {
    expect(step({ need: chosen('something-else') })).toEqual({
      type: 'confirm',
    });
  });

  it.each([
    ['another need', { ...complete, need: chosen('something-else') }, hardware],
    ['unclear privacy', { ...complete, data: chosen('not-sure') }, hardware],
    ['another system', complete, { ...hardware, macOS: false }],
    [
      'a full disk',
      complete,
      { ...hardware, modelInstalled: false, freeBytes: 1 },
    ],
  ])('hands %s to a person', (_name, answers, device) => {
    const proposal = createProposal(answers, device, catalog, 'id');
    expect(proposal.kind).toBe('handoff');
    expect(() => decideProposal(proposal, 'approve', '')).toThrow(/scope/);
  });

  it('tells the consultant what needs a human check', () => {
    const proposal = createProposal(
      { ...complete, users: chosen('11-50') },
      hardware,
      catalog,
      'id',
    );
    expect(proposal.checks.join(' ')).toMatch(/how many computers/i);
  });

  it('drafts captions with their own model and room checks', () => {
    const captions = { ...complete, need: chosen('live-captions') };
    const proposal = createProposal(captions, hardware, catalog, 'id');
    expect(proposal).toMatchObject({ kind: 'setup', model: 'hears' });
    expect(proposal.checks.join(' ')).toMatch(/number of rooms/);
    expect(proposal.checks.join(' ')).toMatch(/Phones of the audience cannot/);
    expect(proposal.checks.join(' ')).toMatch(
      /German, Turkish and Arabic only/,
    );
    const small = { ...hardware, memoryBytes: 8 * 1024 ** 3 };
    const warning = /less memory than the size of the model/;
    expect(
      createProposal(captions, small, catalog, 'id').checks.join(' '),
    ).toMatch(warning);
    expect(proposal.checks.join(' ')).not.toMatch(warning);
    // The vision model is there and fits. The captions model is not and does not.
    const full = { ...hardware, freeBytes: 5 * 1024 ** 3 };
    expect(createProposal(captions, full, catalog, 'id').kind).toBe('handoff');
    expect(createProposal(complete, full, catalog, 'id').kind).toBe('setup');
  });

  it('records whether the consultant changed the draft', () => {
    const proposal = createProposal(complete, hardware, catalog, 'id');
    const edits = {
      useCase: proposal.useCase,
      hardware: proposal.hardware,
      recommendation: proposal.recommendation,
      price: proposal.price,
      fee: proposal.fee,
    };
    expect(decideProposal(proposal, 'approve', '', edits).edited).toBe(false);
    expect(
      decideProposal(proposal, 'approve', '', { ...edits, fee: '100' }).edited,
    ).toBe(true);
  });
});

describe('the computer to buy', () => {
  const buying = (users: string, purchase = 'used', market = 'ebay-us') => ({
    ...complete,
    users: chosen(users),
    purchase: chosen(purchase),
    market: chosen(market),
  });
  const draft = (answers: Answers) =>
    createProposal(answers, hardware, catalog, 'id');
  const found = (prices: number[], market = 'ebay-us') => ({
    prices,
    market: MARKETS.find((entry) => entry.id === market)!,
    budget: '1000-3000',
    date: '2027-01-01',
  });

  it('asks for a market that sells what the customer wants', () => {
    const wrong = { ...buying('1', 'new', 'ebay-us') };
    expect(nextStep({ ...initialState(), answers: wrong })).toEqual({
      type: 'ask',
      field: 'market',
    });
    const offered = choicesFor('market', wrong).map(([id]) => id);
    expect(offered).toContain('amazon-ae');
    expect(offered).not.toContain('ebay-us');
  });

  it('recommends by the number of users and links every class', () => {
    expect(draft(buying('1')).recommendation).toBe('macbook-pro-max');
    const group = draft(buying('2-10'));
    expect(group.recommendation).toBe('mac-studio-ultra');
    const room = { ...buying('51-plus'), need: chosen('live-captions') };
    expect(draft(room).recommendation).toBe('macbook-pro-max');
    expect(group.links.map((link) => link.option)).toEqual(
      HARDWARE.map((option) => option.id),
    );
    expect(group.links[0]?.url).toContain('ebay.com');
    expect(group.links[0]?.url).toContain('MacBook%20Pro%20Max');
    expect(group.price).toMatch(/consultant/);
  });

  it('flags a current computer outside the recommended classes', () => {
    expect(draft(complete).checks.join(' ')).toMatch(/no Max or Ultra chip/);
    const large = { ...hardware, chip: 'Apple M1 Max' };
    expect(
      createProposal(complete, large, catalog, 'id').checks.join(' '),
    ).not.toMatch(/no Max or Ultra chip/);
  });

  it('takes the median of the prices and compares it with the budget', () => {
    const approve = (prices: number[], market?: string) =>
      decideProposal(
        draft(buying('1')),
        'approve',
        '',
        undefined,
        found(prices, market),
      ).price;
    expect(approve([2900, 2000, 2500, 2400])).toMatch(/^2,450 USD.*4 used/);
    expect(approve([2000])).not.toMatch(/above/);
    expect(approve([3200])).toMatch(/above your budget/);
    // 12,000 dirhams are about 3,268 dollars; 9,000 are about 2,451.
    expect(approve([12000], 'dubizzle-dubai')).toMatch(/above your budget/);
    expect(approve([9000], 'dubizzle-dubai')).not.toMatch(/above/);
    expect(approve([900], 'ebay-uk')).toMatch(/Compare it/);
  });

  it('needs a computer for the prices', () => {
    expect(() =>
      decideProposal(draft(complete), 'approve', '', undefined, found([1000])),
    ).toThrow(/Choose the computer/);
  });

  it('shows the customer only the link for the recommended computer', () => {
    const approved = decideProposal(draft(buying('1')), 'approve', '');
    expect(
      customerProposal(approved)?.links.map((link) => link.option),
    ).toEqual(['macbook-pro-max']);
  });
});

describe('install steps', () => {
  it('skips what is already there', () => {
    expect(actionState('install-ollama', hardware).skip).not.toBeNull();
    expect(actionState('pull-model', hardware).skip).not.toBeNull();
    expect(
      actionState('install-privaticeye', {
        ...hardware,
        privaticEyeInstalled: true,
      }).skip,
    ).not.toBeNull();
  });

  it('never changes an Ollama that is installed but stopped', () => {
    const stopped = { ...hardware, ollamaReachable: false };
    expect(actionState('install-ollama', stopped).blocked).toMatch(/yourself/);
    expect(
      actionState('pull-model', { ...stopped, modelInstalled: false }).blocked,
    ).not.toBeNull();
  });

  it('blocks the check until the model is there', () => {
    const empty = { ...hardware, modelInstalled: false };
    expect(actionState('verify-privaticeye', empty).blocked).toMatch(/model/);
  });

  it('looks at the captions model for the captions steps', () => {
    expect(actionState('pull-captions-model', hardware)).toEqual({
      skip: null,
      blocked: null,
    });
    expect(actionState('check-captions', hardware).blocked).toMatch(/model/);
    const ready = {
      ...hardware,
      modelInstalled: false,
      captionsModelInstalled: true,
    };
    expect(actionState('pull-captions-model', ready).skip).not.toBeNull();
    expect(actionState('check-captions', ready).blocked).toBeNull();
  });

  it('shows an unknown size as unknown', () => {
    expect(formatBytes(0)).toBe('unknown');
  });
});
