/**
 * Local webcam source (FaceTime camera, USB webcams) built on ffmpeg.
 *
 * macOS note: `-pixel_format uyvy422` and `-framerate` must be pinned, or
 * avfoundation negotiates a mode it cannot open and every grab fails with
 * "Input/output error". `-video_size` is only sent when a probe proves the
 * device offers that size — Mac built-in cameras reject arbitrary sizes and
 * ffmpeg exits immediately ("... is not supported by the device").
 */
import {
  pickCaptureMode,
  platformCaptureFormat,
  probeCaptureModes,
  type CaptureMode,
} from './ffmpeg.js';
import {
  FfmpegStreamSource,
  type FfmpegStreamOptions,
} from './ffmpegStreamSource.js';

export interface WebcamOptions extends Omit<
  FfmpegStreamOptions,
  'inputArgs' | 'label'
> {
  /**
   * OS device id:
   * - macOS: avfoundation index (`"0"`) or exact device name
   * - Linux: video4linux index (`"0"` → `/dev/video0`) or a `/dev/videoN` path
   * - Windows: dshow index or device name
   */
  device: string;
  /** Desired capture height; when omitted a mode is chosen from the probe. */
  height?: number;
}

export class WebcamSource extends FfmpegStreamSource {
  readonly id: string;
  private mode: CaptureMode | null = null;
  /** True once we have fallen back to ffmpeg's own defaults. */
  private unpinned = false;

  constructor(private readonly cam: WebcamOptions) {
    super(cam);
    this.id = `${platformCaptureFormat()}:${cam.device}`;
  }

  /** Device reference in the syntax ffmpeg expects per-OS. */
  private get input(): string {
    const d = this.cam.device;
    if (process.platform === 'darwin') {
      // `:none` selects no audio device, so the camera needs no microphone
      // permission and ffmpeg never blocks waiting for one.
      return `${d}:none`;
    }
    if (process.platform === 'linux')
      return d.startsWith('/dev/') ? d : `/dev/video${d}`;
    return d;
  }

  protected inputArgs(): string[] {
    // Mac built-ins accept only their native rate (usually 30) even though the
    // mode table claims a range, so ask for what the probe reported and drop
    // to the requested fps with the output filter below.
    const fps = String(this.mode?.maxFps ?? this.opts.fps);
    const size = this.mode
      ? ['-video_size', `${this.mode.width}x${this.mode.height}`]
      : [];
    if (process.platform === 'darwin') {
      return [
        '-f',
        'avfoundation',
        '-framerate',
        fps,
        '-pixel_format',
        'uyvy422',
        ...size,
        '-i',
        this.input,
      ];
    }
    if (process.platform === 'linux') {
      return [
        '-f',
        'v4l2',
        '-framerate',
        fps,
        '-input_format',
        'mjpeg',
        ...size,
        '-i',
        this.input,
      ];
    }
    return ['-f', 'dshow', '-framerate', fps, '-i', `video=${this.cam.device}`];
  }

  /**
   * Deliver at most `--fps` frames/s to the parser even though the device is
   * captured faster (see `inputArgs`).
   */
  protected override videoFilter(): string {
    const scale = `scale='min(${this.opts.width},iw)':-2`;
    return this.mode && this.mode.maxFps > this.opts.fps
      ? `fps=${this.opts.fps},${scale}`
      : scale;
  }

  /**
   * Ask the device which sizes it supports and pick one that covers
   * `--width`; the base class downscales the output anyway.
   */
  private async resolveMode(): Promise<void> {
    if (process.platform === 'win32') return; // dshow prints no usable mode table
    const modes = await probeCaptureModes(this.opts.ffmpegPath, this.input, {
      format: platformCaptureFormat(),
      pixelFormat: process.platform === 'darwin' ? 'uyvy422' : undefined,
      fps: this.opts.fps,
    });
    this.log.debug(
      `device modes: ${modes.map((m) => `${m.width}x${m.height}@${m.maxFps}`).join(', ') || 'unknown'}`,
    );
    if (modes.length === 0) return; // unknown capabilities → let ffmpeg use device defaults
    const mode = pickCaptureMode(modes, this.opts.width, this.cam.height);
    if (!mode) return;
    this.mode = mode;
    if (mode.width < this.opts.width) {
      this.log.info(
        `camera tops out at ${mode.width}x${mode.height}; frames stay at that size`,
      );
    }
  }

  override async start(): Promise<void> {
    await this.resolveMode();
    try {
      await super.start();
    } catch (e) {
      if (this.unpinned || !this.mode) throw e;
      const { width, height } = this.mode;
      this.unpinned = true;
      this.mode = null;
      this.log.warn(
        `capture at ${width}x${height} failed (${(e as Error).message}); retrying with ffmpeg's device defaults`,
      );
      await super.start();
    }
  }
}
