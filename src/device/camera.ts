export type CameraState = 'off' | 'starting' | 'on' | 'error';

interface ExtendedCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  zoom?: { min: number; max: number };
  focusMode?: string[];
}

const CAMERA_KEY = 'spiele-erfassung.camera';
// 4:3 nutzt den Sensor breiter als 16:9; hochkant passt ein Cover so aus kürzerem Abstand ins Bild.
const SIZE = { width: { ideal: 1920 }, height: { ideal: 1440 } };

export class Camera {
  state: CameraState = 'off';
  error: string | null = null;
  torchOn = false;
  zoom = 1;
  private stream: MediaStream | null = null;
  private generation = 0;
  private wanted = false;
  private backCameras: string[] = [];
  private lastTime = -1;
  private stalls = 0;

  constructor(
    readonly video: HTMLVideoElement,
    private readonly onChange: () => void,
    private readonly onProblem: (what: string, error: unknown) => void,
  ) {
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    setInterval(() => this.watch(), 1500);
  }

  private get track(): MediaStreamTrack | null {
    return this.stream?.getVideoTracks()[0] ?? null;
  }

  private get capabilities(): ExtendedCapabilities {
    try {
      return (this.track?.getCapabilities?.() ?? {}) as ExtendedCapabilities;
    } catch {
      return {};
    }
  }

  get ready(): boolean {
    return this.state === 'on' && this.video.videoWidth > 0 && this.video.readyState >= 2;
  }

  get resolution(): string | null {
    return this.video.videoWidth ? `${this.video.videoWidth}x${this.video.videoHeight}` : null;
  }

  get canTorch(): boolean {
    return this.capabilities.torch === true;
  }

  get zoomRange(): { min: number; max: number } | null {
    const range = this.capabilities.zoom;
    return range && range.max > range.min ? range : null;
  }

  get canSwitch(): boolean {
    return this.backCameras.length > 1;
  }

  private async open(): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera nicht verfügbar (HTTPS nötig)');
    const saved = localStorage.getItem(CAMERA_KEY);
    const attempts: MediaTrackConstraints[] = [
      ...(saved ? [{ ...SIZE, deviceId: { exact: saved } }] : []),
      { ...SIZE, facingMode: { exact: 'environment' } },
      { ...SIZE, facingMode: 'environment' },
    ];
    let failure: unknown;
    for (const video of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia({ video, audio: false });
      } catch (error) {
        failure = error;
        if ((error as Error).name === 'NotAllowedError') break;
      }
    }
    throw failure;
  }

  async start(): Promise<void> {
    this.wanted = true;
    if (this.state === 'on' || this.state === 'starting') return;
    const generation = ++this.generation;
    this.setState('starting');
    try {
      const stream = await this.open();
      if (generation !== this.generation) return stopTracks(stream);
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play().catch((error) => this.onProblem('video.play', error));
      if (generation !== this.generation) return;
      this.track?.addEventListener('ended', () => {
        if (generation === this.generation) void this.restart();
      });
      this.lastTime = -1;
      this.stalls = 0;
      this.setState('on');
      await this.tune();
      await this.findCameras();
    } catch (error) {
      if (generation !== this.generation) return;
      const { name, message } = error as Error;
      this.error =
        name === 'NotAllowedError'
          ? 'Kamerazugriff verweigert. Bitte in den Browser-Einstellungen erlauben.'
          : `Kamera-Fehler: ${message || name}`;
      this.onProblem('camera-start', error);
      this.setState('error');
    }
  }

  stop(): void {
    this.wanted = false;
    this.release();
  }

  async restart(): Promise<void> {
    this.release();
    if (!document.hidden) await this.start();
  }

  private release(): void {
    this.generation++;
    if (this.stream) stopTracks(this.stream);
    this.stream = null;
    this.video.srcObject = null;
    this.setState('off');
  }

  private setState(state: CameraState): void {
    this.state = state;
    if (state !== 'error') this.error = null;
    this.onChange();
  }

  /** Erkennt eingefrorene Streams, wie sie nach Sperre oder App-Wechsel vorkommen. */
  private watch(): void {
    if (!this.wanted || document.hidden || this.state !== 'on') return;
    if (this.track?.readyState !== 'live') return void this.restart();
    if (this.video.paused) void this.video.play().catch(() => {});
    this.stalls = this.video.currentTime === this.lastTime ? this.stalls + 1 : 0;
    this.lastTime = this.video.currentTime;
    if (this.stalls >= 3) {
      this.onProblem('camera-stall', new Error('Videobild eingefroren'));
      void this.restart();
    }
  }

  private async apply(setting: Record<string, unknown>): Promise<boolean> {
    try {
      await this.track?.applyConstraints({ advanced: [setting as MediaTrackConstraintSet] });
      return true;
    } catch (error) {
      this.onProblem(`applyConstraints ${Object.keys(setting).join()}`, error);
      return false;
    }
  }

  /** Autofokus sowie zuvor gewählte Lampe und Zoom (wieder) anwenden. */
  private async tune(): Promise<void> {
    if (this.capabilities.focusMode?.includes('continuous')) await this.apply({ focusMode: 'continuous' });
    if (this.torchOn && this.canTorch) await this.apply({ torch: true });
    if (this.zoom !== 1 && this.zoomRange) await this.apply({ zoom: this.zoom });
    this.onChange();
  }

  private async findCameras(): Promise<void> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.backCameras = devices
        .filter((d) => d.kind === 'videoinput' && d.deviceId && !/front|vorder|selfie|facetime/i.test(d.label))
        .map((d) => d.deviceId);
      this.onChange();
    } catch (error) {
      this.onProblem('enumerateDevices', error);
    }
  }

  async toggleTorch(): Promise<void> {
    if (await this.apply({ torch: !this.torchOn })) this.torchOn = !this.torchOn;
    this.onChange();
  }

  async cycleZoom(): Promise<void> {
    const range = this.zoomRange;
    if (!range) return;
    // Bietet die Kamera Weitwinkel (< 1×), gehört er mit zur Auswahl.
    const steps = [...(range.min < 1 ? [range.min] : []), 1, 1.5, 2, 3].filter((z) => z <= range.max);
    const next = steps.find((z) => z > this.zoom) ?? steps[0]!;
    if (await this.apply({ zoom: next })) this.zoom = next;
    this.onChange();
  }

  async switchCamera(): Promise<void> {
    const current = this.track?.getSettings().deviceId ?? '';
    const next = this.backCameras[(this.backCameras.indexOf(current) + 1) % this.backCameras.length];
    if (!next) return;
    localStorage.setItem(CAMERA_KEY, next);
    this.zoom = 1;
    this.torchOn = false;
    await this.restart();
  }

  /** Kopiert das aktuelle Videobild in voller Auflösung auf das Canvas. */
  grab(canvas: HTMLCanvasElement): boolean {
    if (!this.ready) return false;
    const { videoWidth, videoHeight } = this.video;
    if (canvas.width !== videoWidth || canvas.height !== videoHeight) {
      canvas.width = videoWidth;
      canvas.height = videoHeight;
    }
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(this.video, 0, 0);
    return true;
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch (error) {
      console.warn('Stoppen der Kamera fehlgeschlagen', error);
    }
  }
}
