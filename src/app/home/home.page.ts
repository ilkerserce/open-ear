import { Component, inject } from '@angular/core';
import { IonicModule } from '@ionic/angular';
import { ExerciseService } from '../exercise/exercise.service';
import { DailyPlanCardComponent } from '../plan/daily-plan-card/daily-plan-card.component';
import { ExerciseSummaryComponent } from './components/exercise-summary/exercise-summary.component';

import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-home',
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss'],
  standalone: true,
  imports: [
    IonicModule,
    ExerciseSummaryComponent,
    DailyPlanCardComponent,
    RouterLink,
  ],
})
export class HomePage {
  private readonly _exerciseService = inject(ExerciseService);

  readonly exerciseList = this._exerciseService.getExerciseList();
}
