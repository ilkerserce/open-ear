import { Injectable } from '@angular/core';
import { samples } from 'generated/samples';
import * as _ from 'lodash';
import { Subject, firstValueFrom } from 'rxjs';
import { take } from 'rxjs/operators';
import * as Tone from 'tone';
import { Part, Sampler } from 'tone';
import { Note } from 'tone/Tone/core/type/NoteUnits';
import { NormalRange, Seconds, Time } from 'tone/Tone/core/type/Units';
import { timeoutAsPromise } from '../shared/ts-utility';
import {
  SynthInstrumentName,
  TriggerableInstrument,
  createSynthInstrument,
  isSynthInstrumentName,
} from './synth-instruments';

const DEFAULT_VELOCITY: number = 0.7;
const DEFAULT_INSTRUMENT_NAME: InstrumentName = 'piano';
/**
 * How long a sampled note keeps sounding after its duration (the Sampler's release, see
 * _loadInstrument). Synthesized instruments release faster.
 * */
export const NOTE_RELEASE_SECONDS = 1;
/**
 * Assumed output latency when the browser does not report one (iOS Safari has no
 * AudioContext.outputLatency): Bluetooth and some phone outputs add a few hundred milliseconds.
 */
export const UNREPORTED_OUTPUT_LATENCY_SECONDS = 0.25;

/**
 * Seconds from now (the context's currentTime) until a note that starts at `time` (context time)
 * and lasts `durationSeconds` has faded out of the speakers: its release plus the output latency.
 */
export function secondsUntilNoteIsSilent(
  time: number,
  durationSeconds: number,
  context: Pick<
    Partial<AudioContext>,
    'currentTime' | 'outputLatency' | 'baseLatency'
  >,
): number {
  const outputLatency =
    typeof context.outputLatency === 'number'
      ? context.outputLatency || context.baseLatency || 0
      : (context.baseLatency || 0) + UNREPORTED_OUTPUT_LATENCY_SECONDS;
  return (
    time -
    (context.currentTime ?? 0) +
    durationSeconds +
    NOTE_RELEASE_SECONDS +
    outputLatency
  );
}

// @ts-ignore
const AudioContext = window.AudioContext || window.webkitAudioContext;

const audioCtx = new AudioContext();

export interface NoteEvent {
  notes: Note[] | Note;
  /**
   * 4n by default
   * */
  duration?: Time;
  /**
   * If not provided, the time will be taken from last even time + last event duration
   * */
  time?: Time;
  velocity?: NormalRange;
}

// passing a number means to wait that many ms
export type PartToPlay = {
  partOrTime: NoteEvent[] | number;
  instrumentName?: PlayableInstrumentName;
  beforePlaying?: () => void;
  afterPlaying?: () => void;
  bpm?: number; // if provided, overrides the general settings for this part only
  /**
   * by the default, the part will play after the previous part in the array
   * Passing 0 means it will play together with the first part in the array,
   * Passing 1 means it will play after the first part in the array and so on
   * */
  playAfter?: number;
};

function getFileArrayBuffer(url: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', url, true);
    request.responseType = 'blob';
    request.onload = function () {
      if (request.status >= 400) {
        reject(new Error(`Could not load ${url}: HTTP ${request.status}`));
        return;
      }
      const reader = new FileReader();
      reader.readAsArrayBuffer(request.response);
      reader.onload = function (e) {
        resolve(e.target?.result as ArrayBuffer);
      };
      reader.onerror = () => reject(reader.error);
    };
    // without these a network error would leave the promise (and anything awaiting it) pending forever
    request.onerror = () => reject(new Error(`Could not load ${url}`));
    request.ontimeout = request.onerror;
    request.onabort = request.onerror;
    request.send();
  });
}

type PlayPartResponse = {
  expectedFinishTimeInSeconds: number;
  onPartFinishedPromise: Promise<void>;
};

export type InstrumentName = keyof typeof samples;

