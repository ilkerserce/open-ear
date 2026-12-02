import { GuitarSynth } from '../chord-audio';

/** Records what would be played (tests only). */
export class FakeGuitarSynth implements GuitarSynth {
  plucks: Array<{ string: number; midi: number; time: number }> = [];
  started = 0;
  stopped = 0;
  disposed = 0;
  time = 10;

  start(): Promise<void> {
    this.started++;
    return Promise.resolve();
  }

  now(): number {
    return this.time;
  }

  pluck(string: number, midi: number, time: number): void {
    this.plucks.push({ string, midi, time });
  }

  stop(): void {
    this.stopped++;
  }

  dispose(): void {
    this.disposed++;
  }
}
