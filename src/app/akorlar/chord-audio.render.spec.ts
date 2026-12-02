import * as Tone from 'tone';
import { TonePluckGuitar, pluckEvents } from './chord-audio';
import { findChord } from './chord-library';

/**
 * Renders the real synthesized guitar offline (nothing reaches the speakers) to check that a full
 * strum is clearly audible, does not clip, and rings out.
 */
describe('TonePluckGuitar (offline render)', () => {
  async function render(id: string, seconds: number): Promise<Float32Array> {
    const buffer = await Tone.Offline(() => {
      const guitar = new TonePluckGuitar();
      for (const e of pluckEvents(findChord(id)!.voicings[0], 'strum')) {
        guitar.pluck(e.string, e.midi, 0.05 + e.offset);
      }
    }, seconds);
    return buffer.getChannelData(0);
  }

  const peak = (data: Float32Array, from = 0, to = data.length) => {
    let max = 0;
    for (let i = from; i < to; i++) {
      max = Math.max(max, Math.abs(data[i]));
    }
    return max;
  };

  it('a six-string G strum is audible and does not clip', async () => {
    const data = await render('G', 2);
    const p = peak(data);
    expect(p).toBeGreaterThan(0.05);
    expect(p).toBeLessThan(1);
  });

  it('the strum fades out instead of ringing forever', async () => {
    const data = await render('E', 4);
    const rate = data.length / 4;
    const start = peak(data, 0, Math.round(rate * 0.5));
    const end = peak(data, Math.round(rate * 3.5));
    expect(end).toBeLessThan(start * 0.5);
  });

  it('sounds at the voicing pitch: a low E strum has its energy near E2 (82 Hz)', async () => {
    // single low E string, open
    const buffer = await Tone.Offline(() => {
      new TonePluckGuitar().pluck(0, 40, 0.01);
    }, 1);
    const data = buffer.getChannelData(0);
    const rate = buffer.sampleRate;
    // autocorrelation over 60-400 Hz on a steady part of the note
    const from = Math.round(rate * 0.2);
    const n = Math.round(rate * 0.3);
    let bestLag = 0;
    let best = -Infinity;
    for (
      let lag = Math.round(rate / 400);
      lag <= Math.round(rate / 60);
      lag++
    ) {
      let sum = 0;
      for (let i = from; i < from + n; i++) {
        sum += data[i] * data[i + lag];
      }
      if (sum > best) {
        best = sum;
        bestLag = lag;
      }
    }
    const hz = rate / bestLag;
    expect(hz).toBeGreaterThan(78);
    expect(hz).toBeLessThan(87);
  });
});
