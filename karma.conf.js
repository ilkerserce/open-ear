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
