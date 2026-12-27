import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pause, Play, X } from 'lucide-react';

interface VoiceRecorderBarProps {
  paused: boolean;
  transcriptPreview: string;
  onTogglePause: () => void;
  onCancel: () => void;
  rightAction?: ReactNode;
}

const BAR_COUNT = 28;

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}

/**
 * In-place animated voice recording bar with a live Web Audio waveform,
 * elapsed timer, Pause/Resume, Cancel, and Finish controls matching the composer's 44px height.
 */
export function VoiceRecorderBar({
  paused,
  transcriptPreview,
  onTogglePause,
  onCancel,
  rightAction,
}: VoiceRecorderBarProps) {
  const [elapsed, setElapsed] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // Timer ticks only while actively recording (stays steady through pauses).
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [paused]);

  // Live microphone waveform via Web Audio API with graceful gentle fallback if mic stream is blocked.
  useEffect(() => {
    let active = true;
    let rafId = 0;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    const smoothLevels = new Float32Array(BAR_COUNT).fill(0.14);

    const draw = (time: number) => {
      if (!active) return;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = canvas.clientWidth || 180;
        const cssH = canvas.clientHeight || 28;
        if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
        }
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, cssW, cssH);

          if (!pausedRef.current && analyser && freqData) {
            analyser.getByteFrequencyData(freqData);
          }

          const gap = 3;
          const barW = Math.max(2, (cssW - gap * (BAR_COUNT - 1)) / BAR_COUNT);
          const midY = cssH / 2;

          for (let i = 0; i < BAR_COUNT; i++) {
            let target = 0.12;
            if (!pausedRef.current) {
              if (analyser && freqData) {
                const binIdx = Math.min(
                  freqData.length - 1,
                  Math.floor((i / BAR_COUNT) * freqData.length * 0.65),
                );
                const raw = freqData[binIdx] / 255;
                target = Math.max(0.14, Math.min(1, raw * 1.25));
              } else {
                // Soft organic fallback ripple when only SpeechRecognition is available.
                const wave =
                  Math.sin(time * 0.008 + i * 0.55) * 0.25 +
                  Math.cos(time * 0.013 - i * 0.32) * 0.15;
                target = Math.max(0.15, Math.min(0.85, 0.38 + wave));
              }
            }
            smoothLevels[i] += (target - smoothLevels[i]) * (pausedRef.current ? 0.12 : 0.3);

            const barH = Math.max(3, smoothLevels[i] * (cssH - 4));
            const x = i * (barW + gap);
            const y = midY - barH / 2;

            ctx.fillStyle = pausedRef.current ? 'rgba(94, 42, 132, 0.32)' : '#5E2A84';
            ctx.beginPath();
            ctx.roundRect(x, y, barW, barH, barW / 2);
            ctx.fill();
          }
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };

    (async () => {
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
          });
          if (!active) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const AudioCtor =
            window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
          if (AudioCtor) {
            audioCtx = new AudioCtor();
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 128;
            analyser.smoothingTimeConstant = 0.72;
            const source = audioCtx.createMediaStreamSource(stream);
            source.connect(analyser);
            freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          }
        } catch {
          // Fallback ripple keeps UI responsive if mic stream cannot be opened separately.
        }
      }
    })();

    rafId = window.requestAnimationFrame(draw);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      if (audioCtx && audioCtx.state !== 'closed') {
        void audioCtx.close();
      }
    };
  }, []);

  return (
    <div className="animate-recording-bar-in flex h-8 w-full min-w-0 items-center gap-1.5 md:h-9 md:gap-2">
      {/* Live waveform slot */}
      <div
        role="status"
        aria-live="polite"
        title={transcriptPreview || (paused ? 'Paused' : 'Listening…')}
        className="flex min-w-0 flex-1 items-center gap-2 pl-1"
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full transition-colors ${
              paused ? 'bg-amber-500' : 'animate-pulse bg-rose-600'
            }`}
          />
          <span className="font-mono text-xs font-semibold tabular-nums text-plum">
            {formatElapsed(elapsed)}
          </span>
        </div>

        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="h-6 min-w-[40px] flex-1"
        />

        <span className="hidden max-w-[160px] truncate text-xs text-plum/60 sm:inline">
          {transcriptPreview.trim()}
        </span>
      </div>

      {/* Inline controls: Cancel + Pause/Resume + primary action */}
      <div
        role="group"
        aria-label="Recording controls"
        className="inline-flex shrink-0 items-center gap-0.5 md:gap-1"
      >
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel recording"
          title="Cancel recording"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-plum/70 outline-none transition hover:bg-rose-50 hover:text-rose-800 focus:outline-none focus-visible:outline-none focus-visible:ring-0 active:scale-95 md:h-9 md:w-9"
        >
          <X className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onTogglePause}
          aria-label={paused ? 'Resume recording' : 'Pause recording'}
          title={paused ? 'Resume recording' : 'Pause recording'}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-full outline-none transition focus:outline-none focus-visible:outline-none focus-visible:ring-0 active:scale-95 md:h-9 md:w-9 ${
            paused
              ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
              : 'text-royal hover:bg-lavender/15'
          }`}
        >
          {paused ? <Play className="h-4 w-4 fill-current" /> : <Pause className="h-4 w-4" />}
        </button>
      </div>

      {rightAction}
    </div>
  );
}
