#!/usr/bin/env node
/**
 * privatic CLI — the terminal host for @web3web4/privatic-core.
 *
 *   camera/frames  ->  FrameSource  ->  Engine  ->  Ollama VLM
 *                                              \-->  HUD + text-to-speech
 *
 * The engine lives in the library; this file is only the composition root:
 * it reads flags, chooses a FrameSource, installs the terminal log sink, and
 * wires the HUD/keyboard/speech to the engine's events. The web app does the
 * same job with different pieces.
 */
import {
  createLogger,
  defaultLanguage,
  languageInfo,
  DemoSource,
  detectSpeechEngine,
  Engine,
  FileFrameSource,
  findFfmpeg,
  languageOptions,
  listVideoDevices,
  MODE_ORDER,
  MODES,
  OllamaVision,
  PREFERRED_MODEL,
  redactEndpoint,
  Speech,
  WebcamSource,
  type Binaries,
  type EngineOptions,
  type FrameSource,
  type LanguageOption,
  type SpokenLanguage,
} from '@web3web4/privatic-core';
import { forwardAnalyses, type HistoryStore } from '@web3web4/privatic-history';
import { helpText, parseFlags, type Config } from './config.js';
import { resolveSpokenLanguage } from './language.js';
import { installCliLogger } from './logger.js';
import { directoryFrameSink } from './frames.js';
import {
  clearHistoryDb,
  openHistoryStore,
  printHistoryList,
} from './history.js';
import { clearSettingsDb, withStoredSettings } from './settings.js';
import { Hud } from './ui/hud.js';
import { installKeyboard } from './ui/keyboard.js';
import { createCuePlayer } from './cue.js';
import { createRemoteLayer, prepareRemote } from './remote.js';
import { paint, stripAnsi } from './terminal.js';
import { runDoctor } from './doctor.js';

const log = createLogger('main');
/** tab-cycle order and key hints come from the mode table in vision/prompts.ts */
const MODE_KEYS = MODE_ORDER.map((m) => MODES[m].key).join(' ');

