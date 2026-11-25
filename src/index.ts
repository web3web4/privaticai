#!/usr/bin/env node
/**
 * blind-cam — local-LLM assistive vision POC.
 *
 *   camera/frames  ->  FrameSource  ->  Engine  ->  Ollama VLM
 *                                              \-->  HUD + text-to-speech
 *
 * Everything is built around two small contracts (src/types.ts) so the same
 * brain can be reused on Windows/Linux unchanged and later inside a mobile
 * shell (React Native) where the Frame comes from the phone camera and the
 * HUD is a React screen instead of a terminal.
 */
import { loadConfig, helpText } from './config.js';
import { setLogLevel, createLogger, type Level } from './logger.js';
import type { FrameSource } from './types.js';
import { findFfmpeg, listVideoDevices, type Binaries } from './sources/ffmpeg.js';
import { embedCredentials } from './sources/credentials.js';
import { WebcamSource } from './sources/webcamSource.js';
import { RtspSource } from './sources/rtspSource.js';
import { SnapshotSource } from './sources/snapshotSource.js';
import { FileFrameSource } from './sources/fileSource.js';
import { DemoSource } from './sources/demoSource.js';
import { OllamaVision, PREFERRED_MODEL } from './vision/ollama.js';
import { MODE_ORDER, MODES } from './vision/prompts.js';
import { Engine } from './pipeline/engine.js';
import { Speech } from './audio/speech.js';
import { Hud } from './ui/hud.js';
import { installKeyboard } from './ui/keyboard.js';
import { paint } from './terminal.js';
import { runDoctor } from './tools/doctor.js';

const log = createLogger('main');
/** tab-cycle order and key hints come from the mode table in vision/prompts.ts */
const MODE_KEYS = MODE_ORDER.map((m) => MODES[m].key).join(' ');

async function main(): Promise<void> {
  let cfg;
  try {
    cfg = loadConfig(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\n${helpText()}\n`);
    process.exit(2);
  }
  if (cfg.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  // LOG_LEVEL wins over everything, including --plain: the README documents
  // `LOG_LEVEL=debug` as the way to see every model call, and --plain is what
  // every piped/example run uses, so --plain must not swallow it.
  const lvl = (process.env.LOG_LEVEL ?? 'info').toLowerCase();
  setLogLevel(['debug', 'info', 'warn', 'error'].includes(lvl) ? (lvl as Level) : 'info');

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

  const hud = new Hud(cfg.plain);
  const needFfmpeg = cfg.source === 'webcam' || cfg.source === 'rtsp';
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
    model: cfg.model,
    timeoutMs: cfg.llmTimeoutMs,
    temperature: 0.2,
    numPredict: 64,
    thinkingReserve: cfg.thinkingReserve,
    thinkingBudget: cfg.thinkingBudget,
    keepAlive: '5m',
  });

  const source = await buildSource(cfg, bin);
  const speech = new Speech({ enabled: cfg.speak, voice: cfg.voice, rate: cfg.speechRate });
  const engine = new Engine(source, vision, cfg);

  // --- HUD wiring -----------------------------------------------------------
  let lastLatency = 0;
  const paintStatus = () =>
    hud.update({
      source: source.id,
      mode: engine.mode,
      model: cfg.model,
      frames: source.latest()?.seq ?? 0,
      descriptions: engine.stats.descriptions,
      lastLatencyMs: lastLatency,
      muted: speech.isMuted,
    });
  engine.on('description', (d) => {
    lastLatency = d.latencyMs;
    speech.say(d.text, d.priority);
    hud.said(d);
  });
  engine.on('error', (err, frameSeq) => hud.fail(`frame ${frameSeq}: ${err.message}`));
  engine.on('silent', (info) => hud.silent(info));
  engine.on('vision-unsupported', (model) => {
    hud.fail(`Model "${model}" cannot read images.`);
    hud.info(`  Fix:  ollama pull ${PREFERRED_MODEL}`);
    hud.info(`  or:   npm start -- --model <any image-capable Ollama model>`);
  });

  // --- start ---------------------------------------------------------------
  hud.banner([
    '',
    `  ${paint('bold', 'blind-cam')}  assistive vision POC`,
    `  source  ${source.id}`,
    `  model   ${cfg.model} @ ${cfg.ollamaUrl}`,
    `  voice   ${speech.available ? `${speech.engineName}${cfg.voice ? ` (${cfg.voice})` : ''}` : 'none'}`,
    `  mode    ${cfg.mode} — keys: ${MODE_KEYS} switch · tab next · m mute · space analyse now · q quit`,
    '',
  ]);

  hud.info(cfg.source === 'webcam' ? 'opening camera…' : `starting ${cfg.source} source…`);
  await source.start();
  const first = await source.waitForFirstFrame(15_000);
  if (!first) {
    hud.fail('No frames arrived. Check the camera index/URL and OS camera permission.');
    if (source.lastErrorMessage) hud.info(`  last error: ${source.lastErrorMessage}`);
    if (process.platform === 'darwin') {
      hud.info('  macOS: System Settings → Privacy & Security → Camera → allow your terminal app');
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
    // `npm start -- --once` composes with shell scripts and health checks.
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
  installKeyboard({ engine, speech, mode: cfg.mode, quit: () => void shutdown() });

  async function shutdown(code = 0): Promise<void> {
    if (statusTimer) clearInterval(statusTimer);
    statusTimer = null;
    engine.stop();
    speech.stop();
    await source.stop();
    hud.clearLine();
    const s = engine.stats;
    const silent = s.noResult ? `, ${s.noResult} nothing-to-report` : '';
    const empty = s.empty ? `, ${s.empty} empty` : '';
    process.stdout.write(
      `\n  stopped — ${s.analyses} analyses, ${s.descriptions} descriptions${silent}${empty}\n`,
    );
    process.exit(code);
  }
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

async function buildSource(cfg: ReturnType<typeof loadConfig>, bin: Binaries | null): Promise<FrameSource> {
  const ffmpegPath = bin?.ffmpeg ?? 'ffmpeg';
  switch (cfg.source) {
    case 'demo':
      return new DemoSource({ intervalSec: Math.max(0.5, cfg.analyzeIntervalSec), width: Math.min(cfg.frameWidth, 640) });
    case 'file':
      return new FileFrameSource({ dir: cfg.device, intervalSec: Math.max(0.5, cfg.analyzeIntervalSec) });
    case 'snapshot':
      // SnapshotSource splits credentials out of the URL itself: fetch()
      // rejects a URL that carries them.
      return new SnapshotSource({
        url: cfg.device,
        intervalSec: Math.max(1, cfg.analyzeIntervalSec),
        width: cfg.frameWidth,
        username: cfg.username || undefined,
        password: cfg.password || undefined,
      });
    case 'rtsp':
      return new RtspSource({
        ffmpegPath,
        url: embedCredentials(cfg.device, cfg.username, cfg.password),
        width: cfg.frameWidth,
        fps: cfg.captureFps,
      });
    case 'webcam':
    default:
      return new WebcamSource({ ffmpegPath, device: cfg.device, width: cfg.frameWidth, fps: cfg.captureFps });
  }
}

main().catch((err) => {
  log.error((err as Error).stack ?? String(err));
  process.exit(1);
});
