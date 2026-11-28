import { registerLocaleData } from '@angular/common';
import localeTr from '@angular/common/locales/tr';
import { ApplicationInitStatus, LOCALE_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { InMemoryStorage } from '../progress/in-memory-storage.testing';
import { ProgressService } from '../progress/progress.service';
import { VOICE_TRAINING_PROGRESS_ID } from '../progress/standalone-activities';
import { midiToFrequency, midiToNoteInfo } from '../services/pitch/note-naming';
import {
  PITCH_AUDIO_CONTEXT,
  PITCH_MEDIA_DEVICES,
  PitchAudioContext,
  PitchDetectionService,
} from '../services/pitch/pitch-detection.service';
import { PlayerMockService } from '../services/player.mock.service';
import { NoteEvent, PlayerService } from '../services/player.service';
import { StorageService } from '../storage/storage.service';
import { GUIDE_TONE_FACTORY, GuideTone } from './guide-tone';
import { PitchGraphComponent } from './pitch-graph/pitch-graph.component';
import { GRAPH_COLORS } from './pitch-graph/pitch-graph.render';
import { SesEgitimiPage } from './ses-egitimi.page';
import { VoiceTrainingStore } from './voice-training-store.service';
import { VOICE_RANGE_STORAGE_KEY } from './voice-training.model';

registerLocaleData(localeTr);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The page with the REAL PitchDetectionService: the "microphone" is an oscillator in a real
 * AudioContext (its gain switches the sound on and off), so frames, the guard, scoring, drawing and
 * the microphone lifecycle run as in the app. The player is a mock that reports its sound like
 * PlayerService (Infinity while "playing").
 */
describe('SesEgitimiPage', () => {
  let fixture: ComponentFixture<SesEgitimiPage>;
  let page: SesEgitimiPage;
  let context: AudioContext;
  let oscillator: OscillatorNode;
  let gain: GainNode;
  let stream: MediaStream;
  let getUserMedia: jasmine.Spy;
  let player: PlayerMockService;
  let storage: InMemoryStorage;
  let guideTones: jasmine.SpyObj<GuideTone>[];
  let guideToneFactory: jasmine.Spy;

  const el = () => fixture.nativeElement as HTMLElement;
  const query = (test: string) =>
    el().querySelector(`[data-test="${test}"]`) as HTMLElement | null;
  const text = (test: string) =>
    query(test)?.textContent?.replace(/\s+/g, ' ').trim();
  const click = (test: string) => {
    const element = query(test);
    expect(element).withContext(`[data-test=${test}]`).not.toBeNull();
    element!.click();
    fixture.detectChanges();
  };
  const tracksEnded = () =>
    stream.getTracks().every((t) => t.readyState === 'ended');
  const graph = () =>
    fixture.debugElement.query(By.directive(PitchGraphComponent))
      ?.componentInstance as PitchGraphComponent | undefined;
  const drawnPoints = () =>
    page.graphSource(performance.now()).trace.filter((p) => p.midi !== null);

  async function settle(ms: number) {
    const start = performance.now();
    while (performance.now() - start < ms) {
      await wait(40);
      fixture.detectChanges();
    }
  }

  async function settleUntil(
    condition: () => boolean,
    maxMs: number,
    what: string,
  ) {
    const start = performance.now();
    while (!condition() && performance.now() - start < maxMs) {
      await wait(40);
      fixture.detectChanges();
    }
    expect(condition()).withContext(`waited for ${what}`).toBeTrue();
  }

  function sound(midi: number | null) {
    if (midi === null) {
      gain.gain.value = 0;
    } else {
      oscillator.frequency.value = midiToFrequency(midi);
      gain.gain.value = 0.5;
    }
  }

  async function setUp(options: { range?: boolean } = {}) {
    context = new AudioContext();
    oscillator = context.createOscillator();
    gain = context.createGain();
    gain.gain.value = 0;
    const destination = context.createMediaStreamDestination();
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start();
    stream = destination.stream;
    getUserMedia = jasmine.createSpy('getUserMedia').and.resolveTo(stream);
    storage = new InMemoryStorage();
    if (options.range) {
      await storage.set(VOICE_RANGE_STORAGE_KEY, {
        low: 45,
        high: 62,
        source: 'measured',
        savedAt: 1,
      });
    }
    guideTones = [];
    guideToneFactory = jasmine
      .createSpy('guideToneFactory')
      .and.callFake(() => {
        const tone = jasmine.createSpyObj<GuideTone>('GuideTone', [
          'set',
          'dispose',
        ]);
        guideTones.push(tone);
        return tone;
      });

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [SesEgitimiPage, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'tr' },
        { provide: PlayerService, useClass: PlayerMockService },
        { provide: StorageService, useValue: storage },
        { provide: GUIDE_TONE_FACTORY, useValue: guideToneFactory },
        { provide: PITCH_MEDIA_DEVICES, useValue: () => ({ getUserMedia }) },
        {
          provide: PITCH_AUDIO_CONTEXT,
          useValue: () => context as unknown as PitchAudioContext,
        },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
    player = TestBed.inject(PlayerService) as unknown as PlayerMockService;
    fixture = TestBed.createComponent(SesEgitimiPage);
    page = fixture.componentInstance;
    fixture.detectChanges();
    await TestBed.inject(VoiceTrainingStore).load();
    await settle(50);
  }

  afterEach(async () => {
    fixture?.destroy();
    await context?.close();
  }, 20000);

  it('without a stored range it starts with "Ses aralığını bul" and the presets', async () => {
    await setUp();
    expect(text('mode-title')).toBe('Ses aralığını bul');
    expect(text('preset-low')).toContain('Kalın ses');
    expect(text('preset-high')).toContain('İnce ses');
    click('preset-low');
    await settle(50);
    expect(text('range-done')).toContain('La (A2) – Re (D4)');
    expect(await storage.get(VOICE_RANGE_STORAGE_KEY)).toEqual(
      jasmine.objectContaining({ low: 45, high: 62, source: 'preset-low' }),
    );
  }, 20000);

  it('asks for a range before an exercise that needs one', async () => {
    await setUp();
    click('mode-scale');
    expect(text('need-range')).toContain('ses aralığını');
    click('need-preset-high');
    expect(query('need-range')).toBeNull();
    expect(text('range-line')).toContain('La (A3) – Re (D5)');
  }, 20000);

  it('measures the range through the microphone: lowest, then highest held note', async () => {
    await setUp();
    click('range-measure');
    await settleUntil(() => page.pitch.isListening(), 3000, 'listening');
    expect(text('range-prompt')).toContain('kalın');
    await settle(400); // quiet first (fresh onset)
    sound(45); // A2
    await settleUntil(() => page.rangeCandidate() !== null, 4000, 'low note');
    sound(null);
    expect(text('range-found')).toContain('La (A2)');
    click('range-accept');
    expect(text('range-prompt')).toContain('ince');
    await settle(400);
    sound(62.1); // D4, a little sharp
    await settleUntil(() => page.rangeCandidate() !== null, 4000, 'high note');
    sound(null);
    click('range-accept');
    await settle(50);
    expect(text('range-done')).toContain('La (A2) – Re (D4)');
    expect(await storage.get(VOICE_RANGE_STORAGE_KEY)).toEqual(
      jasmine.objectContaining({ low: 45, high: 62, source: 'measured' }),
    );
    expect(tracksEnded()).toBeTrue(); // the microphone is released when done
  }, 20000);

  it('"Serbest": draws the voice on the graph and names the note; Durdur releases everything', async () => {
    await setUp({ range: true });
    click('mode-free');
    sound(null);
    click('toggle');
    await settleUntil(() => page.pitch.isListening(), 3000, 'listening');
    expect(graph()!.isAnimating).toBeTrue();
    await settle(400);
    sound(57); // A3
    await settle(700);
    expect(text('live-note')).toBe('La');
    expect(text('readout-text')).toContain('tam');
    const points = drawnPoints();
    expect(points.length).toBeGreaterThan(5);
    expect(
      points.every((p) => Math.abs(p.midi! - 57) < 0.1 && p.cls === 'free'),
    ).toBeTrue();

    // the trace really is on the canvas
    graph()!.drawNow(performance.now());
    const canvas = el().querySelector('canvas') as HTMLCanvasElement;
    const data = canvas
      .getContext('2d')!
      .getImageData(0, 0, canvas.width, canvas.height).data;
    const [r, g, b] = [0x8a, 0x44, 0xf0];
    let traced = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (
        Math.abs(data[i] - r) < 30 &&
        Math.abs(data[i + 1] - g) < 30 &&
        Math.abs(data[i + 2] - b) < 30
      ) {
        traced++;
      }
    }
    expect(GRAPH_COLORS.trace.free).toBe('#8a44f0');
    expect(traced).toBeGreaterThan(50);

    click('toggle'); // Durdur
    expect(tracksEnded()).toBeTrue();
    expect(page.pitch.isListening()).toBeFalse();
    expect(graph()!.isAnimating).toBeFalse();
  }, 20000);

  it('long note: "Dinle…" while the app plays (never drawn), then the voice is scored and recorded', async () => {
    await setUp({ range: true });
    TestBed.inject(VoiceTrainingStore).updateSettings({
      holdSeconds: 3,
      tolerance: 'medium',
    });
    const played: NoteEvent[][] = [];
    spyOn(player, 'playPart').and.callFake(async (events: NoteEvent[]) => {
      played.push(events);
      player.audibleUntil = Infinity;
    });
    expect(page.mode()).toBe('long-note');
    click('toggle');
    await settleUntil(() => played.length === 1, 3000, 'reference');
    const target = page['_lastPlan']!.rounds[0].targets[0].midi;
    expect(target).toBeGreaterThanOrEqual(47);
    expect(target).toBeLessThanOrEqual(60);
    expect(played[0]).toEqual([
      jasmine.objectContaining({
        notes: midiToNoteInfo(target).scientificName,
        duration: 1.5,
      }),
    ]);

    // the app's "piano": the target itself, loud and clear at the microphone
    sound(target);
    await settle(600);
    expect(text('phase')).toBe('Dinle…');
    expect(text('focus-note')).toBe('–');
    // the playback ends, but the sound rings on past the reported end + margin
    player.audibleUntil = performance.now() + 100;
    await settle(1500);
    expect(text('phase')).toContain('Önce bir an sus');
    expect(drawnPoints()).toEqual([]);

    sound(null);
    await settleUntil(
      () => page.phase() === 'wait-onset',
      2000,
      'Şimdi sen söyle',
    );
    expect(text('phase')).toContain('Şimdi sen söyle! Sesi 3 saniye tut.');
    expect(drawnPoints()).toEqual([]);

    // the user sings it, 8 cents flat
    sound(target - 0.08);
    await settleUntil(() => page.runState() === 'results', 6000, 'results');
    expect(Number(text('score')!.replace('%', ''))).toBeGreaterThanOrEqual(85);
    expect(text('results')).toContain('Ortalama sapma');
    expect(text('results')).toContain('Sabitlik');
    expect(tracksEnded()).toBeTrue();
    expect(guideToneFactory).not.toHaveBeenCalled(); // no headphones: no guide tone

    const stats = await TestBed.inject(ProgressService).getExerciseStats(
      VOICE_TRAINING_PROGRESS_ID,
    );
    expect(stats.questions).toBe(1);
    expect(stats.correctFirstTry).toBe(1);

    // "Tekrar" plays the same note again
    sound(null);
    click('again');
    await settleUntil(() => played.length === 2, 3000, 'reference again');
    expect(played[1]).toEqual(played[0]);
    page.stop();
  }, 20000);

  it('with "Kulaklık takılı" a guide tone sounds the target while singing, and is disposed afterwards', async () => {
    await setUp({ range: true });
    TestBed.inject(VoiceTrainingStore).updateSettings({
      holdSeconds: 3,
      listenFirst: false,
      headphones: true,
    });
    click('toggle');
    await settleUntil(() => page.phase() === 'wait-onset', 3000, 'wait-onset');
    const target = page['_lastPlan']!.rounds[0].targets[0].midi;
    expect(guideToneFactory).not.toHaveBeenCalled(); // not before singing
    sound(target);
    await settleUntil(
      () => guideTones.length === 1 && guideTones[0].set.calls.count() > 0,
      2000,
      'guide tone',
    );
    expect(guideTones[0].set).toHaveBeenCalledWith(target);
    await settleUntil(() => page.runState() === 'results', 6000, 'results');
    expect(guideTones[0].dispose).toHaveBeenCalled();
  }, 20000);

  it('releases the microphone and stops drawing when the page is left in the middle of a run', async () => {
    await setUp({ range: true });
    spyOn(player, 'playPart').and.callFake(async () => {
      player.audibleUntil = Infinity;
    });
    const stopPlayer = spyOn(player, 'stopAndClearQueue').and.callThrough();
    click('toggle');
    await settleUntil(() => page.pitch.isListening(), 3000, 'listening');
    expect(graph()!.isAnimating).toBeTrue();
    const cancel = spyOn(window, 'cancelAnimationFrame').and.callThrough();
    page.ionViewWillLeave();
    fixture.detectChanges();
    expect(tracksEnded()).toBeTrue();
    expect(page.pitch.status()).toBe('idle');
    expect(stopPlayer).toHaveBeenCalled(); // the reference is stopped too
    expect(graph()!.isAnimating).toBeFalse();
    expect(cancel).toHaveBeenCalled();
    expect(page.runState()).toBe('idle');
    // nothing recorded for an unfinished run
    const stats = await TestBed.inject(ProgressService).getExerciseStats(
      VOICE_TRAINING_PROGRESS_ID,
    );
    expect(stats.questions).toBe(0);
    const service = TestBed.inject(PitchDetectionService);
    fixture.destroy();
    expect(service.isListening()).toBeFalse();
  }, 20000);

  it('stops the run and explains when the microphone goes away', async () => {
    await setUp({ range: true });
    click('toggle');
    await settleUntil(() => page.pitch.isListening(), 3000, 'listening');
    stream.getAudioTracks()[0].dispatchEvent(new Event('ended'));
    await settle(100);
    expect(page.runState()).toBe('idle');
    expect(text('mic-error')).toContain('Mikrofon bağlantısı kesildi');
    expect(text('mic-error')).toContain("Başla'ya");
    expect(graph()!.isAnimating).toBeFalse();
  }, 20000);

  it('explains how to allow the microphone when permission is denied', async () => {
    await setUp({ range: true });
    getUserMedia.and.rejectWith(new DOMException('no', 'NotAllowedError'));
    click('toggle');
    await settle(150);
    expect(page.runState()).toBe('idle');
    expect(text('mic-error')).toContain('Mikrofon izni verilmedi');
    expect(text('mic-error')).toContain('Ses kaydedilmez');
  }, 20000);

  it('has a plain-Turkish explanation of the graph, headphones and privacy', async () => {
    await setUp({ range: true });
    const help = text('help')!;
    expect(help).toContain('Her yatay şerit bir notadır');
    expect(help).toContain('Yeşil: tam. Turuncu: yakın. Kırmızı: uzak.');
    expect(help).toContain('Kulaklık önerilir');
    expect(help).toContain('hiçbir yere gönderilmez');
    expect(text('settings')).toContain('Kolay ±50');
    expect(text('settings')).toContain('Yalnızca kulaklık takılıyken aç');
  }, 20000);
});
