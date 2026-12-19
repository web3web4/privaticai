/**
 * Tiny helpers shared by every route handler.
 *
 * Route handlers must never 500 on a bad request or a camera that refused to
 * open: the HUD shows whatever comes back, so errors are returned as readable
 * JSON with an honest status code.
 */
import { z } from 'zod';
import { isRefusal } from './errors';
import { getSession } from './session';
import { WEB_SOURCE_KINDS } from '../shared/protocol';
import {
  isAnalysisOutcome,
  isTashkeelEngine,
  SUPPORTED_LANGUAGES,
  isSpokenLanguage,
  TASHKEEL_ENGINES,
} from '@web3web4/privatic-core';
import type {
  AnalysisOutcome,
  AssistMode,
  SpokenLanguage,
  TashkeelEngine,
  TurnOutcome,
} from '@web3web4/privatic-core/types';
import { isAssistMode } from '@web3web4/privatic-core/modes';
import type { HistoryQuery, TurnQuery } from '@web3web4/privatic-history';
import { HISTORY_LIMIT_MAX } from '@web3web4/privatic-settings/limits';
import type { ClientCommand } from '../shared/protocol';

export function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...init?.headers,
    },
  });
}

export function badRequest(message: string): Response {
  return json({ error: message }, { status: 400 });
}

/** Turn any thrown value into a 500 the browser can display. */
export function serverError(err: unknown): Response {
  const message = err instanceof Error ? err.message : String(err);
  return json({ error: message }, { status: 500 });
}

/**
 * Turn a thrown value into the status that describes it: 409 when the session
 * refused on purpose — the request is fine and the server's state is not — and
 * 500 when something actually broke. Both carry the message, because the HUD
 * shows whatever comes back and "the server broke" is never the useful answer.
 */
export function errorResponse(err: unknown): Response {
  if (isRefusal(err)) return json({ error: err.message }, { status: 409 });
  return serverError(err);
}

