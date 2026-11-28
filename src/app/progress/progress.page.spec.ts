import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { StorageService } from '../storage/storage.service';
import { InMemoryStorage } from './in-memory-storage.testing';
import { ProgressPage } from './progress.page';
import { PROGRESS_LOCK, ProgressService } from './progress.service';
import { VOICE_TRAINING_PROGRESS_ID } from './standalone-activities';

describe('ProgressPage exercise names', () => {
  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [ProgressPage, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: StorageService, useValue: new InMemoryStorage() },
        {
          provide: PROGRESS_LOCK,
          useValue: (fn: () => Promise<unknown>) => fn(),
        },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('shows standalone pages (Ses Eğitimi) by name, registry exercises as before, and hides unknown ids', async () => {
    const progress = TestBed.inject(ProgressService);
    progress.recordQuestionAnswered(VOICE_TRAINING_PROGRESS_ID, true);
    progress.recordQuestionAnswered(VOICE_TRAINING_PROGRESS_ID, false);
    progress.recordQuestionAnswered('noteInKey', true);
    progress.recordQuestionAnswered('someDeletedExercise', true);

    const fixture = TestBed.createComponent(ProgressPage);
    await fixture.componentInstance.refresh();
    fixture.detectChanges();

    const rows = fixture.componentInstance.exerciseRows();
    expect(
      rows.map((r) => [r.id, r.name, r.questions, r.accuracyPercent]),
    ).toEqual(
      jasmine.arrayWithExactContents([
        [VOICE_TRAINING_PROGRESS_ID, 'Ses Eğitimi', 2, 50],
        ['noteInKey', 'Dizi Dereceleri', 1, 100],
      ]),
    );
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Ses Eğitimi',
    );
    fixture.destroy();
  });
});
