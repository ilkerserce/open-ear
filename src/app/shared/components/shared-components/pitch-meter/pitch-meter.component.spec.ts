import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PitchMeterComponent, tuningOf } from './pitch-meter.component';

describe('PitchMeterComponent', () => {
  let fixture: ComponentFixture<PitchMeterComponent>;

  beforeEach(() => {
    fixture = TestBed.createComponent(PitchMeterComponent);
  });

  function render(cents: number | null, inTuneCents = 25): HTMLElement {
    fixture.componentRef.setInput('cents', cents);
    fixture.componentRef.setInput('inTuneCents', inTuneCents);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const activeWord = (el: HTMLElement) =>
    el.querySelector('.meter-words .active')?.textContent ?? null;

  it('tuningOf: within the zone is "in tune", outside it flat or sharp', () => {
    expect(tuningOf(-26, 25)).toBe('flat');
    expect(tuningOf(-25, 25)).toBe('in-tune');
    expect(tuningOf(0, 15)).toBe('in-tune');
    expect(tuningOf(15.4, 15)).toBe('in-tune');
    expect(tuningOf(16, 15)).toBe('sharp');
  });

  it('shows the needle and the matching word', () => {
    let el = render(-40);
    expect(activeWord(el)).toBe('Pes');
    expect((el.querySelector('.needle') as HTMLElement).style.left).toBe('10%');
    el = render(3);
    expect(activeWord(el)).toBe('Tam');
    expect(el.querySelector('.meter')!.classList).toContain('in-tune');
    el = render(80); // clamped to the end of the bar
    expect(activeWord(el)).toBe('Tiz');
    expect((el.querySelector('.needle') as HTMLElement).style.left).toBe(
      '100%',
    );
  });

  it('sizes the green zone from the tolerance and hides the needle without a reading', () => {
    const el = render(null, 15);
    const zone = el.querySelector('.in-tune-zone') as HTMLElement;
    expect(zone.style.left).toBe('35%');
    expect(zone.style.width).toBe('30%');
    expect(el.querySelector('.needle')!.classList).toContain('hidden');
    expect(activeWord(el)).toBeNull();
    expect(
      el.querySelector('[role="meter"]')!.getAttribute('aria-valuenow'),
    ).toBeNull();
  });

  it('can show a wider range (e.g. the distance to a target with a ±50 cents tolerance)', () => {
    fixture.componentRef.setInput('rangeCents', 100);
    const el = render(-80, 50);
    const zone = el.querySelector('.in-tune-zone') as HTMLElement;
    expect(zone.style.left).toBe('25%');
    expect(zone.style.width).toBe('50%');
    expect((el.querySelector('.needle') as HTMLElement).style.left).toBe('10%');
    expect(activeWord(el)).toBe('Pes');
    expect(
      el.querySelector('[role="meter"]')!.getAttribute('aria-valuemin'),
    ).toBe('-100');
  });
});