/** Parse a JSON body without throwing on malformed input. */
export async function readJson(
  req: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Validate the one enum the browser is allowed to pick. */
export function parseMode(value: unknown): AssistMode | null {
  return isAssistMode(value) ? value : null;
}

/**
 * Field schemas. `modeField` allows an absent mode (the one-shot `describe`
 * command); the `mode` command uses the strict variant, because silently
 * dropping a bad standing mode would describe with the wrong one and look
 * like it had worked.
 */
const modeField = z.custom<AssistMode>((v) => isAssistMode(v)).optional();
const requiredModeField = z.custom<AssistMode>((v) => isAssistMode(v));
const languageField = z.custom<SpokenLanguage>((v) => isSpokenLanguage(v));

/** Frame sources the page may switch between. */
const sourceKindField = z.enum(WEB_SOURCE_KINDS);
/** Same bounds as the CLI's `--interval` / `--hazard-every`. */
const intervalField = z.number().min(0.2).max(3600);
const hazardField = z.number().int().min(0).max(1000);
const nonBlankField = z.string().refine((v) => v.trim().length > 0);
/** Which engine adds the Arabic vowel marks. */
const tashkeelEngineField = z.custom<TashkeelEngine>((v) =>
  isTashkeelEngine(v),
);
/**
 * An Ollama base URL. `URL` accepts anything with a scheme, so the protocol is
 * pinned: a typo like `127.0.0.1:11434` would otherwise be stored and then
 * fail on every single analysis.
 */
const urlField = z.string().refine((v) => {
  try {
    const url = new URL(v.trim().replace(/\/$/, ''));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}, 'Provide a full URL such as http://127.0.0.1:11434.');

const commandSchemas = {
  mode: z.object({ mode: requiredModeField, question: z.string().optional() }),
  describe: z.object({ mode: modeField }),
  // Keep the caller's exact string (only non-blank is required), so a
  // question is spoken exactly as typed.
  question: z.object({ question: nonBlankField }),
  language: z.object({ language: languageField }),
  run: z.object({ run: z.boolean() }),
  source: z.object({ kind: sourceKindField, device: z.string().optional() }),
  interval: z.object({ intervalSec: intervalField }),
  model: z.object({ model: nonBlankField }),
  tashkeelModel: z.object({ model: nonBlankField }),
  tashkeelEngine: z.object({ engine: tashkeelEngineField }),
  ollama: z.object({
    url: urlField,
    // A Bearer token is opaque and can be long; it is a credential, so the
    // ceiling only stops someone posting a megabyte into a request body.
    authorization: z.string().trim().max(4096).optional(),
  }),
  hazard: z.object({ every: hazardField }),
  dedup: z.object({ on: z.boolean() }),
  record: z.object({ on: z.boolean() }),
  tashkeel: z.object({ on: z.boolean() }),
  speak: z.object({ on: z.boolean() }),
  // Same ceiling as `PRIVATIC_HISTORY_LIMIT`.
  historyLimit: z.object({
    rows: z.number().int().min(1).max(HISTORY_LIMIT_MAX),
  }),
  talk: z.object({ on: z.boolean() }),
  // One command for both languages: they are a pair, and a pair of one language
  // is a sentence handed back to the person who said it.
  talkPair: z
    .object({ my: languageField, their: languageField })
    .refine((v) => v.my !== v.their),
  talkModels: z.object({
    speechModel: nonBlankField,
    textModel: nonBlankField,
  }),
  talkSpeakTheirs: z.object({ on: z.boolean() }),
};

/** Error a caller can act on, per command, matching the HUD's wording. */
const commandErrors = {
  mode: 'Unknown mode.',
  describe: 'Unknown mode.',
  question: 'A non-empty "question" string is required.',
  language: `"language" must be one of: ${SUPPORTED_LANGUAGES.join(', ')}.`,
  run: '"run" must be true or false.',
  source: '"kind" must be demo, webcam or file.',
  interval: '"intervalSec" must be a number between 0.2 and 3600.',
  model: 'A non-empty "model" string is required.',
  tashkeelModel: 'A non-empty "model" string is required.',
  tashkeelEngine: `"engine" must be one of: ${TASHKEEL_ENGINES.join(', ')}.`,
  ollama: '"url" must be a full http:// or https:// URL.',
  hazard: '"every" must be a whole number between 0 and 1000.',
  dedup: '"on" must be true or false.',
  record: '"on" must be true or false.',
  tashkeel: '"on" must be true or false.',
  speak: '"on" must be true or false.',
  historyLimit: `"rows" must be a whole number between 1 and ${HISTORY_LIMIT_MAX}.`,
  talk: '"on" must be true or false.',
  talkPair: `"my" and "their" must be two different languages from: ${SUPPORTED_LANGUAGES.join(', ')}.`,
  talkModels: 'Non-empty "speechModel" and "textModel" strings are required.',
  talkSpeakTheirs: '"on" must be true or false.',
};

/**
 * Validate a POSTed command; returns an error string when it is not usable.
 *
 * Dispatch stays a switch because each command has its own honest message and
 * its own schema; parsing inside each case lets TypeScript narrow the result
 * to the exact `ClientCommand` variant without a cast.
 */
export function validateCommand(
  body: Record<string, unknown> | null,
): ClientCommand | string {
  if (!body || typeof body.type !== 'string')
    return 'Expected a JSON body with a "type" field.';
  switch (body.type) {
    case 'mode': {
      const p = commandSchemas.mode.safeParse(body);
      return p.success
        ? { type: 'mode', mode: p.data.mode, question: p.data.question }
        : commandErrors.mode;
    }
    case 'describe': {
      const p = commandSchemas.describe.safeParse(body);
      if (!p.success) return commandErrors.describe;
      return p.data.mode
        ? { type: 'describe', mode: p.data.mode }
        : { type: 'describe' };
    }
    case 'question': {
      const p = commandSchemas.question.safeParse(body);
      return p.success
        ? { type: 'question', question: p.data.question }
        : commandErrors.question;
    }
    case 'language': {
      const p = commandSchemas.language.safeParse(body);
      return p.success
        ? { type: 'language', language: p.data.language }
        : commandErrors.language;
    }
    case 'run': {
      const p = commandSchemas.run.safeParse(body);
      return p.success ? { type: 'run', run: p.data.run } : commandErrors.run;
    }
    case 'health':
      return { type: 'health' };
    case 'source': {
      const p = commandSchemas.source.safeParse(body);
      if (!p.success) return commandErrors.source;
      const device = p.data.device?.trim();
      return device
        ? { type: 'source', kind: p.data.kind, device }
        : { type: 'source', kind: p.data.kind };
    }
    case 'interval': {
      const p = commandSchemas.interval.safeParse(body);
      return p.success
        ? { type: 'interval', intervalSec: p.data.intervalSec }
        : commandErrors.interval;
    }
    case 'model': {
      const p = commandSchemas.model.safeParse(body);
      return p.success
        ? { type: 'model', model: p.data.model.trim() }
        : commandErrors.model;
    }
    case 'tashkeelModel': {
      const p = commandSchemas.tashkeelModel.safeParse(body);
      return p.success
        ? { type: 'tashkeelModel', model: p.data.model.trim() }
        : commandErrors.tashkeelModel;
    }
    case 'tashkeelEngine': {
      const p = commandSchemas.tashkeelEngine.safeParse(body);
      return p.success
        ? { type: 'tashkeelEngine', engine: p.data.engine }
        : commandErrors.tashkeelEngine;
    }
    case 'ollama': {
      const p = commandSchemas.ollama.safeParse(body);
      if (!p.success) return commandErrors.ollama;
      return {
        type: 'ollama',
        url: p.data.url.trim().replace(/\/$/, ''),
        // Only an explicit field touches the credential; a payload that carries
        // none must not silently drop the token the visitor already entered.
        ...(p.data.authorization === undefined
          ? {}
          : { authorization: p.data.authorization.trim() }),
      };
    }
    case 'hazard': {
      const p = commandSchemas.hazard.safeParse(body);
      return p.success
        ? { type: 'hazard', every: p.data.every }
        : commandErrors.hazard;
    }
    case 'dedup': {
      const p = commandSchemas.dedup.safeParse(body);
      return p.success ? { type: 'dedup', on: p.data.on } : commandErrors.dedup;
    }
    case 'record': {
      const p = commandSchemas.record.safeParse(body);
      return p.success
        ? { type: 'record', on: p.data.on }
        : commandErrors.record;
    }
    case 'tashkeel': {
      const p = commandSchemas.tashkeel.safeParse(body);
      return p.success
        ? { type: 'tashkeel', on: p.data.on }
        : commandErrors.tashkeel;
    }
    case 'speak': {
      const p = commandSchemas.speak.safeParse(body);
      return p.success ? { type: 'speak', on: p.data.on } : commandErrors.speak;
    }
    case 'historyLimit': {
      const p = commandSchemas.historyLimit.safeParse(body);
      return p.success
        ? { type: 'historyLimit', rows: p.data.rows }
        : commandErrors.historyLimit;
    }
    case 'talk': {
      const p = commandSchemas.talk.safeParse(body);
      return p.success ? { type: 'talk', on: p.data.on } : commandErrors.talk;
    }
    case 'talkPair': {
      const p = commandSchemas.talkPair.safeParse(body);
      return p.success
        ? { type: 'talkPair', my: p.data.my, their: p.data.their }
        : commandErrors.talkPair;
    }
    case 'talkModels': {
      const p = commandSchemas.talkModels.safeParse(body);
      return p.success
        ? {
            type: 'talkModels',
            speechModel: p.data.speechModel.trim(),
            textModel: p.data.textModel.trim(),
          }
        : commandErrors.talkModels;
    }
    case 'talkSpeakTheirs': {
      const p = commandSchemas.talkSpeakTheirs.safeParse(body);
      return p.success
        ? { type: 'talkSpeakTheirs', on: p.data.on }
        : commandErrors.talkSpeakTheirs;
    }
    case 'clearRecord':
      return { type: 'clearRecord' };
    case 'clearTurns':
      return { type: 'clearTurns' };
    case 'resetSettings':
      return { type: 'resetSettings' };
    default:
      return `Unknown command "${body.type}".`;
  }
}

/**
 * Query-string schema for `GET /api/history`.
 *
 * Accepts strings (what a URLSearchParams yields), so every numeric field is
 * coerced explicitly. An unknown `mode`/`outcome` is a typo in the URL, not a
 * reason to answer with an empty list, so it is rejected rather than ignored.
 */
const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.coerce.number().int().positive().optional(),
  mode: z.custom<AssistMode>((v) => isAssistMode(v)).optional(),
  outcome: z.custom<AnalysisOutcome>((v) => isAnalysisOutcome(v)).optional(),
});

