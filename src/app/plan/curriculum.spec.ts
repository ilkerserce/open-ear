import { TestBed } from '@angular/core/testing';
import { IonicModule } from '@ionic/angular';
import { ExerciseService } from '../exercise/exercise.service';
import { routes } from '../routes';
import { CURRICULUM, CurriculumStep, routeOf } from './curriculum';

/** Problems found in a curriculum, checked against what the app really contains. */
function findProblems(
  curriculum: readonly CurriculumStep[],
  exerciseIds: readonly string[],
  topLevelPaths: readonly string[],
): string[] {
  const problems: string[] = [];
  for (const step of curriculum) {
    if (!step.route) {
      if (!exerciseIds.includes(step.exerciseId)) {
        problems.push(`no such exercise: ${step.exerciseId}`);
      }
      continue;
    }
    if (!step.title) {
      problems.push(`standalone step without a title: ${step.exerciseId}`);
    }
    const firstSegment = step.route.split('/').filter(Boolean)[0];
    if (!step.route.startsWith('/') || !topLevelPaths.includes(firstSegment)) {
      problems.push(`no such route: ${step.route}`);
    }
  }
  return problems;
}

describe('CURRICULUM against the real app', () => {
  let exerciseIds: string[];
  const topLevelPaths = routes
    .map((r) => (r.path ?? '').split('/')[0])
    .filter((p) => p.length > 0);

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [IonicModule.forRoot()] });
    // The REAL registry, not a copy of the curriculum
    exerciseIds = TestBed.inject(ExerciseService)
      .getExerciseList()
      .map((e) => e.id);
  });

  it('only refers to exercises that exist in ExerciseService (no id typos)', () => {
    expect(findProblems(CURRICULUM, exerciseIds, topLevelPaths)).toEqual([]);
  });

  it('has unique ids and a route for every step', () => {
    const ids = CURRICULUM.map((s) => s.exerciseId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of CURRICULUM) {
      expect(routeOf(step).startsWith('/')).toBeTrue();
    }
  });

  it('the check really catches a typo and a bad standalone route', () => {
    const typo: CurriculumStep = {
      exerciseId: 'notInKey',
      why: 'x',
      secondsPerQuestion: 10,
    };
    const badRoute: CurriculumStep = {
      exerciseId: 'soyle',
      why: 'x',
      secondsPerQuestion: 10,
      route: '/yok-boyle-sayfa',
      title: 'Söyle',
    };
    const goodRoute: CurriculumStep = {
      ...badRoute,
      route: '/akort',
    };
    expect(findProblems([typo], exerciseIds, topLevelPaths).length).toBe(1);
    expect(findProblems([badRoute], exerciseIds, topLevelPaths).length).toBe(1);
    expect(findProblems([goodRoute], exerciseIds, topLevelPaths)).toEqual([]);
  });
});
