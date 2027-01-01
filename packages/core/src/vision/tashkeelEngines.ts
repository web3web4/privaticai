/**
 * The vowellers that run on this machine, in one registry, so that hosts, the
 * doctor and the mark pass never branch on an engine name.
 *
 * Only the selected local engines are loaded.
 */

import {
  vowellersFor,
  type LocalVowellerName,
  type TashkeelSelection,
  type TashkeelEngineStatus,
  type VowellerOutcome,
} from '../types.js';
import {
  closeTashkeelEngine,
  localTashkeelStatus,
  vowelLocally,
  warmTashkeelEngine,
} from './ichkilTashkeel.js';
import { createSidecarVoweller } from './tashkeelSidecar.js';

export interface LocalVoweller {
  readonly name: LocalVowellerName;
  /** Never loads or downloads anything. */
  status(): TashkeelEngineStatus;
  /** Loads the engine. False when it cannot be. */
  warm(): Promise<boolean>;
  vowel(caption: string): Promise<LocalVowellerResult>;
  /**
   * Frees the model and whatever process holds it. An engine that was warmed
   * loads again on the next caption that asks for it.
   */
  close(): Promise<void>;
}

export type LocalVowellerResult =
  | { outcome: 'contributed'; text: string }
  | { outcome: Exclude<VowellerOutcome, 'contributed'> };

const VOWELLERS: Record<LocalVowellerName, LocalVoweller> = {
  ichkil: {
    name: 'ichkil',
    status: localTashkeelStatus,
    warm: warmTashkeelEngine,
    vowel: vowelLocally,
    close: closeTashkeelEngine,
  },
  catt: createSidecarVoweller('catt'),
  kuwain: createSidecarVoweller('kuwain'),
};

const NAMES: readonly LocalVowellerName[] = ['ichkil', 'catt', 'kuwain'];

export function localVoweller(name: LocalVowellerName): LocalVoweller {
  return VOWELLERS[name];
}

/**
 * Keep loaded only what `engine` uses. `load` is false while no Arabic text is
 * being written: the unused engines are still released, nothing is started.
 */
export function selectTashkeelEngine(
  engine: TashkeelSelection,
  load = true,
): void {
  const used = vowellersFor(engine);
  for (const name of NAMES) {
    if (!used.includes(name)) void VOWELLERS[name].close();
    else if (load) void VOWELLERS[name].warm();
  }
}

/** Release every local engine, so none holds the process or its memory. */
export async function closeTashkeelEngines(): Promise<void> {
  await Promise.all(NAMES.map((name) => VOWELLERS[name].close()));
}

export function tashkeelStatuses(): Record<
  LocalVowellerName,
  TashkeelEngineStatus
> {
  return {
    ichkil: VOWELLERS.ichkil.status(),
    catt: VOWELLERS.catt.status(),
    kuwain: VOWELLERS.kuwain.status(),
  };
}