const HISTORY_QUERY_ERROR =
  '"limit" must be 1-500, "before" a positive id, "mode" one of the assist modes, "outcome" one of: description, no-result, empty, deduped, error.';

/**
 * Parse history query params; returns an error string when they are not usable.
 *
 * `mode` and `outcome` reach the store as opaque strings, so validating them
 * here is what keeps an arbitrary URL fragment out of the SQL parameters.
 */
export function parseHistoryQuery(
  params: URLSearchParams,
): { query: HistoryQuery } | { error: string } {
  const pick = (key: string): string | undefined => {
    const value = params.get(key);
    return value === null || value === '' ? undefined : value;
  };
  const p = historyQuerySchema.safeParse({
    limit: pick('limit'),
    before: pick('before'),
    mode: pick('mode'),
    outcome: pick('outcome'),
  });
  return p.success ? { query: p.data } : { error: HISTORY_QUERY_ERROR };
}

/** Positive integer id from a path segment, or null. */
export function parseId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) ? id : null;
}

/** Query for one page of the conversation. The conversation has no mode. */
const turnOutcomeField = z.enum([
  'ok',
  'silent',
  'none',
  'language-mismatch',
  'too-much',
  'timeout',
  'error',
]) satisfies z.ZodType<TurnOutcome>;

