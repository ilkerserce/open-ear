import {
  NOTE_RELEASE_SECONDS,
  UNREPORTED_OUTPUT_LATENCY_SECONDS,
  secondsUntilNoteIsSilent,
} from './player.service';

describe("secondsUntilNoteIsSilent (how long the app's own note may reach the microphone)", () => {
  it('note start (from now) + duration + release + the reported output latency', () => {
    expect(
      secondsUntilNoteIsSilent(10.1, 1.5, {
        currentTime: 10,
        outputLatency: 0.04,
        baseLatency: 0.01,
      }),
    ).toBeCloseTo(0.1 + 1.5 + NOTE_RELEASE_SECONDS + 0.04, 6);
  });

  it('falls back to the base latency when the output latency is reported as 0', () => {
    expect(
      secondsUntilNoteIsSilent(10, 1, {
        currentTime: 10,
        outputLatency: 0,
        baseLatency: 0.02,
      }),
    ).toBeCloseTo(1 + NOTE_RELEASE_SECONDS + 0.02, 6);
  });

  it('adds a fixed margin when the browser does not report the output latency (iOS Safari)', () => {
    expect(UNREPORTED_OUTPUT_LATENCY_SECONDS).toBeGreaterThanOrEqual(0.2);
    expect(
      secondsUntilNoteIsSilent(10, 1, { currentTime: 10, baseLatency: 0.01 }),
    ).toBeCloseTo(
      1 + NOTE_RELEASE_SECONDS + 0.01 + UNREPORTED_OUTPUT_LATENCY_SECONDS,
      6,
    );
    expect(secondsUntilNoteIsSilent(10, 1, { currentTime: 10 })).toBeCloseTo(
      1 + NOTE_RELEASE_SECONDS + UNREPORTED_OUTPUT_LATENCY_SECONDS,
      6,
    );
  });
});
