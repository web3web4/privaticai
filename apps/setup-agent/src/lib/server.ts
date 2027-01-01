import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { runAction } from './actions';
import { detectHardware } from './hardware';
import { readMessage } from './model';
import { createSession, type Session } from './session';

const env = z
  .object({
    SETUP_CONSULTANT_CODE: z.string().trim().default(''),
    SETUP_STATE_DIR: z.string().trim().default(''),
  })
  .parse(process.env);

export const consultantCode = env.SETUP_CONSULTANT_CODE;

// Next can load this module once for each route. The state must be shared.
declare global {
  var __privaticSetupSession: Session | undefined;
}

export const session = (globalThis.__privaticSetupSession ??= createSession({
  dir: env.SETUP_STATE_DIR || join(homedir(), '.privatic', 'setup-agent'),
  detectHardware,
  readMessage,
  runAction,
}));