const turnQuerySchema = z.object({
  // A page of a conversation, like a page of the record: the ceiling is a page
  // size, not how many exchanges the file keeps.
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  outcome: turnOutcomeField.optional(),
  since: z.coerce.number().int().min(0).optional(),
});

const TURN_QUERY_ERROR =
  '"limit" must be 1-500, "offset" and "since" whole numbers, "outcome" one of the turn results.';

/**
 * Parse the `/api/turns` query. Returns `{ error }` instead of throwing so the
 * route can answer 400 with an actionable message.
 */
export function parseTurnQuery(
  params: URLSearchParams,
): { query: TurnQuery } | { error: string } {
  const pick = (key: string): string | undefined => {
    const value = params.get(key);
    return value === null || value === '' ? undefined : value;
  };
  const p = turnQuerySchema.safeParse({
    limit: pick('limit'),
    offset: pick('offset'),
    outcome: pick('outcome'),
    since: pick('since'),
  });
  if (!p.success) return { error: TURN_QUERY_ERROR };
  const { limit, offset, outcome, since } = p.data;
  return {
    query: {
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
      ...(outcome !== undefined ? { outcome } : {}),
      ...(since !== undefined ? { sinceMs: since } : {}),
    },
  };
}

/**
 * Whether the request came from the page on this same server.
 *
 * A browser sends `Origin` on every cross-origin POST, so this is what stops
 * another site a user happens to have open from spending this machine's models
 * or opening its microphone path. A client with no browser at all sends no
 * header, which is allowed: those are the CLI and the local health probes.
 *
 * The address the server was bound to is not the address the page was opened
 * at: this server listens on `127.0.0.1`, and the same page is reachable as
 * `http://localhost:3000` and `http://127.0.0.1:3000`. Both are this page — a
 * browser only sends one of those two as `Origin` when it really was loaded
 * from it — so the two loopback spellings of one host and port count as equal.
 * A foreign host still fails: no browser can be made to send this machine's
 * address as the `Origin` of a page loaded from somewhere else.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const from = new URL(origin);
    const here = new URL(req.url);
    if (from.host === here.host) return true;
    // The port still has to match — a page served by some other local app is not
    // this page. A foreign site cannot claim a loopback origin anyway: `Origin`
    // is a forbidden request header, and an opaque cross-origin request may not
    // carry one at all.
    return (
      from.port === here.port &&
      isLoopbackHost(hostName(from)) &&
      isLoopbackHost(hostName(here))
    );
  } catch {
    return false;
  }
}

/** The host of a URL: no port, no IPv6 brackets, lowercased. */
function hostName(url: URL): string {
  return url.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase();
}

