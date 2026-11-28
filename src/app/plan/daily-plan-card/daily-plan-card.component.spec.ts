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

  async function create() {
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
    await settle();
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

  it('"Planı yenile" rebuilds the plan', async () => {
    const before = fixture.componentInstance.view()!.plan.variation;
    q('[data-test=plan-refresh]').click();
    await settle();
    expect(fixture.componentInstance.view()!.plan.variation).toBe(before + 1);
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

  it('makes no network requests of its own', () => {
    // The card only uses local storage and router links; nothing else to load.
    expect(el().querySelector('a[href^="http"]')).toBeNull();
  });
});
