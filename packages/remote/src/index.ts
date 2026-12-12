/**
 * Driving PrivaticEye from a physical remote: name the key, decide whether the
 * press counts, say what to do about it.
 *
 * The rules that keep a worn ring from firing by accident live here rather than
 * in each host, because the same hand wearing the same ring uses the terminal and
 * the browser. It is plain TypeScript with no clock, no timer and no DOM: a host
 * feeds it what its input surface really saw and carries out what comes back, so
 * every rule is a function call in a test, and a port implements one adapter
 * instead of relearning the rules.
 *
 * Zero runtime dependencies, and nothing Node-specific: the same build runs in the
 * CLI process and in a browser bundle.
 */

export { DEFAULT_TUNING, createRemoteController } from './controller.js';
export type { RemoteControllerOptions } from './controller.js';
export {
  describeCommand,
  describeIgnore,
  claimedCodes,
  isRemoteCode,
  remoteControls,
  type RemoteControl,
  type RemoteMapLike,
  isRemoteProfileId,
  parseRemoteMap,
  profileWarnings,
  REMOTE_ACTION_WORDS,
  REMOTE_MAP_STARTER,
  REMOTE_PROFILES,
  REMOTE_PROFILE_IDS,
  removeRemoteMapLine,
  renderRemoteMap,
  resolveRemoteProfile,
  writeRemoteMapLine,
  writeRemotePair,
} from './profiles.js';
export type { RemoteMap, RemoteMapError, RemoteMapResult } from './profiles.js';
export { cueFor, INITIAL_APP_STATE, resolveCommand } from './state.js';
export { REMOTE_LOG_LEVELS } from './codes.js';
export {
  areOpposite,
  charToCode,
  describeKeyEvent,
  escapeRaw,
  isMediaCode,
  keyName,
  normalizeCode,
  oppositeOf,
} from './codes.js';
export type {
  IgnoreReason,
  RemoteAccepted,
  RemoteAppState,
  RemoteLogLevel,
  RemoteBinding,
  RemoteCapabilities,
  RemoteCommand,
  RemoteComposite,
  RemoteController,
  RemoteCue,
  RemoteDecision,
  RemoteInput,
  RemoteInputKind,
  RemoteOutcome,
  RemotePending,
  RemoteProfile,
  RemoteProfileId,
  RemoteProfileStatus,
  RemoteResult,
  RemoteRunCommand,
  RemoteSpeechState,
  RemoteTuning,
  RemoteWarning,
} from './types.js';
