/**
 * Builds src/app/akorlar/guitar-chords.data.ts from the guitar chord database of
 * @tombatossals/chords-db 0.5.1 (MIT, Copyright (c) 2016 David Rubert; the licence is kept in
 * src/app/akorlar/LICENSE-chords-db.txt).
 *
 * The package is NOT a dependency of the app. To regenerate:
 *   npm pack @tombatossals/chords-db@0.5.1   (in an empty scratch folder), extract it, then
 *   node build-tools/generate-guitar-chords.ts <path to package/lib/guitar.json>
 *   npx prettier --write src/app/akorlar/guitar-chords.data.ts
 * (Node 24 runs TypeScript directly.)
 *
 * Every position is checked with the same rules the unit tests use (chord-theory.ts):
 * - right notes: only chord tones, all required tones, the root (or the named bass) lowest;
 * - playable fingering: fingers 1-4, barres over contiguous strings, ≤ 4 frets (5 = stretch).
 * A position whose only fault is a wrong lowest note is fixed by muting the low strings below the
 * root (e.g. a C barre 3-3-5-5-5-3 becomes x-3-5-5-5-3), if the result passes every check.
 * Anything else that fails is dropped. Power chords ("5") are not in the database; they are built
 * from movable shapes (powerChordVoicings).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHORD_TYPE_IDS,
  MUTED,
  STRING_COUNT,
  baseFretOf,
  lowestFret,
  powerChordVoicings,
  soundingMidi,
  validateNotes,
  validatePlayability,
  validateVoicing,
  type ChordSpec,
  type ChordTypeId,
  type Voicing,
} from '../src/app/akorlar/chord-theory.ts';

const MAX_POSITIONS = 5;

const LETTER_PC: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function parseNote(name: string): number {
  const base = LETTER_PC[name[0]];
  if (base === undefined) {
    throw new Error(`bad note ${name}`);
  }
  let pc = base;
  for (const ch of name.slice(1)) {
    if (ch === '#') pc++;
    else if (ch === 'b') pc--;
    else throw new Error(`bad note ${name}`);
  }
  return (pc + 12) % 12;
}

/** Canonical open shapes for the first chords a beginner learns: these come first, exactly. */
const CANONICAL_FIRST: Array<{
  root: string;
  type: ChordTypeId;
  frets: string;
  fingers: string;
}> = [
  { root: 'C', type: 'major', frets: 'x32010', fingers: '032010' },
  { root: 'G', type: 'major', frets: '320003', fingers: '210003' },
  { root: 'D', type: 'major', frets: 'xx0232', fingers: '000132' },
  { root: 'E', type: 'minor', frets: '022000', fingers: '023000' },
  { root: 'A', type: 'minor', frets: 'x02210', fingers: '002310' },
  { root: 'E', type: 'major', frets: '022100', fingers: '023100' },
  { root: 'A', type: 'major', frets: 'x02220', fingers: '001230' },
  { root: 'D', type: 'minor', frets: 'xx0231', fingers: '000231' },
  { root: 'F', type: 'major', frets: '133211', fingers: '134211' },
  { root: 'B', type: '7', frets: 'x21202', fingers: '021304' },
  { root: 'C', type: 'maj7', frets: 'x32000', fingers: '032000' },
  { root: 'G', type: '7', frets: '320001', fingers: '320001' },
  { root: 'E', type: '7', frets: '020100', fingers: '020100' },
  { root: 'A', type: 'sus4', frets: 'x02230', fingers: '001230' },
];

/**
 * Hand-written movable shapes for chords left with fewer than 2 positions after cleaning.
 * They pass the same checks as everything else.
 */
const EXTRA: Array<{
  root: string;
  type: ChordTypeId;
  frets: string;
  fingers: string;
}> = [
  // C♯ augmented, 5th-string root shape (C♯ F A C♯)
  { root: 'C#', type: 'aug', frets: 'x4322x', fingers: '032110' },
];

const shortVoicing = (frets: string, fingers: string): Voicing => ({
  frets: [...frets].map((c) => (c === 'x' ? MUTED : Number(c))),
  fingers: [...fingers].map(Number),
});

interface DbPosition {
  frets: number[];
  fingers: number[];
  baseFret: number;
  barres: number[];
  midi?: number[];
}

interface DbChord {
  key: string;
  suffix: string;
  positions: DbPosition[];
}

function toVoicing(p: DbPosition): Voicing {
  return {
    frets: p.frets.map((f) =>
      f < 0 ? MUTED : f === 0 ? 0 : f + p.baseFret - 1,
    ),
    fingers: p.frets.map((f, i) => (f > 0 ? p.fingers[i] : 0)),
  };
}

