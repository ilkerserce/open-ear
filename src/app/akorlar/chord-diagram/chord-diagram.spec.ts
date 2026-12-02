import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ChordEntry, findChord } from '../chord-library';
import { Voicing } from '../chord-theory';
import { ChordDiagramComponent } from './chord-diagram.component';
import { diagramAriaLabel, layoutDiagram } from './chord-diagram.logic';

@Component({
  standalone: true,
  imports: [ChordDiagramComponent],
  template: `<app-chord-diagram
    [voicing]="voicing()"
    [chord]="chord()"
    [mirrored]="mirrored()"
    [label]="'C (Do majör), Konum 1/3'"
  ></app-chord-diagram>`,
})
class HostComponent {
  readonly chord = signal<ChordEntry>(findChord('C')!);
  readonly voicing = signal<Voicing>(findChord('C')!.voicings[0]);
  readonly mirrored = signal(false);
}

describe('ChordDiagram', () => {
  describe('layoutDiagram', () => {
    it('puts the thick low Mi on the left; mirrored puts it on the right', () => {
      const c = findChord('C')!;
      const normal = layoutDiagram(c.voicings[0], c);
      const mirrored = layoutDiagram(c.voicings[0], c, true);
      const xs = normal.columns.map((col) => col.x);
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
      expect(mirrored.columns.map((col) => col.x)).toEqual([...xs].reverse());
      expect(normal.columns[0].strokeWidth).toBeGreaterThan(
        normal.columns[5].strokeWidth,
      );
    });

    it('names the note of each string', () => {
      const c = findChord('C')!;
      expect(
        layoutDiagram(c.voicings[0], c).columns.map((col) => col.note),
      ).toEqual([null, 'Do', 'Mi', 'Sol', 'Do', 'Mi']);
      const g = findChord('G')!;
      expect(
        layoutDiagram(g.voicings[0], g).columns.map((col) => col.note),
      ).toEqual(['Sol', 'Si', 'Re', 'Sol', 'Si', 'Sol']);
    });
  });

  it('aria label lists every string in Turkish', () => {
    const c = findChord('C')!;
    expect(diagramAriaLabel(c.voicings[0], c)).toBe(
      '6. tel: çalma; 5. tel: 3. perde, 3. parmak (yüzük), Do; ' +
        '4. tel: 2. perde, 2. parmak (orta), Mi; 3. tel: açık çal, Sol; ' +
        '2. tel: 1. perde, 1. parmak (işaret), Do; 1. tel: açık çal, Mi',
    );
    const f = findChord('F')!;
    expect(diagramAriaLabel(f.voicings[0], f)).toContain(
      '6. tel: 1. perde, 1. parmak (işaret, barre), Fa',
    );
  });

  describe('rendered SVG', () => {
    let fixture: ComponentFixture<HostComponent>;
    const svg = () =>
      (fixture.nativeElement as HTMLElement).querySelector('svg')!;
    const all = (test: string) =>
      Array.from(svg().querySelectorAll(`[data-test="${test}"]`));
    const attrs = (el: Element, ...names: string[]) =>
      names.map((n) => el.getAttribute(n)).join(':');

    beforeEach(async () => {
      await TestBed.configureTestingModule({
        imports: [HostComponent],
      }).compileComponents();
      fixture = TestBed.createComponent(HostComponent);
      fixture.detectChanges();
    });

    it('C: dots on the right string and fret with finger numbers, × and ○, a nut', () => {
      expect(
        all('dot').map((d) =>
          attrs(d, 'data-string', 'data-fret', 'data-finger'),
        ),
      ).toEqual(['1:3:3', '2:2:2', '4:1:1']);
      expect(all('dot').map((d) => d.textContent!.trim())).toEqual([
        '3',
        '2',
        '1',
      ]);
      expect(
        all('marker').map(
          (m) => `${m.getAttribute('data-string')}${m.textContent!.trim()}`,
        ),
      ).toEqual(['0×', '3○', '5○']);
      expect(all('nut').length).toBe(1);
      expect(all('base-fret').length).toBe(0);
      expect(all('barre').length).toBe(0);
      expect(all('string-name').map((n) => n.textContent!.trim())).toEqual([
        'Mi',
        'La',
        'Re',
        'Sol',
        'Si',
        'Mi',
      ]);
      expect(svg().getAttribute('aria-label')).toMatch(
        /^C \(Do majör\), Konum 1\/3\. 6\. tel: çalma; 5\. tel: 3\. perde/,
      );
    });

    it('dot heights follow the frets', () => {
      const ys = all('dot').map((d) =>
        Number(d.querySelector('circle')!.getAttribute('cy')),
      );
      // frets 3, 2, 1
      expect(ys[0]).toBeGreaterThan(ys[1]);
      expect(ys[1]).toBeGreaterThan(ys[2]);
    });

    it('F: the barre is drawn as one bar across all six strings', () => {
      const f = findChord('F')!;
      fixture.componentInstance.chord.set(f);
      fixture.componentInstance.voicing.set(f.voicings[0]);
      fixture.detectChanges();
      const barres = all('barre');
      expect(barres.length).toBe(1);
      expect(attrs(barres[0], 'data-fret', 'data-from', 'data-to')).toBe(
        '1:0:5',
      );
      expect(barres[0].textContent!.trim()).toBe('1');
      // the strings under the bar get no extra dots; the others do
      expect(
        all('dot').map((d) =>
          attrs(d, 'data-string', 'data-fret', 'data-finger'),
        ),
      ).toEqual(['1:3:3', '2:3:4', '3:2:2']);
    });

    it('a barre chord up the neck shows its base fret label and no nut', () => {
      const bm = findChord('Bm')!;
      const atSeven = bm.voicings.find((v) => v.frets[0] === 7)!; // 7-9-9-7-7-7
      fixture.componentInstance.chord.set(bm);
      fixture.componentInstance.voicing.set(atSeven);
      fixture.detectChanges();
      expect(
        all('base-fret').map((b) => b.textContent!.replace(/\s+/g, ' ').trim()),
      ).toEqual(['7. perde']);
      expect(all('nut').length).toBe(0);
      expect(all('barre').length).toBe(1);
    });

    it('the mirror toggle reverses the string order', () => {
      const xOf = () =>
        all('string-name').map((n) => Number(n.getAttribute('x')));
      const normal = xOf();
      fixture.componentInstance.mirrored.set(true);
      fixture.detectChanges();
      expect(svg().getAttribute('data-mirrored')).toBe('true');
      expect(xOf()).toEqual([...normal].reverse());
      // the low Mi marker (×) moved to the right edge
      const markerX = Number(
        all('marker')
          .find((m) => m.getAttribute('data-string') === '0')!
          .getAttribute('x'),
      );
      expect(markerX).toBe(Math.max(...normal));
      // a base-fret label moves next to the thick string, i.e. to the right
      const bm = findChord('Bm')!;
      fixture.componentInstance.chord.set(bm);
      fixture.componentInstance.voicing.set(
        bm.voicings.find((v) => v.frets[0] === 7)!,
      );
      fixture.detectChanges();
      const label = all('base-fret')[0];
      expect(Number(label.getAttribute('x'))).toBeGreaterThan(
        Math.max(...normal),
      );
      expect(label.classList).toContain('start');
      fixture.componentInstance.mirrored.set(false);
      fixture.detectChanges();
      expect(Number(all('base-fret')[0].getAttribute('x'))).toBeLessThan(
        Math.min(...normal),
      );
    });
  });
});