async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseFlags(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\n${helpText()}\n`);
    process.exit(2);
  }
  if (parsed.config.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  // LOG_LEVEL wins over everything, including --plain: the README documents
  // `LOG_LEVEL=debug` as the way to see every model call, and --plain is what
  // every piped/example run uses, so --plain must not swallow it.
  installCliLogger(process.env.LOG_LEVEL);

  if (parsed.config.clearSettings) {
    process.stdout.write(await clearSettingsDb());
    return;
  }

  // The web page writes the chosen setup into a SQLite file; the rows replace
  // the environment defaults here, before any branch reads the config, so
  // `--doctor` checks the stored model and `--language list` lists the options
  // for the stored one. A typed flag always wins, which is why `explicit`
  // travels along.
  let cfg: Config;
  try {
    const stored = await withStoredSettings(parsed.config, parsed.explicit);
    cfg = stored.config;
    for (const note of stored.notes) {
      process.stdout.write(`${paint('yellow', `  note  ${note}`)}\n`);
    }
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\n${helpText()}\n`);
    process.exit(2);
  }

  // A mapping file that cannot be read is a bad flag, not a run: check it here
  // so every path (`--doctor`, `--once`, a live run) answers the same way.
  const remoteSetup = prepareRemote(cfg);
  if (remoteSetup.problems.length > 0) {
    process.stderr.write(`${remoteSetup.problems.join('\n')}\n`);
    process.exit(2);
  }

  if (cfg.doctor) {
    process.exit(await runDoctor(cfg));
  }
  if (cfg.listDevices) {
    const bin = await findFfmpeg();
    const devices = await listVideoDevices(bin);
    if (!devices.length) process.stdout.write('No capture devices found.\n');
    for (const d of devices) process.stdout.write(`[${d.index}] ${d.name}\n`);
    return;
  }

  if (cfg.listLanguages) {
    const voices = detectSpeechEngine()?.voices ?? [];
    printLanguages(
      languageOptions(cfg.model, voices),
      cfg.model,
      defaultLanguage(voices) ?? 'en',
    );
    return;
  }

  if (cfg.listHistory > 0) {
    process.stdout.write(await printHistoryList(cfg, cfg.listHistory));
    return;
  }

  if (cfg.clearHistory) {
    process.stdout.write(await clearHistoryDb(cfg));
    return;
  }

  const hud = new Hud(cfg.plain);
  const needFfmpeg = cfg.source === 'webcam';
  let bin: Binaries | null = null;
  if (needFfmpeg) {
    try {
      bin = await findFfmpeg();
    } catch (e) {
      process.stderr.write(`\n${(e as Error).message}\n\n`);
      process.exit(1);
    }
  }

  const vision = new OllamaVision({
    baseUrl: cfg.ollamaUrl,
    authorization: cfg.authorization || undefined,
    model: cfg.model,
    timeoutMs: cfg.llmTimeoutMs,
    temperature: 0.2,
    numPredict: 64,
    thinkingReserve: cfg.thinkingReserve,
    thinkingBudget: cfg.thinkingBudget,
    keepAlive: '5m',
  });

  const source = await buildSource(cfg, bin);
  const { language, notice } = await resolveSpokenLanguage(cfg);
  const speech = new Speech({
    enabled: cfg.speak,
    language,
    voice: cfg.voice,
    rate: cfg.speechRate,
  });
  const engine = new Engine(source, vision, engineOptions(cfg, language));

  // --- physical remote -------------------------------------------------------
  // Cues first: a press has to answer the wearer before the engine does
  // anything, and "muted" means no sound at all, confirmation included.
  const cue = createCuePlayer({ isMuted: () => speech.isMuted });
  const remote = createRemoteLayer({
    profile: remoteSetup.profile,
    logLevel: cfg.remoteLog,
    engine,
    speech,
    cue,
    print: (msg) => hud.info(msg),
    quit: () => void shutdown(),
  });

  // --- record of analysed frames -------------------------------------------
  let history: HistoryStore | null = null;
  let forwardAll: (() => Promise<void>) | null = null;
  let kept = 0;
  if (cfg.record) {
    const opened = await openHistoryStore(cfg);
    if (opened.ok) {
      history = opened.store;
      const forward = forwardAnalyses(history, (msg) => hud.fail(msg));
      forwardAll = forward.flush;
      engine.on('analysis', (record) => {
        // The forwarder writes asynchronously and says so when a write fails, so
        // this is what was sent to the record rather than what was confirmed.
        kept += 1;
        hud.recorded(record);
        forward(record);
      });
    } else {
      hud.info(`  history disabled: ${opened.reason}`);
    }
  }

  // --- HUD wiring -----------------------------------------------------------
  let lastLatency = 0;
  const paintStatus = () =>
    hud.update({
      source: source.id,
      mode: engine.mode,
      language,
      model: cfg.model,
      frames: source.latest()?.seq ?? 0,
      descriptions: engine.stats.descriptions,
      lastLatencyMs: lastLatency,
      muted: speech.isMuted,
      recorded: history ? kept : null,
    });
  engine.on('description', (d) => {
    lastLatency = d.latencyMs;
    speech.say(d.text, d.priority);
    hud.said(d);
    remote.remember(d);
  });
  engine.on('analysis', (record) => remote.analyzed(record.outcome));
  engine.on('error', (err, frameSeq) =>
    hud.fail(`frame ${frameSeq}: ${err.message}`),
  );
  engine.on('silent', (info) => hud.silent(info));
  engine.on('discarded', (info) => hud.discarded(info));
  engine.on('vision-unsupported', (model) => {
    hud.fail(`Model "${model}" cannot read images.`);
    hud.info(`  Fix:  ollama pull ${PREFERRED_MODEL}`);
    hud.info(`  or:   pnpm start -- --model <any image-capable Ollama model>`);
  });

  // --- start ---------------------------------------------------------------
  const remoteBanner: string[] = [];
  if (remoteSetup.profile || cfg.remoteLog !== 'off') {
    remoteBanner.push('');
    if (remoteSetup.profile) {
      remoteBanner.push(`  remote  ${remoteSetup.notes[0] ?? cfg.remote}`);
      for (const note of remoteSetup.notes.slice(1)) remoteBanner.push(note);
      remoteBanner.push(`  cues    ${cue.description}`);
    }
    if (cfg.remoteLog !== 'off') {
      remoteBanner.push(
        `  keys    logging (${cfg.remoteLog}) — press a button to read its code`,
      );
    }
  }
  hud.banner([
    '',
    `  ${paint('bold', 'PrivaticEye')}  ${paint('dim', 'one sentence about what the camera sees')}`,
    `  source  ${source.id}`,
    `  model   ${cfg.model} @ ${redactEndpoint(cfg.ollamaUrl) || cfg.ollamaUrl}`,
    `  speech  ${languageInfo(language).name} (${language})`,
    `  voice   ${speech.available ? `${speech.engineName}${speech.resolvedVoice ? ` · ${speech.resolvedVoice}` : ''}` : 'none'}`,
    `  mode    ${cfg.mode}`,
    `  keys    ${MODE_KEYS} mode · tab next · space now · m mute · q quit`,
    ...(history
      ? [
          '',
          `  record  ${paint('green', 'on')} — ${history.path} (camera images are stored)`,
        ]
      : [
          '',
          `  record  ${paint('dim', 'off')} — --record keeps every picture, prompt and answer`,
        ]),
    ...remoteBanner,
    ...(notice ? ['', `  ${paint('yellow', notice)}`] : []),
    '',
  ]);

  hud.info(
    cfg.source === 'webcam'
      ? 'opening camera…'
      : `starting ${cfg.source} source…`,
  );
  await source.start();
  const first = await source.waitForFirstFrame(15_000);
  if (!first) {
    hud.fail(
      'No frames arrived. Check the camera index/URL and OS camera permission.',
    );
    if (source.lastErrorMessage)
      hud.info(`  last error: ${source.lastErrorMessage}`);
    if (process.platform === 'darwin') {
      hud.info(
        '  macOS: System Settings → Privacy & Security → Camera → allow your terminal app',
      );
    }
    await source.stop();
    process.exit(1);
  }
  hud.clearLine();
  paintStatus();

  // Declared before shutdown() is reachable: `let` is in its temporal dead
  // zone until initialised, and --once calls shutdown() before this line ran.
  let statusTimer: NodeJS.Timeout | null = null;

  if (cfg.once) {
    await engine.describeNow();
    hud.clearLine();
    // Exit non-zero only when the frame could not be understood at all. A
    // model that answered "nothing here" did its job, so that counts as ok —
    // `pnpm start -- --once` composes with shell scripts and health checks.
    const s = engine.stats;
    await shutdown(s.descriptions > 0 || s.noResult > 0 ? 0 : 1);
  }

  engine.start();
  statusTimer = setInterval(paintStatus, 1000);
  if (cfg.runSeconds > 0) {
    setTimeout(() => {
      hud.info(`--duration ${cfg.runSeconds}s reached`);
      void shutdown();
    }, cfg.runSeconds * 1000).unref?.();
  }

  // --- keyboard (raw mode; ignored when piped) ------------------------------
  installKeyboard({
    engine,
    speech,
    mode: cfg.mode,
    quit: () => void shutdown(),
    remote,
  });

  async function shutdown(code = 0): Promise<void> {
    if (statusTimer) clearInterval(statusTimer);
    statusTimer = null;
    remote.close();
    cue.close();
    engine.stop();
    speech.stop();
    await source.stop();
    hud.clearLine();
    const s = engine.stats;
    const silent = s.noResult ? `, ${s.noResult} nothing-to-report` : '';
    const empty = s.empty ? `, ${s.empty} empty` : '';
    const stored = history ? await countStored(history, forwardAll) : 0;
    process.stdout.write(
      `\n  stopped — ${s.analyses} analyses, ${s.descriptions} descriptions${silent}${empty}` +
        `${history ? `, ${stored} stored` : ''}\n`,
    );
    history?.close();
    process.exit(code);
  }
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