/** Whether a request addressed this machine by loopback name or address. */
function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/** The answer both write routes give for a request that came from another site. */
export function crossOrigin(): Response {
  return json(
    { error: 'This request did not come from this page.' },
    { status: 403 },
  );
}

/**
 * Apply a validated command. Kept separate from the route so the same logic is
 * reachable from a future websocket/keyboard bridge without duplicating it.
 */
export async function applyCommand(command: ClientCommand): Promise<void> {
  const session = getSession();
  // Every remembered value must be applied before a command changes one, or a
  // change made in the first moments after start would be overwritten by the
  // file it is meant to replace.
  await session.ready();
  switch (command.type) {
    case 'mode':
      await session.setMode(command.mode, command.question);
      return;
    case 'describe':
      await session.describeNow(command.mode);
      return;
    case 'question':
      await session.setQuestion(command.question);
      return;
    case 'language':
      await session.setLanguage(command.language);
      return;
    case 'run':
      await session.setRunning(command.run);
      return;
    case 'health':
      await session.refreshHealth(true);
      return;
    case 'source':
      await session.setSource(command.kind, command.device);
      return;
    case 'interval':
      await session.setIntervalSec(command.intervalSec);
      return;
    case 'model':
      await session.setModel(command.model);
      return;
    case 'tashkeelModel':
      await session.setTashkeelModel(command.model);
      return;
    case 'tashkeelEngine':
      await session.setTashkeelEngine(command.engine);
      return;
    case 'ollama':
      await session.setOllamaUrl(command.url, command.authorization);
      return;
    case 'hazard':
      await session.setHazardCheckEvery(command.every);
      return;
    case 'dedup':
      await session.setDedup(command.on);
      return;
    case 'record':
      await session.setRecord(command.on);
      return;
    case 'tashkeel':
      await session.setTashkeel(command.on);
      return;
    case 'speak':
      await session.setSpeak(command.on);
      return;
    case 'historyLimit':
      await session.setHistoryLimit(command.rows);
      return;
    case 'clearRecord':
      await session.clearRecord();
      return;
    case 'talk':
      await session.setTalk(command.on);
      return;
    case 'talkPair':
      await session.setTalkPair(command.my, command.their);
      return;
    case 'talkModels':
      await session.setTalkModels(command.speechModel, command.textModel);
      return;
    case 'talkSpeakTheirs':
      await session.setTalkSpeakTheirs(command.on);
      return;
    case 'clearTurns':
      await session.clearTurns();
      return;
    case 'resetSettings':
      await session.resetSettings();
      return;
  }
}
