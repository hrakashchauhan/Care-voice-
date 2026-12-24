import { voiceAudio } from "./audio";

export interface AvatarFrame {
  amplitude: number;
  speaking: boolean;
}

export interface AvatarTransport {
  connect(onFrame: (frame: AvatarFrame) => void): () => void;
  dispose(): void;
}

export class LocalAnalyserAvatarTransport implements AvatarTransport {
  private unsubscribe: (() => void) | null = null;

  connect(onFrame: (frame: AvatarFrame) => void): () => void {
    this.dispose();
    this.unsubscribe = voiceAudio.subscribeAmplitude((amplitude) => {
      onFrame({ amplitude, speaking: amplitude >= 0.04 });
    });
    return () => this.dispose();
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}

export function createAvatarTransport(): AvatarTransport {
  return new LocalAnalyserAvatarTransport();
}
