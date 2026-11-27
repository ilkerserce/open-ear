import { Mode, RomanNumeralChordSymbol } from '../../utility';
import { ModalAnalysis } from '../utility/settings/modal-analysis';

export interface ProgressionDescriptor {
  romanNumerals: RomanNumeralChordSymbol[];
  name?: string;
  mode?: Mode; // default: major
  analysis?: ModalAnalysis; // default: tonic-1
}

export const commonProgressionDescriptorList: ProgressionDescriptor[] = [
  // Diatonic Major progressions
  {
    romanNumerals: ['I', 'V', 'I'],
    name: 'Tam Kadans (Majör)',
  },
  {
    romanNumerals: ['I', 'IV', 'I'],
    name: 'Plagal Kadans',
  },
  {
    romanNumerals: ['I', 'IV', 'V', 'I'],
    name: 'Klasik Kadans',
  },
  {
    romanNumerals: ['I', 'IV', 'V', 'IV'],
  },
  {
    romanNumerals: ['I', 'V', 'IV', 'V'],
  },
  {
    romanNumerals: ['I', 'V', 'IV', 'I'],
    name: 'Blues Kadansı',
  },
  {
    romanNumerals: ['I', 'V', 'vi', 'IV'],
    name: 'Axis (iyimser)',
  },
  {
    romanNumerals: ['IV', 'I', 'V', 'vi'],
    name: 'Axis',
  },
  {
    romanNumerals: ['I', 'IV', 'vi', 'V'],
  },
  {
    romanNumerals: ['I', 'vi', 'IV', 'V'],
    name: "Doo-Wop / 50'ler",
  },
  {
    romanNumerals: ['IV', 'V', 'I', 'vi'],
    name: "Doo-Wop (IV'ten başlayan)",
  },
  {
    romanNumerals: ['I', 'vi', 'ii', 'V'],
    name: 'Çember',
  },
  {
    romanNumerals: ['I', 'vi', 'iii', 'IV'],
  },
  {
    romanNumerals: ['ii', 'V', 'I'],
    name: 'Majör 2-5-1',
    mode: Mode.Ionian,
  },
  {
    romanNumerals: ['I', 'ii', 'V', 'I'],
    name: 'Majör 2-5-1',
    mode: Mode.Ionian,
  },
  {
    romanNumerals: ['I', 'V', 'ii', 'IV'],
  },
  {
    romanNumerals: ['IV', 'V', 'iii', 'vi'],
    name: 'Kraliyet Yolu (Royal Road)',
  },
  {
    romanNumerals: ['I', 'V', 'vi', 'iii', 'IV', 'I', 'IV', 'V'],
    name: 'Pachelbel Kanonu',
  },
  // Diatonic Minor (Harmonic / Natural) progressions
  {
    romanNumerals: ['i', 'V', 'i'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'iv', 'i'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'iv', 'V', 'i'],
    name: 'Minör Klasik Kadans',
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'V', 'iv', 'i'],
    name: 'Minör Blues Kadansı',
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'V', 'iv', 'V', 'i'],
    name: 'Minör Blues Kadansı',
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'bVII', 'bVI', 'i'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'bVII', 'bVI', 'bVII'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'bVI', 'bIII', 'bVII'],
    mode: Mode.Aeolian,
    name: 'Axis (kötümser)',
  },
  {
    romanNumerals: ['i', 'bVII', 'bVI', 'V'],
    name: 'Endülüs Kadansı',
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'bIII', 'iv', 'bVII'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'bIII', 'bVI', 'V'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['iidim', 'V', 'i'],
    name: 'Minör 2-5-1',
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'iidim', 'V', 'i'],
    name: 'Minör 2-5-1',
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'iv', 'bVI', 'V', 'i'],
    mode: Mode.Aeolian,
  },
  {
    romanNumerals: ['i', 'bVII', 'v', 'bVI'],
    mode: Mode.Aeolian,
    name: '"Can\'t Stop"',
  },
  // Diatonic Dorian progressions
  {
    romanNumerals: ['i', 'IV', 'i', 'IV'],
    mode: Mode.Dorian,
    name: 'Dor Döngüsü',
  },
  {
    romanNumerals: ['i', 'bIII', 'bVII', 'IV'],
    mode: Mode.Dorian,
    name: 'Plagal Zincir',
  },
  // Diatonic Mixolydian
  {
    romanNumerals: ['I', 'bVII', 'IV', 'I'],
    name: 'Miksolidya Döngüsü',
    mode: Mode.Mixolydian,
  },
  {
    romanNumerals: ['I', 'v', 'v', 'ii'],
    name: 'Clocks',
    mode: Mode.Mixolydian,
  },
  // Non-diatonic progressions
  // Modal interchange
  {
    romanNumerals: ['I', 'IV', 'iv', 'I'],
    name: 'Minör Plagal Kadans',
  },
  {
    romanNumerals: ['bVI', 'bVII', 'I'],
    name: 'Mario Kadansı',
  },
  {
    romanNumerals: ['I', 'bVI', 'V', 'I'],
    name: 'İkincil triton ikamesi',
  },
  // secondary dominants
  {
    romanNumerals: ['I', 'III', 'vi', 'IV'],
  },
  {
    romanNumerals: ['I', 'VI', 'ii', 'V'],
  },
  {
    romanNumerals: ['I', 'IV', '#ivdim', 'V'],
  },
  {
    romanNumerals: ['I', 'V', 'III', 'vi'],
  },
];