/** Row count, once the writes already accepted have landed. */
async function countStored(
  store: HistoryStore,
  flush: (() => Promise<void>) | null,
) {
  await flush?.();
  return store.count().catch(() => 0);
}

/** Translate parsed flags into the engine's plain-data options. */
function engineOptions(cfg: Config, language: SpokenLanguage): EngineOptions {
  return {
    mode: cfg.mode,
    language,
    analyzeIntervalSec: cfg.analyzeIntervalSec,
    question: cfg.question || undefined,
    hazardCheckEvery: cfg.hazardCheckEvery,
    dedup: cfg.dedup,
    dedupWindowMs: cfg.dedupWindowMs,
    minSpeechGapMs: cfg.minSpeechGapMs,
    tashkeel: cfg.tashkeel,
    tashkeelSelection: cfg.tashkeelSelection,
    tashkeelModel: cfg.tashkeelModel,
    frameSink: cfg.saveFramesDir
      ? directoryFrameSink(cfg.saveFramesDir)
      : undefined,
  };
}

async function buildSource(
  cfg: Config,
  bin: Binaries | null,
): Promise<FrameSource> {
  const ffmpegPath = bin?.ffmpeg ?? 'ffmpeg';
  switch (cfg.source) {
    case 'demo':
      return new DemoSource({
        intervalSec: Math.max(0.5, cfg.analyzeIntervalSec),
        width: Math.min(cfg.frameWidth, 640),
      });
    case 'file':
      return new FileFrameSource({
        dir: cfg.device,
        intervalSec: Math.max(0.5, cfg.analyzeIntervalSec),
      });
    case 'webcam':
    default:
      return new WebcamSource({
        ffmpegPath,
        device: cfg.device,
        width: cfg.frameWidth,
        fps: cfg.captureFps,
      });
  }
}

