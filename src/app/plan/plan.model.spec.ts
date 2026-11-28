import { StoredPlanState, sanitizePlanState } from './plan.model';

describe('sanitizePlanState', () => {
  const state: StoredPlanState = {
    version: 1,
    targetMinutes: 15,
    passedIds: ['noteInKey', 'interval', 'chordInKey', 'rhythm'],
    variation: 2,
    seenResetCount: 0,
    plan: {
      day: '2024-06-10',
      createdAt: 1_718_000_000_000,
      targetMinutes: 15,
      variation: 2,
      blocks: [
        {
          exerciseId: 'chordTypeInKey',
          kind: 'main',
          questions: 30,
          reason: 'Ana konu.',
          baseline: 4,
        },
        {
          exerciseId: 'rhythm',
          kind: 'variety',
          questions: 10,
          reason: 'Ritim.',
          baseline: 0,
        },
        {
          exerciseId: 'noteInKey',
          kind: 'extra',
          questions: 10,
          reason: 'Tekrar.',
          baseline: 2,
        },
        {
          exerciseId: 'singBack',
          kind: 'side',
          questions: 5,
          reason: 'İsteğe bağlı: ...',
          hint: 'Kulaklık tak.',
          baseline: 1,
          optional: true,
        },
      ],
    },
  };

  it('keeps a stored plan with an optional side block unchanged (including "optional")', () => {
    const roundTrip = sanitizePlanState(JSON.parse(JSON.stringify(state)));
    expect(roundTrip).toEqual(state);
    expect(roundTrip.plan!.blocks[3].optional).toBeTrue();
  });

  it('keeps "optional" only when it is exactly true', () => {
    const raw = JSON.parse(JSON.stringify(state));
    raw.plan.blocks[3].optional = 'yes';
    raw.plan.blocks[0].optional = false;
    const blocks = sanitizePlanState(raw).plan!.blocks;
    expect('optional' in blocks[3]).toBeFalse();
    expect('optional' in blocks[0]).toBeFalse();
  });

  it('still rejects an unknown block kind', () => {
    const raw = JSON.parse(JSON.stringify(state));
    raw.plan.blocks[3].kind = 'bonus';
    expect(sanitizePlanState(raw).plan).toBeNull();
  });
});
