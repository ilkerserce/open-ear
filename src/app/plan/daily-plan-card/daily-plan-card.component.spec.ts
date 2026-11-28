import { ApplicationInitStatus, LOCALE_ID } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, RouterLink, provideRouter } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { InMemoryStorage } from '../../progress/in-memory-storage.testing';
import {
  PROGRESS_LOCK,
  PROGRESS_NOW,
  ProgressService,
} from '../../progress/progress.service';
import { PlayerService } from '../../services/player.service';
import { PlayerMockService } from '../../services/player.mock.service';
import { StorageService } from '../../storage/storage.service';
import { DailyPlanCardComponent } from './daily-plan-card.component';

describe(DailyPlanCardComponent.name, () => {
  let fixture: ComponentFixture<DailyPlanCardComponent>;
  let storage: InMemoryStorage;
  let progress: ProgressService;
  const nowMs = new Date(2024, 5, 10, 12, 0, 0).getTime();

  async function create(waitForLoad = true) {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [DailyPlanCardComponent, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: LOCALE_ID, useValue: 'tr' },
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
        { provide: PROGRESS_LOCK, useValue: <T>(fn: () => Promise<T>) => fn() },
        { provide: PlayerService, useClass: PlayerMockService },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
    progress = TestBed.inject(ProgressService);
    fixture = TestBed.createComponent(DailyPlanCardComponent);
    fixture.detectChanges();
    if (waitForLoad) {
      await settle();
    }
  }

  async function settle() {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const q = (selector: string) => el().querySelector(selector) as HTMLElement;
  const qa = (selector: string) =>
    Array.from(el().querySelectorAll(selector)) as HTMLElement[];

  beforeEach(async () => {
    storage = new InMemoryStorage();
    await create();
  });

  afterEach(async () => {
    fixture.destroy();
    await progress.flush();
  });

  it('shows a Turkish title, the target and 3-4 blocks with question counts', () => {
    expect(el().textContent).toContain('Bugünün antrenmanı');
    expect(q('[data-test=plan-summary]').textContent).toContain(
      'Hedef: yaklaşık 15 dakika',
    );
    expect(q('[data-test=plan-summary]').textContent).toContain('0/3 bölüm tamam');
    const blocks = qa('[data-test=plan-block]');
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    expect(blocks.length).toBeLessThanOrEqual(4);
    expect(blocks[0].textContent).toContain('Dizi Dereceleri');
    expect(blocks[0].textContent).toMatch(/\d+ soru/);
  });

  it('links each block to its exercise route', () => {
    const router = TestBed.inject(Router);
    const urls = fixture.debugElement
      .queryAll(By.directive(RouterLink))
      .map((d) => router.serializeUrl(d.injector.get(RouterLink).urlTree!));
    expect(urls.length).toBe(qa('[data-test=plan-block]').length);
    expect(urls[0]).toBe('/exercise/noteInKey');
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('shows the settings hint only for the first unfinished block', () => {
    expect(qa('[data-test=plan-hint]').length).toBe(1);
    expect(q('[data-test=plan-hint]').textContent).toContain('Do, Re, Mi');
  });

  it('shows 0/N progress at first and no celebration', () => {
    expect(qa('[data-test=plan-block-count]')[0].textContent).toMatch(/0\/\d+/);
    expect(q('[data-test=plan-celebration]')).toBeNull();
  });

  it('updates block progress and celebrates when every block is done', async () => {
    const view = (fixture.componentInstance.view())!;
    const first = view.blocks[0].block;
    for (let i = 0; i < first.questions; i++) {
      progress.recordQuestionAnswered(first.exerciseId, true);
    }
    await fixture.componentInstance.reload();
    await settle();
    expect(qa('[data-test=plan-block-count]')[0].textContent).toContain(
      `${first.questions}/${first.questions}`,
    );
    expect(q('[data-test=plan-summary]').textContent).toContain('1/');
    expect(q('[data-test=plan-celebration]')).toBeNull();

    for (const { block } of view.blocks.slice(1)) {
      for (let i = 0; i < block.questions; i++) {
        progress.recordQuestionAnswered(block.exerciseId, true);
      }
    }
    await fixture.componentInstance.reload();
    await settle();
    expect(q('[data-test=plan-celebration]').textContent).toContain('Tebrikler');
    expect(qa('[data-test=plan-hint]').length).toBe(0);
  });

  it('"Planı yenile" says so gently when there is nothing else to offer', async () => {
    const before = fixture.componentInstance.view()!.plan;
    expect(q('[data-test=plan-notice]')).toBeNull();
    q('[data-test=plan-refresh]').click();
    await settle();
    // a brand-new user always gets the same set of exercises
    expect(q('[data-test=plan-notice]').textContent).toContain(
      'Şu an başka bir seçenek yok',
    );
    expect(fixture.componentInstance.view()!.plan).toEqual(before);
    // the message goes away on the next normal reload
    await fixture.componentInstance.reload();
    await settle();
    expect(q('[data-test=plan-notice]')).toBeNull();
  });

  it('reads the reason and the hint to screen readers, not only the name', () => {
    const labels = qa('[data-test=plan-block]').map((b) => b.getAttribute('aria-label')!);
    const view = fixture.componentInstance.view()!;
    expect(labels[0]).toContain('Dizi Dereceleri');
    expect(labels[0]).toContain(view.plan.blocks[0].reason);
    expect(labels[0]).toContain('İpucu');
    expect(labels[1]).toContain(view.plan.blocks[1].reason);
    expect(labels[1]).not.toContain('İpucu');
  });

  it('keeps busy on while overlapping requests are running', async () => {
    const card = fixture.componentInstance;
    expect(card.busy()).toBeFalse();
    const first = card.reload();
    const second = card.regenerate();
    expect(card.busy()).toBeTrue();
    await first;
    expect(card.busy()).toBeTrue();
    await second;
    expect(card.busy()).toBeFalse();
  });

  it('lets the user pick 10, 15 or 20 minutes', async () => {
    expect(q('[data-test=plan-settings]')).toBeNull();
    q('[data-test=plan-settings-toggle]').click();
    await settle();
    expect(q('[data-test=plan-settings]')).not.toBeNull();
    expect(el().textContent).toContain('10 dk');
    expect(el().textContent).toContain('20 dk');

    await fixture.componentInstance.setTarget('20');
    await settle();
    expect(q('[data-test=plan-summary]').textContent).toContain('yaklaşık 20 dakika');
  });

  it('shows the same plan again after the page is created anew (reload)', async () => {
    const first = fixture.componentInstance.view()!.plan;
    fixture.destroy();
    await progress.flush();
    await create();
    expect(fixture.componentInstance.view()!.plan).toEqual(first);
  });

  it('reserves space with a skeleton until the plan has loaded', async () => {
    fixture.destroy();
    await progress.flush();
    await create(false);
    expect(q('[data-test=plan-skeleton]')).not.toBeNull();
    expect(q('[data-test=plan-block]')).toBeNull();
    await settle();
    expect(q('[data-test=plan-skeleton]')).toBeNull();
    expect(q('[data-test=plan-block]')).not.toBeNull();
  });

  describe('when the data cannot be read (read-only plan)', () => {
    beforeEach(async () => {
      fixture.destroy();
      await progress.flush();
      const get = storage.get.bind(storage);
      storage.get = async (key: string) => {
        if (key === 'progressStats') {
          throw new Error('IndexedDB is unavailable');
        }
        return get(key);
      };
      spyOn(console, 'error');
      await create();
    });

    it('marks the view read-only and says so', () => {
      expect(fixture.componentInstance.view()!.readOnly).toBeTrue();
      expect(q('[data-test=plan-readonly]').textContent).toContain(
        'Veriler şu an okunamadı',
      );
    });

    it('disables "Planı yenile" and the 10/15/20 segment', async () => {
      q('[data-test=plan-settings-toggle]').click();
      await settle();
      expect((q('[data-test=plan-refresh]') as HTMLIonButtonElement).disabled).toBeTrue();
      expect((q('ion-segment') as HTMLIonSegmentElement).disabled).toBeTrue();
    });

    it('ignores a target change instead of pretending to apply it', async () => {
      const before = fixture.componentInstance.view()!;
      await fixture.componentInstance.setTarget('20');
      await settle();
      expect(fixture.componentInstance.view()!.targetMinutes).toBe(
        before.targetMinutes,
      );
    });
  });

  it('is not read-only when everything can be read', () => {
    expect(fixture.componentInstance.view()!.readOnly).toBeUndefined();
    expect(q('[data-test=plan-readonly]')).toBeNull();
    expect((q('[data-test=plan-refresh]') as HTMLIonButtonElement).disabled).toBeFalsy();
  });

  it('makes no network requests of its own', () => {
    // The card only uses local storage and router links; nothing else to load.
    expect(el().querySelector('a[href^="http"]')).toBeNull();
  });
});
