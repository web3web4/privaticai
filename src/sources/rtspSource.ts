/**
 * IP camera source for V720 / Naxclow-class cameras.
 *
 * These cameras normally speak one of:
 *   1. RTSP            rtsp://user:pass@host:554/...
 *   2. HTTP MJPEG      http://host:8080/videofeed or /mjpeg/1
 *   3. HTTP snapshot   http://host/snapshot.jpg   (polled — see SnapshotSource)
 *
 * IMPORTANT — cloud-only cameras: Naxclow/V720 units are frequently bound to
 * the Tuya/"Smart Life" cloud and expose no LAN port until you enable the local
 * stream (in-app: Settings → Local Stream / LAN / RTSP). Everything here assumes
 * you got a URL out of that step; swapping in the official Tuya cloud API later
 * only means replacing this class.
 */
import { redactUrl } from './ffmpeg.js';
import { FfmpegStreamSource, type FfmpegStreamOptions } from './ffmpegStreamSource.js';

export interface RtspOptions extends Omit<FfmpegStreamOptions, 'inputArgs' | 'label'> {
  url: string;
  /** TCP avoids RTSP-over-UDP packet loss on Wi-Fi cameras. */
  transport?: 'tcp' | 'udp';
  /** Cut ffmpeg's connect timeout so a dead camera fails fast, not silently. */
  timeoutMs?: number;
}

export class RtspSource extends FfmpegStreamSource {
  readonly id: string;

  constructor(opts: RtspOptions) {
    super(opts);
    this.id = `rtsp:${redactUrl(opts.url)}`;
  }

  protected inputArgs(): string[] {
    const o = this.opts as RtspOptions;
    return [
      '-rtsp_transport',
      o.transport ?? (process.env.RTSP_TRANSPORT === 'udp' ? 'udp' : 'tcp'),
      // ffmpeg uses -stimeout/timeout in µs (name changed across versions).
      '-rw_timeout',
      String((o.timeoutMs ?? 8000) * 1000),
      '-i',
      o.url,
    ];
  }
}
