/**
 * Medidor de nível de áudio (RMS/peak) para diagnóstico de microfone e saída.
 * Usa Web Audio; em ambiente sem AudioContext (testes/jsdom) devolve null.
 */

export interface LevelSample {
  /** Volume médio (0..1). */
  rms: number;
  /** Pico absoluto (0..1). */
  peak: number;
}

export interface LevelMeter {
  read: () => LevelSample;
  dispose: () => void;
}

type AudioContextCtor = typeof AudioContext;

export function createLevelMeter(stream: MediaStream | null | undefined): LevelMeter | null {
  if (!stream || typeof window === 'undefined') {
    return null;
  }

  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;

  if (!Ctor) {
    return null;
  }

  try {
    const context = new Ctor();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);

    const buffer = new Float32Array(analyser.fftSize);

    return {
      read(): LevelSample {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        let peak = 0;
        for (let index = 0; index < buffer.length; index += 1) {
          const value = buffer[index];
          sum += value * value;
          const absolute = Math.abs(value);
          if (absolute > peak) peak = absolute;
        }
        return { rms: Math.sqrt(sum / buffer.length), peak };
      },
      dispose(): void {
        try {
          source.disconnect();
          analyser.disconnect();
          void context.close();
        } catch {
          /* ignore */
        }
      },
    };
  } catch {
    return null;
  }
}

/** Acumula amostras de nível entre dois instantes (ex.: uma fala). */
export class LevelWindow {
  private sum = 0;
  private count = 0;
  private peak = 0;

  public push(sample: LevelSample): void {
    this.sum += sample.rms;
    this.count += 1;
    if (sample.peak > this.peak) this.peak = sample.peak;
  }

  public reset(): void {
    this.sum = 0;
    this.count = 0;
    this.peak = 0;
  }

  public summary(): { avg: number; peak: number } {
    return {
      avg: this.count === 0 ? 0 : Number((this.sum / this.count).toFixed(4)),
      peak: Number(this.peak.toFixed(4)),
    };
  }
}

export function roundLevel(value: number): number {
  return Number(value.toFixed(4));
}