/** Render `privatic --language list`: one row per supported language. */
function printLanguages(
  options: readonly LanguageOption[],
  model: string,
  preferred: SpokenLanguage,
): void {
  const head = options.map(
    (o) =>
      `  ${o.code}  ${o.name}${o.nativeName === o.name ? '' : ` \u00b7 ${o.nativeName}`}`,
  );
  const width = Math.max(...head.map((h) => stripAnsi(h).length));
  process.stdout.write('Spoken languages:\n');
  for (const [i, o] of options.entries()) {
    const notes: string[] = [];
    if (!o.voice)
      notes.push('no voice installed \u2014 docs/SPEECH-LANGUAGES.md');
    if (!o.supports) notes.push(`${model} cannot answer in ${o.name}`);
    else if (!o.known)
      notes.push(`${model} is untested here, and may answer in English`);
    if (o.code === preferred) notes.push('default here');
    const tail = notes.map((n, k) => (k === 0 ? '' : '; ') + n).join('');
    process.stdout.write(
      `${pad(head[i] ?? '', width)}  ${pad(o.voice || 'no voice', VOICE_WIDTH)}${tail ? `  ${paint('yellow', tail)}` : ''}\n`,
    );
  }
  process.stdout.write(
    `\nSwitch with --language <code> or PRIVATIC_LANGUAGE. Only the languages listed above can be spoken.\n`,
  );
}

const VOICE_WIDTH = 12;

function pad(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - stripAnsi(text).length));
}

main().catch((err) => {
  log.error((err as Error).stack ?? String(err));
  process.exit(1);
});