/**
 * Sampled instruments (selectable by the user) plus synthesized ones (used by specific exercises)
 * */
export type PlayableInstrumentName = InstrumentName | SynthInstrumentName;

@Injectable({
  providedIn: 'root',
})
export class PlayerService {
  private _instrumentMap = new Map<
    PlayableInstrumentName,
    TriggerableInstrument
  >();
  private _doneLoadingInstrumentPromise: Promise<unknown> = Promise.resolve();
  private _isReady: boolean = false;
  private _currentlyPlaying = new Set<Part>();
  private _onPartFinished$Set = new Set<Subject<void>>();
  private _voicesToPlay: PartToPlay[] = [];
  private _onAllPartsFinished$ = new Subject<void>();
  // used for debugging
  private _lastPlayed: PartToPlay[] | null = null;
  /** playPart / playMultipleParts calls that have not finished yet */
  private _activePlaybacks = 0;
  /** performance.now() (ms) until which the notes triggered so far may be audible */
  private _audibleUntil = 0;

  get bpm(): number {
    return Tone.getTransport().bpm.value;
  }

  get lastPlayed() {
    return this._lastPlayed;
  }

  get isReady(): boolean {
    return this._isReady;
  }

  /**
   * performance.now() time (ms) until which sound played by this service may still come out of the
   * speaker: Infinity while anything is scheduled or playing; afterwards the end of the last
   * triggered note including its release and the output latency the browser reports.
   * Used by the "Söyle" exercises so the app never judges its own sound as the user's voice.
   * */
  getAudibleUntil(): number {
    return this._activePlaybacks > 0 ? Infinity : this._audibleUntil;
  }

  async init() {
    await Tone.start();
    await Tone.loaded();
  }

  // Used this to wait for current playing parts to finish
  onAllPartsFinished(): Promise<void> {
    if (this._currentlyPlaying.size) {
      return this._onAllPartsFinished$.pipe(take(1)).toPromise();
    } else {
      return Promise.resolve();
    }
  }

  private static async _getSampleMap(instrumentName: InstrumentName): Promise<{
    [note: string]: AudioBuffer;
  }> {
    const sampleMap: { [note: string]: AudioBuffer } = {};
    const samplesPaths = samples[instrumentName];
    for (const nodeName in samplesPaths) {
      sampleMap[nodeName] = await new Promise((resolve, reject) => {
        // <base href> göre çözülür; uygulama /open-ear/ gibi bir alt adreste de çalışır.
        getFileArrayBuffer(
          new URL(samplesPaths[nodeName], document.baseURI).href,
        ).then((arrayBuffer) => {
          audioCtx.decodeAudioData(arrayBuffer, resolve, reject);
        }, reject);
      });
    }
    return sampleMap;
  }

  /**
   * If you need to play multiple parts in a row please use playMultipleParts to avoid event clashes in case of an event in them middle of the parts
   * */
  async playPart(
    noteEventList: NoteEvent[],
    instrumentName?: PlayableInstrumentName,
  ): Promise<void> {
    this._activePlaybacks++;
    try {
      this.stopAndClearQueue();
      await (
        await this._playPart(noteEventList, instrumentName)
      ).onPartFinishedPromise;
      this._onAllPartsFinished$.next();
      this._currentlyPlaying.clear();
    } finally {
      this._playbackFinished();
    }
  }

  async playMultipleParts(parts: PartToPlay[]): Promise<void> {
    this._activePlaybacks++;
    try {
      await this._playMultipleParts(parts);
    } finally {
      this._playbackFinished();
    }
  }

  private _playbackFinished(): void {
    this._activePlaybacks--;
    this._audibleUntil = Math.max(this._audibleUntil, performance.now());
  }

