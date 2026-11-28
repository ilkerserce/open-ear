// Karma configuration file, see link for more information
// https://karma-runner.github.io/1.0/config/configuration-file.html

const fs = require("fs");
const os = require("os");
const path = require("path");
const chromeLauncher = require("karma-chrome-launcher");

/**
 * Akort (tuner) tests run the real Web Audio pipeline, which needs a running AudioContext.
 * Headless Chrome keeps AudioContexts suspended until a user gesture, so every Chrome launcher
 * gets the autoplay flag (it only affects media autoplay, nothing else).
 * With autoplay allowed, test runs would play the piano out loud, so every launcher is also muted:
 * --mute-audio only silences the output device; Web Audio processing, analysers and the fake
 * microphone keep working.
 */
const MUTE_FLAG = "--mute-audio";
const AUDIO_FLAGS = ["--autoplay-policy=no-user-gesture-required", MUTE_FLAG];

function withExtraFlags(BaseLauncher, extraFlags) {
  function Launcher(baseBrowserDecorator, args) {
    BaseLauncher.call(this, baseBrowserDecorator, {
      ...args,
      flags: [...((args && args.flags) || []), ...extraFlags],
    });
  }
  Launcher.prototype = BaseLauncher.prototype;
  Launcher.$inject = BaseLauncher.$inject;
  return Launcher;
}

const chromeLauncherWithAudio = {};
for (const [token, definition] of Object.entries(chromeLauncher)) {
  if (token.startsWith("launcher:")) {
    const [kind, Launcher] = definition;
    chromeLauncherWithAudio[token] = [
      kind,
      withExtraFlags(Launcher, AUDIO_FLAGS),
    ];
  }
}

/**
 * Optional end-to-end microphone test (src/app/services/pitch/pitch-detection.fake-mic.spec.ts):
 *   ng test --browsers=ChromeHeadlessFakeMic --watch=false
 * Chrome's fake capture device plays a generated WAV (A3 = 220 Hz with harmonics) into
 * getUserMedia, and the permission prompt is auto-accepted. Never touches a real microphone.
 */
const fakeMicRequested = process.argv.some((arg) =>
  arg.includes("ChromeHeadlessFakeMic"),
);
const fakeMicWav = path.join(os.tmpdir(), "open-ear-akort-fake-mic-a3.wav");
if (fakeMicRequested) {
  writeToneWav(fakeMicWav, 220, 48000, 6);
}

/**
 * Optional end-to-end test of the "Söyle" judge (src/app/services/pitch/sing.fake-mic.spec.ts):
 *   ng test --browsers=ChromeHeadlessSoyleMic --watch=false
 * The fake microphone plays (in a loop) a piano-like A3 that fades out, a pause, then a sung-like
 * A2 (another octave, with vibrato and breath noise), then a pause.
 */
const soyleMicRequested = process.argv.some((arg) =>
  arg.includes("ChromeHeadlessSoyleMic"),
);
const soyleMicWav = path.join(os.tmpdir(), "open-ear-soyle-fake-mic.wav");
if (soyleMicRequested) {
  writeSoyleWav(soyleMicWav);
}