/** Mutes the low strings below the first note of the right bass, if that alone fixes it. */
function fixBass(v: Voicing, spec: ChordSpec): Voicing | null {
  const bass = spec.bass ?? spec.root;
  const midi = soundingMidi(v.frets);
  const first = midi.findIndex((m) => m !== null && (m - bass) % 12 === 0);
  if (first <= 0) {
    return null;
  }
  const frets = v.frets.map((f, i) => (i < first ? MUTED : f));
  const fingers = v.fingers.map((f, i) => (i < first ? 0 : f));
  const fixed = { frets, fingers };
  return validateVoicing(fixed, spec).length ? null : fixed;
}

const key = (v: Voicing) => v.frets.join(',');

function main() {
  const source = process.argv[2];
  if (!source) {
    console.error(
      'usage: node build-tools/generate-guitar-chords.ts <guitar.json>',
    );
    process.exit(1);
  }
  const db = JSON.parse(readFileSync(source, 'utf8'));
  const report = {
    sourcePositions: 0,
    shipped: 0,
    fixedBass: 0,
    dropped: [] as string[],
    duplicates: 0,
    overflow: 0,
    generatedPower: 0,
    extraAdded: 0,
    droppedChords: [] as string[],
    canonicalInserted: [] as string[],
  };

  interface Entry {
    spec: ChordSpec;
    /** Slash chords: the bass as the source spells it ("F#", "Bb"). */
    bassName?: string;
    voicings: Voicing[];
  }
  const entries: Entry[] = [];

  const typeOfSuffix = (
    suffix: string,
  ): { type: ChordTypeId; bass?: number; bassName?: string } | null => {
    if (suffix.includes('/')) {
      const [type, bass] = suffix.split('/');
      return {
        type: type === 'm' ? 'minor' : 'major',
        bass: parseNote(bass),
        bassName: bass,
      };
    }
    return (CHORD_TYPE_IDS as readonly string[]).includes(suffix)
      ? { type: suffix as ChordTypeId }
      : null;
  };

  for (const dbKey of Object.keys(db.chords)) {
    for (const chord of db.chords[dbKey] as DbChord[]) {
      const parsed = typeOfSuffix(chord.suffix);
      if (!parsed) {
        continue; // chord types the guide does not cover (11, 13, alt, …)
      }
      const spec: ChordSpec =
        parsed.bass === undefined
          ? { root: parseNote(chord.key), type: parsed.type }
          : {
              root: parseNote(chord.key),
              type: parsed.type,
              bass: parsed.bass,
            };
      const name = `${chord.key}${chord.suffix}`;
      const accepted: Voicing[] = [];
      chord.positions.forEach((p, index) => {
        report.sourcePositions++;
        let v = toVoicing(p);
        const errors = validateVoicing(v, spec);
        if (errors.length) {
          const onlyBass = errors.every((e) => e.startsWith('lowest note'));
          const fixed = onlyBass ? fixBass(v, spec) : null;
          if (!fixed) {
            report.dropped.push(
              `${name} #${index + 1} ${v.frets.map((f) => (f < 0 ? 'x' : f)).join('-')}: ${errors.join('; ')}`,
            );
            return;
          }
          report.fixedBass++;
          v = fixed;
        }
        if (accepted.some((a) => key(a) === key(v))) {
          report.duplicates++;
          return;
        }
        accepted.push(v);
      });
      if (accepted.length) {
        entries.push({ spec, bassName: parsed.bassName, voicings: accepted });
      } else {
        report.droppedChords.push(name);
      }
    }
  }

  // power chords
  for (let root = 0; root < 12; root++) {
    const spec: ChordSpec = { root, type: '5' };
    const voicings = powerChordVoicings(root);
    for (const v of voicings) {
      const errors = validateVoicing(v, spec);
      if (errors.length) {
        throw new Error(`power chord ${root}: ${errors.join('; ')}`);
      }
    }
    report.generatedPower += voicings.length;
    entries.push({ spec, voicings });
  }

  for (const x of EXTRA) {
    const spec: ChordSpec = { root: parseNote(x.root), type: x.type };
    const entry = entries.find(
      (e) =>
        e.spec.root === spec.root &&
        e.spec.type === spec.type &&
        e.spec.bass === undefined,
    )!;
    const v = shortVoicing(x.frets, x.fingers);
    const errors = validateVoicing(v, spec);
    if (errors.length) {
      throw new Error(`extra ${x.root}${x.type}: ${errors.join('; ')}`);
    }
    if (!entry.voicings.some((a) => key(a) === key(v))) {
      entry.voicings.push(v);
      report.extraAdded++;
    }
  }

  // canonical beginner shapes first
  for (const c of CANONICAL_FIRST) {
    const spec: ChordSpec = { root: parseNote(c.root), type: c.type };
    const entry = entries.find(
      (e) =>
        e.spec.root === spec.root &&
        e.spec.type === spec.type &&
        e.spec.bass === undefined,
    )!;
    const canonical = shortVoicing(c.frets, c.fingers);
    const errors = validateVoicing(canonical, spec);
    if (errors.length) {
      throw new Error(`canonical ${c.root}${c.type}: ${errors.join('; ')}`);
    }
    const existing = entry.voicings.find((v) => key(v) === key(canonical));
    if (!existing || existing.fingers.join() !== canonical.fingers.join()) {
      report.canonicalInserted.push(`${c.root} ${c.type} ${c.frets}`);
    }
    entry.voicings = [
      canonical,
      ...entry.voicings.filter((v) => key(v) !== key(canonical)),
    ];
  }

  // order: lowest position first (the canonical shapes already are), at most MAX_POSITIONS
  for (const entry of entries) {
    const [first, ...rest] = entry.voicings;
    const sorted = [first, ...rest].sort(
      (a, b) =>
        lowestFret(a.frets) - lowestFret(b.frets) ||
        baseFretOf(a.frets) - baseFretOf(b.frets),
    );
    // keep a canonical shape at the very front even if another shape starts lower
    const canonical = CANONICAL_FIRST.some(
      (c) =>
        parseNote(c.root) === entry.spec.root &&
        c.type === entry.spec.type &&
        entry.spec.bass === undefined,
    );
    entry.voicings = canonical
      ? [first, ...sorted.filter((v) => v !== first)]
      : sorted;
    if (entry.voicings.length > MAX_POSITIONS) {
      report.overflow += entry.voicings.length - MAX_POSITIONS;
      entry.voicings = entry.voicings.slice(0, MAX_POSITIONS);
    }
    report.shipped += entry.voicings.length;
  }

  const thin = entries.filter((e) => e.voicings.length < 2);
  const stretches = entries.flatMap((e) =>
    e.voicings.filter((v) => validatePlayability(v).stretch),
  );
  const noteFails = entries.flatMap((e) =>
    e.voicings.filter((v) => validateNotes(v, e.spec).length),
  );
  if (noteFails.length) {
    throw new Error('internal: a shipped voicing fails');
  }

  const fretText = (v: Voicing) =>
    v.frets.map((f) => (f === MUTED ? 'x' : String(f))).join(',');
  const lines = entries
    .sort(
      (a, b) =>
        a.spec.root - b.spec.root ||
        (a.spec.bass === undefined ? 0 : 1) -
          (b.spec.bass === undefined ? 0 : 1) ||
        CHORD_TYPE_IDS.indexOf(a.spec.type) -
          CHORD_TYPE_IDS.indexOf(b.spec.type) ||
        (a.spec.bass ?? 0) - (b.spec.bass ?? 0),
    )
    .map((e) => {
      const voicings = e.voicings
        .map((v) => `['${fretText(v)}', '${v.fingers.join('')}']`)
        .join(', ');
      const bass =
        e.spec.bass === undefined
          ? ''
          : `, bass: ${e.spec.bass}, bassName: '${e.bassName}'`;
      return `  { root: ${e.spec.root}, type: '${e.spec.type}'${bass}, voicings: [${voicings}] },`;
    });

  const here = dirname(fileURLToPath(import.meta.url));
  const out = join(here, '../src/app/akorlar/guitar-chords.data.ts');
  writeFileSync(
    out,
    `/* eslint-disable */
// GENERATED by build-tools/generate-guitar-chords.ts. Do not edit by hand.
// Source: @tombatossals/chords-db 0.5.1, guitar.json (MIT License, Copyright (c) 2016 David Rubert;
// see LICENSE-chords-db.txt next to this file). Cleaned and checked with chord-theory.ts; power
// chords ("5") are generated from movable shapes.
//
// Each voicing: [frets from the 6th (low Mi) to the 1st string, x = not played; fingers, 0 = none].
import { RawChord } from './chord-library';

export const GUITAR_CHORD_DATA: readonly RawChord[] = [
${lines.join('\n')}
];
`,
  );

  console.log(
    JSON.stringify(
      {
        ...report,
        droppedCount: report.dropped.length,
        chords: entries.length,
        thin: thin.map(
          (e) =>
            `${e.spec.root}${e.spec.type}/${e.spec.bass ?? ''}:${e.voicings.length}`,
        ),
        stretches: stretches.length,
        positionsPerChord: entries.reduce<Record<number, number>>((acc, e) => {
          acc[e.voicings.length] = (acc[e.voicings.length] ?? 0) + 1;
          return acc;
        }, {}),
      },
      null,
      2,
    ),
  );
  void STRING_COUNT;
}

main();