  /**
   * Called when a note is handed to the audio system (Tone.js does this ~0.1 s ahead of `time`).
   * */
  private _noteTriggered(time: Seconds, durationSeconds: Seconds): void {
    const secondsFromNow = secondsUntilNoteIsSilent(
      time,
      durationSeconds,
      Tone.getContext().rawContext as Partial<AudioContext>,
    );
    this._audibleUntil = Math.max(
      this._audibleUntil,
      performance.now() + Math.max(0, secondsFromNow) * 1000,
    );
  }

  private async _playMultipleParts(parts: PartToPlay[]): Promise<void> {
    this._lastPlayed = parts;

    // stop previous playMultipleParts if exists
    this.stopAndClearQueue();
    /*
     * Stop current call stuck so previous call to playMultipleParts can return.
     * Otherwise previous call will return playing this started, causing a clash in playing order
     * */
    await timeoutAsPromise();

    this._voicesToPlay = _.cloneDeep(parts);

    const playPartResponseList: PlayPartResponse[] = [
      {
        onPartFinishedPromise: Promise.resolve(),
        expectedFinishTimeInSeconds: 0,
      },
    ];
    // accessing the voice by index as it might be changed by stopAndClearQueue
    while (this._voicesToPlay.length) {
      const nextPart: PartToPlay = this._voicesToPlay.shift()!;
      const lastPartPlayResponse =
        playPartResponseList[
          nextPart.playAfter ?? playPartResponseList.length - 1
        ];
      lastPartPlayResponse.onPartFinishedPromise.then(() => {
        nextPart.beforePlaying?.();
      });
      if (typeof nextPart.partOrTime === 'number') {
        const delayInMs = nextPart.partOrTime;
        playPartResponseList.push({
          onPartFinishedPromise:
            lastPartPlayResponse.onPartFinishedPromise.then(() => {
              return timeoutAsPromise(delayInMs);
            }),
          expectedFinishTimeInSeconds:
            lastPartPlayResponse.expectedFinishTimeInSeconds + delayInMs / 1e3,
        });
      } else {
        /*
         * This can be stopped in the following cases:
         * - Part was finished (thus playing was stopped and transport cleared)
         * - public playPart was called (thus playing was stopped and transport cleared)
         * - playMultipleParts was called (thus playing was stopped and transport cleared)
         * */
        const playPartResponse = await this._playPart(
          nextPart.partOrTime,
          nextPart.instrumentName,
          lastPartPlayResponse.expectedFinishTimeInSeconds,
          nextPart.bpm,
        );
        playPartResponse.onPartFinishedPromise.then(() => {
          nextPart.afterPlaying?.();
        });
        playPartResponseList.push(playPartResponse);
      }
    }
    await Promise.all(
      playPartResponseList.map((response) => response.onPartFinishedPromise),
    );

    this._onAllPartsFinished$.next();
    this._currentlyPlaying.clear();
  }

  stopAndClearQueue(): void {
    this._stopCurrentlyPlayingAndClearTransport();
    this._voicesToPlay = [];
  }

  setBpm(bpm: number): void {
    if (Tone.getTransport().bpm.value !== bpm) {
      Tone.getTransport().bpm.value = bpm;
    }
  }

  private _stopCurrentlyPlayingAndClearTransport(): void {
    Tone.getTransport().stop();

    for (let currentlyPlaying of this._currentlyPlaying) {
      currentlyPlaying.dispose();
    }
    this._currentlyPlaying.clear();

    // clearing all existing events on the Transport
    Tone.getTransport().cancel(0);

    // Signal finish of all playing parts
    for (let onPartFinished$ of this._onPartFinished$Set) {
      onPartFinished$.next();
    }
    this._onPartFinished$Set.clear();
  }

  /**
   * Prepares an instrument ahead of time: downloads and decodes a sampled instrument's samples
   * (rejects on network errors; a later call retries), or creates a synthesized one (nothing to load).
   */
  async loadInstrument(
    name: PlayableInstrumentName = DEFAULT_INSTRUMENT_NAME,
  ): Promise<void> {
    await this._loadInstrument(name);
  }

