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
export {
  isAnalysisOutcome,
  isTashkeelEngine,
  isTashkeelSelection,
  parseTashkeelSelection,
  formatTashkeelSelection,
  TASHKEEL_ENGINES,
  vowellersFor,
} from './types.js';
export type {
  Frame,
  FrameSource,
  AssistMode,
  Priority,
  Description,
  DiscardedInfo,
  AnalysisRecord,
  AnalysisOutcome,
  SpokenLanguage,
  SpeechLanguage,
  LanguageOption,
  TashkeelSelection,
  TashkeelEngine,
  TashkeelEngineStatus,
  LocalVowellerName,
  ModelInfo,
  LoadedModel,
  PullProgress,
  PipelineStep,
  StepTiming,
  HeardTurn,
} from './types.js';
export { stepMeter, type StepMeter } from './timing.js';

/* ----- host seam --------------------------------------------------------- */
export {
  createLogger,
  setLogLevel,
  getLogLevel,
  setLogSink,
  logTimestamp,
  addLogSecret,
  clearLogSecrets,
  type Level,
  type Logger,
  type LogRecord,
  type LogSink,
} from './logger.js';
export { explainError } from './errors.js';
export { waitFor } from './events.js';

/* ----- the inference endpoint -------------------------------------------- */
export {
  authHeaders,
  httpError,
  isPrivateNetworkAddress,
  isReasoningModel,
  isUnreachable,
  REASONING_VARIANTS,
  redactEndpoint,
  redactSecrets,
  tokenMayTravelTo,
  unreachable,
} from './llm/endpoint.js';
export {
  OllamaTranscriber,
  PREFERRED_SPEECH_MODEL,
  TranscribeError,
  audioFailure,
  type OllamaTranscriberConfig,
} from './llm/transcribe.js';
export { pullModel, type PullOptions } from './llm/pull.js';

/* ----- a spoken conversation --------------------------------------------- */
export {
  Conversation,
  type ConversationOptions,
  type ConversationSettings,
  type ConversationEvents,
  type LanguagePair,
  type SilentTurn,
  type TurnFailure,
  type TurnInput,
} from './conversation/index.js';
export {
  checkTranslation,
  MAX_ANSWER_RATIO,
  translateSystem,
  TRANSLATE_SYSTEM_DEFAULT,
} from './conversation/translate.js';
export { detectLanguage } from './conversation/language.js';
export {
  VARIETIES,
  VARIETY_ORDER,
  REWRITE_RULES,
  isVarietyId,
  needsRewrite,
  varietyById,
  rewriteSystem,
  REWRITE_SYSTEM_DEFAULT,
  checkRewrite,
  MAX_REWRITE_RATIO,
  type Rewrite,
  type RewriteRule,
  type Variety,
  type VarietyId,
} from './conversation/variety.js';
export {
  ContinuousSession,
  SpeechSegmenter,
  type SessionChannel,
  type SessionEvents,
  type SessionGap,
  type SessionOptions,
  type SessionSettings,
  type SessionStats,
  type CaptionOutcome,
  type CaptionRecord,
  type SegmentInfo,
  type SpeechSegment,
  type SegmenterOptions,
  type SegmenterResult,
} from './conversation/session.js';
export {
  CHECK_RULES,
  STAGE_ORDER,
  TRANSLATE_STAGES,
  isTranslateStage,
  stageBudgetMs,
  stageModels,
  MAX_TURN_MODELS,
  turnModelCount,
  type CheckRule,
  type TurnModelNames,
  type StageFallback,
  type StageModel,
  type TranslateStage,
  type TranslateStageSpec,
} from './conversation/stages.js';

/* ----- speech in --------------------------------------------------------- */
export {
  AudioFormatError,
  SPEECH_SAMPLE_RATE,
  decodeToWav16kMono,
  speechDurationSeconds,
  toWav16kMono,
  type SpeechAudio,
} from './audio/pcm.js';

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
  isScriptContaminated,
  normalize,
  isAssistMode,
  inputScript,
  type ModeSpec,
} from './vision/prompts.js';
export {
  OllamaVision,
  ReasoningOverflowError,
  PREFERRED_MODEL,
  type OllamaConfig,
  type OllamaTextClient,
} from './vision/ollama.js';
export {
  addTashkeel,
  needsTashkeel,
  TASHKEEL_SELECTION,
  TASHKEEL_MODEL,
  TASHKEEL_TIMEOUT_MS,
} from './vision/tashkeel.js';
export {
  closeTashkeelEngines,
  localVoweller,
  selectTashkeelEngine,
  tashkeelStatuses,
  type LocalVoweller,
} from './vision/tashkeelEngines.js';
export {
  consensusVowelled,
  type ConsensusReport,
} from './vision/tashkeelConsensus.js';

/* ----- capture ----------------------------------------------------------- */
export { DemoSource, type DemoOptions } from './sources/demoSource.js';
export {
  FileFrameSource,
  type FileSourceOptions,
} from './sources/fileSource.js';
export { WebcamSource, type WebcamOptions } from './sources/webcamSource.js';
export {
  FfmpegStreamSource,
  type FfmpegStreamOptions,
} from './sources/ffmpegStreamSource.js';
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
  isAudioModel,
  modelSupportsAudio,
  KNOWN_VISION_MODELS,
  KNOWN_AUDIO_MODELS,
  type CheckItem,
  type CheckStatus,
  type HealthOptions,
  type HealthReport,
} from './tools/health.js';
