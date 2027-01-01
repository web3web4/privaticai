import { randomUUID } from 'node:crypto';
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ActionOutcome } from './actions';
import { ACTIONS, MODEL, SERVICE_FEE, SETUP_MODELS } from './catalog';
import {
  CHOICES,
  FIELDS,
  READ_FIELDS,
  STEPS,
  SetupError,
  acceptReading,
  actionIdSchema,
  actionState,
  choicesFor,
  chosenMarket,
  createProposal,
  customerProposal,
  decideProposal,
  initialState,
  isReadField,
  nextStep,
  proposalEditsSchema,
  setupOf,
  stateSchema,
  type ActionId,
  type FoundPrices,
  type HardwareProfile,
  type ReadField,
  type SetupView,
} from './domain';

export const customerCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('message'),
    text: z.string().trim().min(1).max(1000),
  }),
  z
    .object({
      action: z.literal('answer'),
      field: z.enum(FIELDS),
      value: z.string(),
    })
    .refine(({ field, value }) => Object.hasOwn(CHOICES[field], value), {
      message: 'This is not one of the choices.',
    }),
  z.object({ action: z.literal('confirm') }),
  z.object({ action: z.literal('run'), actionId: actionIdSchema }),
  z.object({ action: z.literal('reset') }),
]);
export type CustomerCommand = z.infer<typeof customerCommandSchema>;

export const consultantCommandSchema = z.object({
  proposalId: z.string(),
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(1000),
  edits: proposalEditsSchema.optional(),
  prices: z.array(z.number().positive()).max(50).optional(),
});
export type ConsultantCommand = z.infer<typeof consultantCommandSchema>;

export interface SessionDeps {
  dir: string;
  detectHardware(): Promise<HardwareProfile>;
  readMessage(
    message: string,
    fields: readonly ReadField[],
  ): Promise<Partial<Record<ReadField, unknown>>>;
  runAction(
    id: ActionId,
    report: (progress: string) => void,
  ): Promise<ActionOutcome>;
}

export type Session = ReturnType<typeof createSession>;

