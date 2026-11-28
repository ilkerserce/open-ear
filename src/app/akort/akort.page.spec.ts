import { registerLocaleData } from '@angular/common';
import localeTr from '@angular/common/locales/tr';
import { ApplicationInitStatus, LOCALE_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import {
  PITCH_AUDIO_CONTEXT,
  PITCH_MEDIA_DEVICES,
  PitchAudioContext,
} from '../services/pitch/pitch-detection.service';
import { PlayerMockService } from '../services/player.mock.service';
import { PlayerService } from '../services/player.service';
import { AkortPage } from './akort.page';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

registerLocaleData(localeTr);

describe('AkortPage', () => {
  let fixture: ComponentFixture<AkortPage>;
  let context: AudioContext;
  let oscillator: OscillatorNode;
  let stream: MediaStream;
  let getUserMedia: jasmine.Spy;

  const text = (selector: string) =>
    (fixture.nativeElement as HTMLElement)
      .querySelector(`[data-test="${selector}"]`)
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();

  const click = (selector: string) =>
    (
      (fixture.nativeElement as HTMLElement).querySelector(
        `[data-test="${selector}"]`,
      ) as HTMLElement
    ).click();

  async function settle(ms: number) {
    const start = performance.now();
    while (performance.now() - start < ms) {
      await wait(50);
      fixture.detectChanges();
    }
  }

  beforeEach(async () => {
    context = new AudioContext();
    oscillator = context.createOscillator();
    oscillator.frequency.value = 445;
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    stream = destination.stream;
    getUserMedia = jasmine.createSpy('getUserMedia').and.resolveTo(stream);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AkortPage, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'tr' },
        { provide: PlayerService, useClass: PlayerMockService },
        { provide: PITCH_MEDIA_DEVICES, useValue: () => ({ getUserMedia }) },
        {
          provide: PITCH_AUDIO_CONTEXT,
          useValue: () => context as unknown as PitchAudioContext,
        },
      ],
    }).compileComponents();
    // Ionic's config is set up by an app initializer
    await TestBed.inject(ApplicationInitStatus).donePromise;
    fixture = TestBed.createComponent(AkortPage);
    fixture.detectChanges();
  });

  afterEach(async () => {
    fixture.destroy();
    await context.close();
  });

  it('starts idle with a Turkish prompt and a Başlat button', () => {
    expect(text('toggle')).toBe('Başlat');
    expect(text('note-name')).toBe('–');
    expect(text('status')).toContain("Başlat'a dokun");
  });

  it('shows the note, letter name, frequency and tuning status', async () => {
    click('toggle');
    await settle(800);
    expect(getUserMedia).toHaveBeenCalled();
    expect(text('toggle')).toBe('Durdur');
    expect(text('note-name')).toBe('La');
    // Turkish decimal comma
    expect(text('details')!.replace(/\s/g, '')).toBe('A4·445,0Hz');
    expect(text('status')).toContain('Tiz');
    expect(text('status')).toContain('(+20 sent)');

    oscillator.frequency.value = 261.63;
    await settle(500);
    expect(text('note-name')).toBe('Do');
    expect(text('status')).toContain('Tam');

    click('toggle');
    fixture.detectChanges();
    expect(text('toggle')).toBe('Başlat');
    expect(
      stream.getTracks().every((t) => t.readyState === 'ended'),
    ).toBeTrue();
  });

  it('explains how to allow the microphone when permission is denied', async () => {
    getUserMedia.and.rejectWith(new DOMException('no', 'NotAllowedError'));
    click('toggle');
    await settle(100);
    const help = text('mic-error')!;
    expect(help).toContain('Mikrofon izni verilmedi');
    expect(help).toContain('site ayarlarından');
    expect(help).toContain('Ayarlar > Safari > Mikrofon');
  });

  it('does not show an old error again when the page is re-entered', async () => {
    getUserMedia.and.rejectWith(new DOMException('no', 'NotAllowedError'));
    click('toggle');
    await settle(100);
    expect(text('mic-error')).toBeTruthy();
    fixture.componentInstance.ionViewWillLeave();
    fixture.componentInstance.ionViewWillEnter();
    fixture.detectChanges();
    expect(text('mic-error')).toBeUndefined();
  });

  it('label matches the shown number; screen readers only hear note/status changes', async () => {
    oscillator.frequency.value = 440 * Math.pow(2, 5.4 / 1200); // shown as +5 -> must say "Tam"
    click('toggle');
    await settle(800);
    expect(text('status')).toContain('Tam');
    expect(text('status')).toContain('(+5 sent)');
    expect(text('announcement')).toBe('La, Tam');
    const liveRegions = (fixture.nativeElement as HTMLElement).querySelectorAll(
      '[aria-live]',
    );
    expect(liveRegions.length).toBe(1);
    expect(liveRegions[0].getAttribute('data-test')).toBe('announcement');
  });

  it('releases the microphone when leaving the page', async () => {
    click('toggle');
    await settle(300);
    fixture.componentInstance.ionViewWillLeave();
    expect(
      stream.getTracks().every((t) => t.readyState === 'ended'),
    ).toBeTrue();
  });
});