function writeSoyleWav(file) {
  const sampleRate = 48000;
  const seconds = 7;
  const n = sampleRate * seconds;
  const samples = new Float64Array(n);
  let seed = 12345;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  // 0.5–2.0 s: piano-like A3 (decaying harmonics), 2.0–3.0 s: its release (fades out)
  const pianoStart = 0.5;
  const pianoAmplitudes = [0.6, 0.5, 0.3, 0.2, 0.12, 0.08];
  for (let i = Math.round(pianoStart * sampleRate); i < 3 * sampleRate; i++) {
    const t = i / sampleRate - pianoStart;
    let v = 0;
    pianoAmplitudes.forEach((a, k) => {
      v +=
        a *
        Math.exp(-t * (0.8 + 0.4 * k)) *
        Math.sin(2 * Math.PI * 220 * (k + 1) * t);
    });
    const attack = Math.min(1, t / 0.005);
    const release = t < 1.5 ? 1 : Math.pow(10, (-3 * (t - 1.5)) / 1); // −60 dB in 1 s
    samples[i] = 0.5 * v * attack * release;
  }
  // 3.8–5.8 s: sung-like A2 (110 Hz), ±30 cents vibrato at 5.5 Hz, breath noise
  const voiceStart = 3.8;
  const voiceSeconds = 2;
  const voiceAmplitudes = [0.8, 1, 0.75, 0.55, 0.35, 0.25, 0.18, 0.12];
  let phase = 0;
  for (
    let i = Math.round(voiceStart * sampleRate);
    i < (voiceStart + voiceSeconds) * sampleRate;
    i++
  ) {
    const t = i / sampleRate - voiceStart;
    const cents = 30 * Math.sin(2 * Math.PI * 5.5 * t);
    phase += (2 * Math.PI * 110 * Math.pow(2, cents / 1200)) / sampleRate;
    let v = 0;
    voiceAmplitudes.forEach((a, k) => {
      v += a * Math.sin((k + 1) * phase);
    });
    const envelope = Math.min(1, t / 0.06, (voiceSeconds - t) / 0.06);
    samples[i] = envelope * (0.06 * v + 0.01 * (random() - 0.5));
  }
  // a quiet room everywhere
  for (let i = 0; i < n; i++) {
    samples[i] += 0.002 * (random() - 0.5);
  }
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  writeWav(file, data, sampleRate);
}

function writeWav(file, data, sampleRate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

function writeToneWav(file, frequency, sampleRate, seconds) {
  const n = sampleRate * seconds;
  const data = Buffer.alloc(n * 2);
  const amplitudes = [0.5, 0.8, 0.4, 0.2, 0.1];
  for (let i = 0; i < n; i++) {
    let v = 0;
    amplitudes.forEach((a, k) => {
      v += a * Math.sin((2 * Math.PI * frequency * (k + 1) * i) / sampleRate);
    });
    data.writeInt16LE(Math.round((v / 2.2) * 0.5 * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

module.exports = function (config) {
  config.set({
    basePath: "",
    frameworks: ["jasmine", "@angular-devkit/build-angular"],
    plugins: [
      require("karma-jasmine"),
      chromeLauncherWithAudio,
      require("karma-jasmine-html-reporter"),
      require("karma-coverage"),
      require("@angular-devkit/build-angular/plugins/karma"),
    ],
    customLaunchers: {
      ChromeHeadlessFakeMic: {
        base: "ChromeHeadless",
        flags: [
          MUTE_FLAG,
          "--use-fake-ui-for-media-stream",
          "--use-fake-device-for-media-stream",
          `--use-file-for-fake-audio-capture=${fakeMicWav}`,
        ],
      },
      ChromeHeadlessSoyleMic: {
        base: "ChromeHeadless",
        flags: [
          MUTE_FLAG,
          "--use-fake-ui-for-media-stream",
          "--use-fake-device-for-media-stream",
          `--use-file-for-fake-audio-capture=${soyleMicWav}`,
        ],
      },
    },
    client: {
      jasmine: {
        // you can add configuration options for Jasmine here
        // the possible options are listed at https://jasmine.github.io/api/edge/Configuration.html
        // for example, you can disable the random execution with `random: false`
        // or set a specific seed with `seed: 4321`
        random: false,
      },
      clearContext: false, // leave Jasmine Spec Runner output visible in browser
      akortFakeMic: fakeMicRequested,
      soyleFakeMic: soyleMicRequested,
    },
    jasmineHtmlReporter: {
      suppressAll: true, // removes the duplicated traces
    },
    coverageReporter: {
      dir: require("path").join(__dirname, "./coverage/ngv"),
      subdir: ".",
      reporters: [{ type: "html" }, { type: "text-summary" }],
    },
    reporters: ["progress", "kjhtml"],
    port: 9876,
    colors: true,
    logLevel: config.LOG_INFO,
    autoWatch: true,
    browsers: ["Chrome"],
    singleRun: false,
    restartOnFileChange: true,
  });
};