  private async _loadInstrument(
    name: PlayableInstrumentName,
  ): Promise<TriggerableInstrument> {
    await this._doneLoadingInstrumentPromise;
    let instrument = this._instrumentMap.get(name);

    if (instrument) {
      return instrument;
    }

    if (isSynthInstrumentName(name)) {
      // Synthesized on the fly: nothing to download
      instrument = createSynthInstrument(name);
      this._instrumentMap.set(name, instrument);
      this._isReady = true;
      return instrument;
    }

    const samplesPromise = PlayerService._getSampleMap(name);
    // a failed load must not block every later load: the next call simply tries again
    this._doneLoadingInstrumentPromise = samplesPromise.catch(() => undefined);
    this._isReady = false;
    instrument = new Sampler({
      urls: await samplesPromise,
      release: 1,
    }).toDestination();

    this._instrumentMap.set(name, instrument);
    this._isReady = true;

    return instrument;
  }

  // returns the expected finish time in seconds
  private async _playPart(
    noteEventList: NoteEvent[],
    instrumentName: PlayableInstrumentName = DEFAULT_INSTRUMENT_NAME,
    startTimeInSeconds: number = 0,
    bpm?: number,
  ): Promise<PlayPartResponse> {
    if (!noteEventList.length) {
      // nothing to play (e.g. a "Söyle" question that only shows a scale degree)
      return {
        expectedFinishTimeInSeconds: startTimeInSeconds,
        onPartFinishedPromise: Promise.resolve(),
      };
    }

    const instrument = await this._loadInstrument(instrumentName);

    const lastBpm = this.bpm;
    if (bpm && lastBpm != bpm) {
      this.setBpm(bpm);
    }

    let lastTime: Time = 0;

    const normalizedNoteEventList: Required<NoteEvent>[] = noteEventList.map(
      (noteEvent: NoteEvent): Required<NoteEvent> => {
        const normalizedNoteEvent: Required<NoteEvent> = {
          time: lastTime,
          velocity: DEFAULT_VELOCITY,
          duration: '4n',
          ...noteEvent,
        };
        lastTime =
          Tone.Time(normalizedNoteEvent.time).toSeconds() +
          Tone.Time(normalizedNoteEvent.duration).toSeconds();
        return normalizedNoteEvent;
      },
    );

    const currentlyPlaying = new Tone.Part<Required<NoteEvent>>(
      (time, noteEvent: Required<NoteEvent>) => {
        try {
          this._noteTriggered(time, Tone.Time(noteEvent.duration).toSeconds());
        } catch (e) {
          // never let the bookkeeping silence a note; assume the sound lasts a while
          this._audibleUntil = Math.max(
            this._audibleUntil,
            performance.now() + 5000,
          );
          console.error(e);
        }
        instrument.triggerAttackRelease(
          noteEvent.notes,
          noteEvent.duration,
          time,
          noteEvent.velocity,
        );
      },
      normalizedNoteEventList,
    ).start(startTimeInSeconds);
    this._currentlyPlaying.add(currentlyPlaying);

    const stoppingTime: Seconds =
      startTimeInSeconds +
      _.max(
        normalizedNoteEventList.map(
          (noteEvent) =>
            Tone.Time(noteEvent.time).toSeconds() +
            Tone.Time(noteEvent.duration).toSeconds(),
        ),
      )!;

    const onPartFinished$ = new Subject<void>();
    this._onPartFinished$Set.add(onPartFinished$);

    Tone.getTransport().schedule(() => {
      onPartFinished$.next();
      this._onPartFinished$Set.delete(onPartFinished$);
    }, stoppingTime);
    if (Tone.getTransport().state !== 'started') {
      Tone.getTransport().start();
    }

    return {
      expectedFinishTimeInSeconds: stoppingTime,
      onPartFinishedPromise: firstValueFrom(onPartFinished$).then(() => {
        if (bpm) {
          this.setBpm(lastBpm);
        }
      }),
    };
  }
}
