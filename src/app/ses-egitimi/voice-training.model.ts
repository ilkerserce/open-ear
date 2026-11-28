/**
 * "Ses Eğitimi" (voice training): modes, settings and the stored vocal range.
 * Pure data and sanitizers (no Angular).
 */
import {
  SING_TOLERANCE_CENTS,
  SingTolerance,
} from '../services/pitch/sing-judge';

export type VoiceMode = 'range' | 'long-note' | 'scale' | 'jumps' | 'free';

export const VOICE_MODES: readonly VoiceMode[] = [
  'range',
  'long-note',
  'scale',
  'jumps',
  'free',
];

export type VoiceTempo = 'slow' | 'medium' | 'fast';
export const TEMPO_BPM: Record<VoiceTempo, number> = {
  slow: 60,
  medium: 80,
  fast: 100,
};

export type HoldSeconds = 3 | 5 | 8;
export const HOLD_SECONDS_OPTIONS: readonly HoldSeconds[] = [3, 5, 8];

export type ScalePatternId = 'three' | 'five' | 'octave';
export type IntervalGroupId = 'steps' | 'thirds' | 'fourths-fifths' | 'octave';
export const INTERVAL_GROUP_IDS: readonly IntervalGroupId[] = [
  'steps',
  'thirds',
  'fourths-fifths',
  'octave',
];

export interface VoiceSettings {
  tolerance: SingTolerance;
  tempo: VoiceTempo;
  holdSeconds: HoldSeconds;
  /** Play the target(s) on the piano before the user sings. */
  listenFirst: boolean;
  /** Count a note sung in another octave as right (targets are still placed in the user's range). */
  octaveAgnostic: boolean;
  /** The user wears headphones: a soft guide tone may sound while singing. */
  headphones: boolean;
  scalePattern: ScalePatternId;
  intervalGroups: IntervalGroupId[];
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  tolerance: 'easy',
  tempo: 'slow',
  holdSeconds: 5,
  listenFirst: true,
  octaveAgnostic: true,
  headphones: false,
  scalePattern: 'five',
  intervalGroups: ['steps'],
};

export function toleranceCentsOf(settings: Pick<VoiceSettings, 'tolerance'>) {
  return SING_TOLERANCE_CENTS[settings.tolerance];
}

function oneOf<T>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

/** Whatever was stored (possibly by an older/newer version or corrupted) as valid settings. */
export function sanitizeVoiceSettings(raw: unknown): VoiceSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_VOICE_SETTINGS;
  const groups = Array.isArray(r['intervalGroups'])
    ? INTERVAL_GROUP_IDS.filter((id) =>
        (r['intervalGroups'] as unknown[]).includes(id),
      )
    : [];
  return {
    tolerance: oneOf(r['tolerance'], ['easy', 'medium', 'hard'], d.tolerance),
    tempo: oneOf(r['tempo'], ['slow', 'medium', 'fast'], d.tempo),
    holdSeconds: oneOf(r['holdSeconds'], HOLD_SECONDS_OPTIONS, d.holdSeconds),
    listenFirst:
      typeof r['listenFirst'] === 'boolean' ? r['listenFirst'] : d.listenFirst,
    octaveAgnostic:
      typeof r['octaveAgnostic'] === 'boolean'
        ? r['octaveAgnostic']
        : d.octaveAgnostic,
    headphones:
      typeof r['headphones'] === 'boolean' ? r['headphones'] : d.headphones,
    scalePattern: oneOf(
      r['scalePattern'],
      ['three', 'five', 'octave'],
      d.scalePattern,
    ),
    intervalGroups: groups.length ? groups : [...d.intervalGroups],
  };
}

/** The user's comfortable singing range (MIDI note numbers, inclusive). */
export interface VoiceRange {
  low: number;
  high: number;
  source: 'measured' | 'preset-low' | 'preset-high';
  savedAt: number;
}

/** Limits of what a range may be: C2 … C6. */
export const RANGE_LIMITS = { low: 36, high: 84 } as const;
/** A range must span at least this many semitones (the shortest scale pattern needs 4). */
export const MIN_RANGE_SPAN = 5;

export const RANGE_PRESETS: Record<
  'preset-low' | 'preset-high',
  { low: number; high: number; label: string; description: string }
> = {
  'preset-low': {
    low: 45, // A2
    high: 62, // D4
    label: 'Kalın ses',
    description: 'Çoğu erkek sesi',
  },
  'preset-high': {
    low: 57, // A3
    high: 74, // D5
    label: 'İnce ses',
    description: 'Çoğu kadın ve çocuk sesi',
  },
};

export function sanitizeVoiceRange(raw: unknown): VoiceRange | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const low = r['low'];
  const high = r['high'];
  if (
    typeof low !== 'number' ||
    typeof high !== 'number' ||
    !Number.isInteger(low) ||
    !Number.isInteger(high) ||
    low < RANGE_LIMITS.low ||
    high > RANGE_LIMITS.high ||
    high - low < MIN_RANGE_SPAN
  ) {
    return null;
  }
  return {
    low,
    high,
    source: oneOf(
      r['source'],
      ['measured', 'preset-low', 'preset-high'] as const,
      'measured',
    ),
    savedAt: typeof r['savedAt'] === 'number' ? r['savedAt'] : 0,
  };
}

export const VOICE_SETTINGS_STORAGE_KEY = 'voiceTrainingSettings';
export const VOICE_RANGE_STORAGE_KEY = 'voiceTrainingRange';
