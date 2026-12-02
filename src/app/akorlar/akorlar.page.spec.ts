import { ApplicationInitStatus, LOCALE_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { InMemoryStorage } from '../progress/in-memory-storage.testing';
import { StorageService } from '../storage/storage.service';
import { AkorlarPage } from './akorlar.page';
import { GUITAR_SYNTH_FACTORY } from './chord-audio';
import {
  CHORD_GUIDE_STORAGE_KEY,
  ChordGuideStore,
} from './chord-guide-store.service';
import { FakeGuitarSynth } from './testing/fake-guitar-synth';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('AkorlarPage', () => {
  let fixture: ComponentFixture<AkorlarPage>;
  let page: AkorlarPage;
  let storage: InMemoryStorage;
  let synths: FakeGuitarSynth[];

  const el = () => fixture.nativeElement as HTMLElement;
  const q = (test: string) =>
    el().querySelector(`[data-test="${test}"]`) as HTMLElement | null;
  const qa = (test: string) =>
    Array.from(el().querySelectorAll(`[data-test="${test}"]`)) as HTMLElement[];
  const text = (test: string) =>
    q(test)?.textContent?.replace(/\s+/g, ' ').trim();

  async function setUp(stored?: unknown) {
    storage = new InMemoryStorage();
    if (stored) {
      await storage.set(CHORD_GUIDE_STORAGE_KEY, stored);
    }
    synths = [];
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AkorlarPage, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'tr' },
        { provide: StorageService, useValue: storage },
        {
          provide: GUITAR_SYNTH_FACTORY,
          useValue: () => {
            const synth = new FakeGuitarSynth();
            synths.push(synth);
            return synth;
          },
        },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
    fixture = TestBed.createComponent(AkorlarPage);
    page = fixture.componentInstance;
    fixture.detectChanges();
    await TestBed.inject(ChordGuideStore).load();
    fixture.detectChanges();
  }

  afterEach(() => {
    fixture?.destroy();
  });

  it('opens with the beginner chords, the tuning tip and C selected', async () => {
    await setUp();
    expect(text('beginner')).toContain('Yeni başlayanlar için ilk akorlar');
    expect(
      qa('beginner-chord').map((b) =>
        b.querySelector('strong')!.textContent!.trim(),
      ),
    ).toEqual(['C', 'G', 'D', 'Em', 'Am', 'E', 'A', 'Dm', 'F']);
    expect(qa('beginner-chord')[8].textContent).toContain('barre, sonra');
    expect(text('tuning-tip')).toContain('Mi La Re Sol Si Mi');
    expect(q('akort-link')!.getAttribute('href')).toBe('/akort');
    expect(text('chord-title')).toBe('C');
    expect(text('chord-subtitle')).toBe('(Do majör)');
    expect(text('beginner-tip')).toContain('En kalın teli çalma');
    expect(text('how-to-read')).toContain('1 işaret, 2 orta, 3 yüzük, 4 serçe');
    expect(text('legend')).toContain('Cm (Do minör)');
    expect(text('legend')).toContain('Hüzünlü');
  });

  it('shows G♯ with its Turkish name after picking the root and type', async () => {
    await setUp();
    const roots = qa('root-chip');
    expect(roots.length).toBe(12);
    roots[8].click(); // G♯
    fixture.detectChanges();
    expect(text('chord-title')).toBe('G♯ / A♭');
    expect(text('chord-subtitle')).toBe('(Sol diyez / La bemol majör)');
    const types = qa('type-chip');
    expect(types.length).toBe(18);
    types[1].click(); // minör
    fixture.detectChanges();
    expect(text('chord-title')).toBe('G♯m / A♭m');
    expect(text('chord-subtitle')).toBe('(Sol diyez / La bemol minör)');
    expect(text('type-description')).toContain('Hüzünlü');
  });

  it('steps through the positions; a barre position shows its fret', async () => {
    await setUp();
    page.select('Bm');
    fixture.detectChanges();
    const count = page.voicings().length;
    expect(text('position')).toBe(`Konum 1/${count}`);
    // x24432: within the first 4 frets, drawn from the nut
    expect(text('position-detail')).toBe('2. perde, barre');
    expect(q('base-fret')).toBeNull();
    q('next-position')!.click();
    fixture.detectChanges();
    expect(text('position')).toBe(`Konum 2/${count}`);
    expect(text('base-fret')).toBe('7. perde');
    expect(text('position-detail')).toBe('7. perde, barre');
    q('previous-position')!.click();
    fixture.detectChanges();
    expect(text('position')).toBe(`Konum 1/${count}`);
  });

  it('the beginner tip belongs to the open shape only', async () => {
    await setUp();
    expect(q('beginner-tip')).not.toBeNull();
    q('next-position')!.click();
    fixture.detectChanges();
    expect(q('beginner-tip')).toBeNull();
    expect(text('position-detail')).toBe('3. perde, barre'); // x35553
  });

  it('swiping the diagram changes the position', async () => {
    await setUp();
    page.select('G');
    const touch = (x: number) =>
      ({
        touches: [{ clientX: x }],
        changedTouches: [{ clientX: x }],
      }) as unknown as TouchEvent;
    page.onSwipeStart(touch(300));
    page.onSwipeEnd(touch(150));
    expect(page.positionIndex()).toBe(1);
    page.onSwipeStart(touch(150));
    page.onSwipeEnd(touch(320));
    expect(page.positionIndex()).toBe(0);
    page.onSwipeStart(touch(150));
    page.onSwipeEnd(touch(170)); // too short: a tap, not a swipe
    expect(page.positionIndex()).toBe(0);
  });

  it('search "sol diyez" lists the G♯ chords and picking one selects it', async () => {
    await setUp();
    page.onSearch(
      new CustomEvent('ionInput', { detail: { value: 'sol diyez' } }),
    );
    fixture.detectChanges();
    const results = qa('search-result');
    expect(results.length).toBeGreaterThanOrEqual(18);
    expect(results[0].textContent).toContain('G♯ / A♭');
    expect(results[0].textContent).toContain('Sol diyez / La bemol majör');
    results[1].click();
    fixture.detectChanges();
    expect(text('chord-title')).toBe('G♯m / A♭m');
    expect(q('search-results')).toBeNull();
  });

  it('search finds slash chords and says when nothing matches', async () => {
    await setUp();
    page.onSearch(new CustomEvent('ionInput', { detail: { value: 'D/F#' } }));
    fixture.detectChanges();
    expect(qa('search-result')[0].textContent).toContain(
      'Re majör, basta Fa diyez',
    );
    page.onSearch(new CustomEvent('ionInput', { detail: { value: 'qqq' } }));
    fixture.detectChanges();
    expect(text('no-results')).toContain('bulunamadı');
  });

  it('slash chords list the common ones first', async () => {
    await setUp();
    expect(
      qa('slash-chip')
        .slice(0, 8)
        .map((c) => c.textContent!.trim()),
    ).toEqual(['D/F♯', 'G/B', 'C/E', 'C/G', 'Am/G', 'Em/D', 'D/A', 'F/C']);
    qa('slash-chip')[0].click();
    fixture.detectChanges();
    expect(text('chord-subtitle')).toBe('(Re majör, basta Fa diyez)');
  });

  it('passing slash chords explain themselves', async () => {
    await setUp();
    page.select('G/F#');
    fixture.detectChanges();
    expect(text('passing-note')).toContain('Geçiş akoru');
    expect(text('passing-note')).toContain('G → G/F♯ → Em');
    page.select('D/F#');
    fixture.detectChanges();
    expect(q('passing-note')).toBeNull();
  });

  it('the searchbar has a Turkish label and says when results are cut', async () => {
    await setUp();
    expect(q('search')!.getAttribute('aria-label')).toBe('Akor ara');
    page.onSearch(
      new CustomEvent('ionInput', { detail: { value: 'sol diyez' } }),
    );
    fixture.detectChanges();
    expect(q('search-capped')).toBeNull();
    page.onSearch(new CustomEvent('ionInput', { detail: { value: 'sol' } }));
    fixture.detectChanges();
    expect(qa('search-result').length).toBe(30);
    expect(text('search-capped')).toBe(
      'İlk 30 sonuç gösteriliyor; aramayı daraltabilirsin.',
    );
  });

  it('the help text follows the left-handed view', async () => {
    await setUp();
    expect(text('how-to-read')).toContain('Soldaki en kalın tel');
    page.setLeftHanded(
      new CustomEvent('ionChange', { detail: { checked: true } }),
    );
    fixture.detectChanges();
    expect(text('how-to-read')).toContain('Sağdaki en kalın tel');
    expect(text('how-to-read')).toContain('Sağda “5. perde”');
  });

  it('"Dinle" strums the shown voicing low to high; "Tek tek çal" plays it slowly', async () => {
    await setUp();
    expect(synths.length).toBe(0); // no audio before a tap
    q('play-strum')!.click();
    await wait(0);
    fixture.detectChanges();
    expect(synths.length).toBe(1);
    expect(synths[0].plucks.map((p) => p.midi)).toEqual([48, 52, 55, 60, 64]);
    expect(page.playing()).toBe('strum');
    expect(q('stop')).not.toBeNull();
    q('stop')!.click();
    fixture.detectChanges();
    expect(page.playing()).toBeNull();

    synths[0].plucks = [];
    q('play-arpeggio')!.click();
    await wait(0);
    const times = synths[0].plucks.map((p) => p.time);
    expect(times[1] - times[0]).toBeGreaterThan(0.2);
  });

  it('stops and disposes the audio when leaving the page', async () => {
    await setUp();
    q('play-strum')!.click();
    await wait(0);
    page.ionViewWillLeave();
    expect(synths[0].disposed).toBe(1);
    expect(page.playing()).toBeNull();
    fixture.destroy();
    expect(synths[0].disposed).toBe(1);
  });

  it('"Solak görünüm" mirrors the diagram and is remembered', async () => {
    await setUp();
    page.setLeftHanded(
      new CustomEvent('ionChange', { detail: { checked: true } }),
    );
    fixture.detectChanges();
    expect(q('chord-diagram')!.getAttribute('data-mirrored')).toBe('true');
    await wait(0);
    expect(await storage.get(CHORD_GUIDE_STORAGE_KEY)).toEqual({
      leftHanded: true,
      favorites: [],
    });
  });

  it('reads stored settings: left-handed and favourites', async () => {
    await setUp({ leftHanded: true, favorites: ['G#', 'D/F#', 'bogus'] });
    expect(q('chord-diagram')!.getAttribute('data-mirrored')).toBe('true');
    expect(text('favorites')).toContain('G♯');
    expect(text('favorites')).toContain('D/F♯');
  });

  it('stars a chord into "Favorilerim"', async () => {
    await setUp();
    expect(q('favorites')).toBeNull();
    page.select('Am');
    fixture.detectChanges();
    q('favorite')!.click();
    fixture.detectChanges();
    expect(text('favorites')).toContain('Am');
    await wait(0);
    expect((await storage.get(CHORD_GUIDE_STORAGE_KEY)).favorites).toEqual([
      'Am',
    ]);
    q('favorite')!.click();
    fixture.detectChanges();
    expect(q('favorites')).toBeNull();
  });

  it('keeps working when the storage fails', async () => {
    storage = new InMemoryStorage();
    spyOn(console, 'error');
    const broken = {
      get: () => Promise.reject(new Error('no storage')),
      set: () => Promise.reject(new Error('no storage')),
    };
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AkorlarPage, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: StorageService, useValue: broken },
        {
          provide: GUITAR_SYNTH_FACTORY,
          useValue: () => new FakeGuitarSynth(),
        },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
    fixture = TestBed.createComponent(AkorlarPage);
    page = fixture.componentInstance;
    fixture.detectChanges();
    await TestBed.inject(ChordGuideStore).load();
    page.setLeftHanded(
      new CustomEvent('ionChange', { detail: { checked: true } }),
    );
    fixture.detectChanges();
    await wait(0);
    expect(page.mirrored()).toBeTrue();
    expect(console.error).toHaveBeenCalled();
  });
});