/** The one setup conversation of this device. */
export function createSession(deps: SessionDeps) {
  const statePath = join(deps.dir, 'state.json');
  const logPath = join(deps.dir, 'execution.jsonl');
  let loaded: Promise<void> | null = null;
  let state = initialState();
  let running: string | null = null;
  let progress = '';
  let job = Promise.resolve();

  /**
   * Reads the stored state once. Only a missing file starts fresh: a file that
   * cannot be read must not be overwritten.
   */
  function load(): Promise<void> {
    loaded ??= readFile(statePath, 'utf8')
      .then((file) => {
        state = stateSchema.parse(JSON.parse(file));
      })
      .catch((error: unknown) => {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          return;
        }
        loaded = null;
        throw new SetupError(
          `The stored setup at ${statePath} cannot be read. Move the file away to start again.`,
        );
      });
    return loaded;
  }

  // The state holds the customer's words, so only this account may read it.
  async function save(): Promise<void> {
    await mkdir(deps.dir, { recursive: true });
    await writeFile(`${statePath}.tmp`, JSON.stringify(state, null, 2), {
      mode: 0o600,
    });
    await rename(`${statePath}.tmp`, statePath);
  }

  // The log holds no message text and no answer of the customer.
  async function log(event: string, detail: object = {}): Promise<void> {
    await mkdir(deps.dir, { recursive: true });
    await appendFile(
      logPath,
      `${JSON.stringify({ at: new Date().toISOString(), event, ...detail })}\n`,
      'utf8',
    );
  }

  function claim(label: string): void {
    if (running) {
      throw new SetupError(
        'The agent is still working. Wait for it to finish.',
      );
    }
    running = label;
  }

  async function exclusive(
    label: string,
    work: () => Promise<void>,
  ): Promise<void> {
    claim(label);
    try {
      await load();
      await work();
      await save();
    } finally {
      running = null;
    }
  }

  function foundPrices(prices: number[] | undefined): FoundPrices | undefined {
    if (!prices?.length) return undefined;
    const market = chosenMarket(state.answers);
    if (!market) throw new SetupError('The customer chose no market.');
    return {
      prices,
      market,
      budget: state.answers.budget?.value,
      date: new Date().toISOString().slice(0, 10),
    };
  }

  const steps = (): readonly ActionId[] => {
    const setup = setupOf(state.answers);
    return setup ? STEPS[setup] : [];
  };

  /** New facts end the review of the old proposal and every earlier result. */
  function reopen(): void {
    state.confirmed = false;
    state.proposal = null;
    state.results = {};
    state.startedAt ??= Date.now();
  }

  async function read(message: string): Promise<void> {
    const step = nextStep(state);
    if (step.type !== 'ask') {
      throw new SetupError(
        'No question is open. Change an answer in the list.',
      );
    }
    const asked = step.field;
    if (!isReadField(asked)) {
      throw new SetupError('Answer this question with a button.');
    }
    // A short reply answers the open question only. A longer one also fills
    // other missing facts. It never replaces a fact: the model can misread, and
    // the customer changes a fact in the list.
    const short = message.split(/\s+/).length <= 4;
    const fields = short
      ? [asked]
      : READ_FIELDS.filter((field) => !state.answers[field]);
    reopen();

    const hardware = await deps.detectHardware();
    if (!hardware.modelInstalled) {
      state.notice = 'The local model is not available. Use the buttons.';
      return;
    }
    const started = performance.now();
    let readings: Partial<Record<ReadField, unknown>>;
    try {
      readings = await deps.readMessage(message, fields);
    } catch {
      state.notice = 'The local model did not answer. Use the buttons.';
      await log('model-failed');
      return;
    }
    const found: ReadField[] = [];
    for (const field of fields) {
      const accepted = acceptReading(
        field,
        readings[field],
        message,
        field === asked,
      );
      if (!accepted) continue;
      state.answers[field] = { ...accepted, source: 'model' };
      found.push(field);
    }
    state.notice = found.length
      ? ''
      : 'I did not find an answer in that. Use the buttons.';
    await log('message-read', {
      found,
      ms: Math.round(performance.now() - started),
    });
  }

  /**
   * Refuses at once when the step may not run. A step that runs goes on after
   * this returns: a download takes longer than a browser waits for a reply.
   */
  async function startStep(id: ActionId): Promise<void> {
    claim(id);
    try {
      await load();
      if (
        state.proposal?.status !== 'approved' ||
        state.proposal.kind !== 'setup'
      ) {
        throw new SetupError('The consultant must approve the proposal first.');
      }
      if (!steps().includes(id)) {
        throw new SetupError('This step is not part of the approved setup.');
      }
      const { skip, blocked } = actionState(id, await deps.detectHardware());
      if (blocked) throw new SetupError(blocked);
      await log('step-approved', { actionId: id });
      delete state.results[id];
      job = finishStep(id, skip);
      if (skip) await job;
    } catch (error) {
      running = null;
      throw error;
    }
  }

  async function finishStep(id: ActionId, skip: string | null): Promise<void> {
    const started = performance.now();
    try {
      const outcome = skip
        ? { ok: true, detail: `Skipped. ${skip}` }
        : await deps.runAction(id, (text) => {
            progress = text;
          });
      const durationMs = Math.round(performance.now() - started);
      state.results[id] = { ...outcome, skipped: skip !== null, durationMs };
      await save();
      await log('step-finished', {
        actionId: id,
        ...state.results[id],
        sinceStartMs: state.startedAt ? Date.now() - state.startedAt : null,
      });
    } catch (error) {
      console.error(error);
      state.notice = 'The step could not be recorded. See the terminal.';
    } finally {
      running = null;
      progress = '';
    }
  }

  async function view(role: 'customer' | 'consultant'): Promise<SetupView> {
    await load();
    const hardware = await deps.detectHardware();
    return {
      modelActive: hardware.modelInstalled,
      model: MODEL,
      running,
      progress,
      step: nextStep(state),
      answers: state.answers,
      notice: state.notice,
      underReview: state.proposal?.status === 'pending',
      proposal:
        role === 'customer' ? customerProposal(state.proposal) : state.proposal,
      hardware,
      actions: steps().map((id) => ({
        id,
        ...ACTIONS[id],
        ...actionState(id, hardware),
        result: state.results[id] ?? null,
      })),
      consultantDecisions: state.consultantDecisions,
    };
  }

  return {
    view,

    /** Resolves when the running step has ended. */
    settled: (): Promise<void> => job,

    async customer(command: CustomerCommand): Promise<SetupView> {
      if (command.action === 'run') {
        await startStep(command.actionId);
        return view('customer');
      }
      await exclusive(command.action, async () => {
        if (command.action === 'message') await read(command.text);

        if (command.action === 'answer') {
          const { field, value } = command;
          if (
            field === 'market' &&
            !choicesFor(field, state.answers).some(([id]) => id === value)
          ) {
            throw new SetupError('This market does not sell what you chose.');
          }
          reopen();
          state.answers[field] = { value, source: 'customer', quote: '' };
          if (field === 'purchase' && !chosenMarket(state.answers)) {
            delete state.answers.market;
          }
          state.notice = '';
          await log('customer-answered', { field });
        }

        if (command.action === 'confirm') {
          if (nextStep(state).type !== 'confirm') {
            throw new SetupError('There is nothing to confirm.');
          }
          state.confirmed = true;
          state.notice = '';
          state.proposal = createProposal(
            state.answers,
            await deps.detectHardware(),
            { models: SETUP_MODELS, fee: SERVICE_FEE },
            randomUUID(),
          );
          await log(
            state.proposal.kind === 'setup' ? 'proposal-drafted' : 'handed-off',
          );
        }

        if (command.action === 'reset') {
          state = initialState();
          await log('reset');
        }
      });
      return view('customer');
    },

    async consultant(command: ConsultantCommand): Promise<SetupView> {
      await exclusive('review', async () => {
        if (state.proposal?.id !== command.proposalId) {
          throw new SetupError(
            'The proposal changed. Read the new one before you decide.',
          );
        }
        state.proposal = decideProposal(
          state.proposal,
          command.decision,
          command.note,
          command.edits,
          foundPrices(command.prices),
        );
        state.consultantDecisions += 1;
        await log('consultant-decision', {
          decision: command.decision,
          kind: state.proposal.kind,
          edited: state.proposal.edited,
          prices: command.prices?.length ?? 0,
        });
      });
      return view('consultant');
    },
  };
}
