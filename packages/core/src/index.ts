/**
 * @web3web4/privatic-core — the assistive vision engine.
 *
 *   camera ──► JPEG frames ──► local vision LLM ──► one short sentence
 *
 * Everything here is plain Node/TypeScript with no UI and no CLI knowledge:
 * hosts plug in their own log sink, frame source, and output (TTS, SSE, HUD).
 *
 * Browsers/edge may import the pure subpaths (`@web3web4/privatic-core/modes`,
 * `@web3web4/privatic-core/types`). This root entry pulls in Node APIs (ffmpeg,
 * child_process) and is meant for a Node server.
 */

/* ----- contract ---------------------------------------------------------- */
export { isAnalysisOutcome } from './types.js';
export type {
  Frame,
  FrameSource,
  AssistMode,
  Priority,
  Description,
  AnalysisRecord,
  AnalysisOutcome,
  SpokenLanguage,
  SpeechLanguage,
  LanguageOption,
  TashkeelEngine,
  ModelInfo,
} from './types.js';

/* ----- host seam --------------------------------------------------------- */
export {
  createLogger,
  setLogLevel,
  getLogLevel,
  setLogSink,
  addLogSecret,
  clearLogSecrets,
  type Level,
  type Logger,
  type LogRecord,
  type LogSink,
} from './logger.js';
export { explainError } from './errors.js';
export { waitFor } from './events.js';

/* ----- pipeline ---------------------------------------------------------- */
export {
  Engine,
  type EngineOptions,
  type EngineEvents,
  type FrameSink,
  type SilentInfo,
} from './pipeline/engine.js';
export { Deduper } from './pipeline/dedup.js';

/* ----- vision ------------------------------------------------------------ */
export {
  MODES,
  MODE_ORDER,
  MODE_BY_KEY,
  resolvePrompt,
  systemPrompt,
  isBareNone,
  isNone,
  normalize,
  isAssistMode,
  type ModeSpec,
} from './vision/prompts.js';
export {
  OllamaVision,
  redactEndpoint,
  redactSecrets,
  ReasoningOverflowError,
  isReasoningModel,
  PREFERRED_MODEL,
  REASONING_VARIANTS,
  type OllamaConfig,
} from './vision/ollama.js';
export {
  addTashkeel,
  isTashkeelEngine,
  needsTashkeel,
  TASHKEEL_ENGINES,
  TASHKEEL_ENGINE,
  TASHKEEL_MODEL,
  TASHKEEL_TIMEOUT_MS,
} from './vision/tashkeel.js';
export {
  closeTashkeelEngine,
  localTashkeelStatus,
  warmTashkeelEngine,
  type LocalTashkeelStatus,
} from './vision/ichkilTashkeel.js';

/* ----- capture ----------------------------------------------------------- */
export { DemoSource, type DemoOptions } from './sources/demoSource.js';
export { FileFrameSource, type FileSourceOptions } from './sources/fileSource.js';
export { WebcamSource, type WebcamOptions } from './sources/webcamSource.js';
export { FfmpegStreamSource, type FfmpegStreamOptions } from './sources/ffmpegStreamSource.js';
export { JpegStreamParser } from './sources/jpegParser.js';
export { normalizeImage, encodeWebp } from './sources/imageUtil.js';
export {
  findFfmpeg,
  ffmpegVersion,
  listVideoDevices,
  parseDevices,
  parseCaptureModes,
  probeCaptureModes,
  pickCaptureMode,
  platformCaptureFormat,
  redactUrl,
  type Binaries,
  type VideoDevice,
  type CaptureMode,
} from './sources/ffmpeg.js';

/* ----- languages --------------------------------------------------------- */
export {
  LANGUAGE_TABLE,
  SUPPORTED_LANGUAGES,
  isSpokenLanguage,
  languageInfo,
  languageForLangTag,
  languageForVoice,
  voiceNameForLanguage,
  voiceNameForLanguages,
  preferredLocales,
  defaultLanguage,
  selectableLanguages,
  languageOptions,
  modelLanguageSupport,
  type ModelLanguageSupport,
  type SpeechVoice,
} from './audio/languages.js';

/* ----- speech ------------------------------------------------------------ */
export {
  Speech,
  detectSpeechEngine,
  resolveVoice,
  type SpeechEngine,
  type SpeechOptions,
  type VoiceResolution,
} from './audio/speech.js';

/* ----- diagnostics ------------------------------------------------------- */
export {
  checkEnvironment,
  isVisionModel,
  modelSupportsVision,
  KNOWN_VISION_MODELS,
  type CheckItem,
  type CheckStatus,
  type HealthOptions,
  type HealthReport,
} from './tools/health.js';
