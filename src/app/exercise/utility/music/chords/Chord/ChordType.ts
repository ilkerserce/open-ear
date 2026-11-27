import * as _ from 'lodash';
import { MusicSymbol } from '../../MusicSymbol';
import { MajorChordTypesPostfix, MinorChordTypesPostfix } from '../../harmony';
import { ExpandedScaleDegree } from '../../scale-degrees';

export enum ChordType {
  Major = 'M',
  Minor = 'm',
  Diminished = 'dim',
  Sharp5 = '#5',
  Dominant7th = '7',
  Dominant7thSharp5th = '7#5',
  Major7th = 'maj7',
  Major9th = 'maj9',
  Minor7th = 'm7',
  Minor9th = 'm9',
  Minor11th = 'm11',
  Sus4 = 'sus',
  Sus2 = 'sus2',
  Major6th = '6',
  Minorb6th = 'mb6',
  Minor6th = 'm6',
  Diminished7th = 'dim7',
  Dominant7thSharp9th = '7#9',
  Dominant9th = '9',
  Dominant11th = '11',
  HalfDiminished7th = '7b5',
  MinorMajor7th = 'mM7',
  MinorMajor9th = 'mM9',
  MajorAdd9 = 'add9',
  Major69 = '6/9',
  Major611 = '6/11',
  MinorAdd9 = 'madd9',
  MajorAddSharp4 = 'add#4',
  MinorSharp5 = 'm#5',
}

interface IChordTypeConfig {
  displayName: string;
  scaleDegreeList: ExpandedScaleDegree[];
  romanNumeral: (
    | {
        isLowercase: true;
        postfix: `${MinorChordTypesPostfix}`;
      }
    | {
        isLowercase: false;
        postfix: `${MajorChordTypesPostfix}`;
      }
  ) & {
    viewPostfix: string;
  };
}

export const chordTypeConfigMap: Record<ChordType, IChordTypeConfig> = {
  [ChordType.Major]: {
    scaleDegreeList: ['3', '5'],
    displayName: 'Majör üç sesli akor',
    romanNumeral: {
      isLowercase: false,
      postfix: '',
      viewPostfix: '',
    },
  },
  [ChordType.Minor]: {
    scaleDegreeList: ['b3', '5'],
    displayName: 'Minör üç sesli akor',
    romanNumeral: {
      isLowercase: true,
      postfix: '',
      viewPostfix: '',
    },
  },
  [ChordType.Diminished]: {
    scaleDegreeList: ['b3', 'b5'],
    displayName: 'Eksik üç sesli akor',
    romanNumeral: {
      isLowercase: true,
      postfix: 'dim',
      viewPostfix: MusicSymbol.Diminished,
    },
  },
  [ChordType.Sharp5]: {
    scaleDegreeList: ['3', '#5'],
    displayName: 'Artık üç sesli akor',
    romanNumeral: {
      isLowercase: false,
      postfix: '#5',
      viewPostfix: `<sup>${MusicSymbol.Sharp}5</sup>`,
    },
  },
  [ChordType.Dominant7th]: {
    scaleDegreeList: ['3', '5', 'b7'],
    displayName: "Dominant 7'li",
    romanNumeral: {
      isLowercase: false,
      postfix: '7',
      viewPostfix: `<sup>7</sup>`,
    },
  },
  [ChordType.Dominant7thSharp5th]: {
    scaleDegreeList: ['3', '#5', 'b7'],
    displayName: "Dominant 7'li",
    romanNumeral: {
      isLowercase: false,
      postfix: '7#5',
      viewPostfix: `<sup>7(${MusicSymbol.Sharp}5)</sup>`,
    },
  },
  [ChordType.Dominant9th]: {
    scaleDegreeList: ['5', 'b7', '9'], // todo: change first one to 3?
    displayName: "Dominant 9'lu",
    romanNumeral: {
      isLowercase: false,
      postfix: '9',
      viewPostfix: `<sup>9</sup>`,
    },
  },
  [ChordType.Dominant11th]: {
    scaleDegreeList: ['b7', '9', '11'],
    displayName: "Dominant 11'li",
    romanNumeral: {
      isLowercase: false,
      postfix: '11',
      viewPostfix: `<sup>11</sup>`,
    },
  },
  [ChordType.Dominant7thSharp9th]: {
    scaleDegreeList: ['3', '5', 'b7', '#9'],
    displayName: "Dominant 7'li",
    romanNumeral: {
      isLowercase: false,
      postfix: '7#9',
      viewPostfix: `<sup>7(${MusicSymbol.Sharp}9)</sup>`,
    },
  },
  [ChordType.Major7th]: {
    scaleDegreeList: ['3', '5', '7'],
    displayName: "Majör 7'li",
    romanNumeral: {
      isLowercase: false,
      postfix: 'maj7',
      viewPostfix: `<sup>M7</sup>`,
    },
  },
  [ChordType.Minor7th]: {
    scaleDegreeList: ['b3', '5', 'b7'],
    displayName: "Minör 7'li",
    romanNumeral: {
      isLowercase: true,
      postfix: '7',
      viewPostfix: `<sup>7</sup>`,
    },
  },
  [ChordType.Minor9th]: {
    scaleDegreeList: ['b3', '5', 'b7', '9'],
    displayName: "Minör 9'lu",
    romanNumeral: {
      isLowercase: true,
      postfix: '9',
      viewPostfix: `<sup>9</sup>`,
    },
  },
  [ChordType.Minor11th]: {
    scaleDegreeList: ['b3', '5', 'b7', '9', '11'],
    displayName: "Minör 11'li",
    romanNumeral: {
      isLowercase: true,
      postfix: '11',
      viewPostfix: `<sup>11</sup>`,
    },
  },
  [ChordType.Sus4]: {
    scaleDegreeList: ['4', '5'],
    displayName: "Asılı 4'lü (sus4)",
    romanNumeral: {
      isLowercase: false,
      postfix: 'sus',
      viewPostfix: `<sub>sus</sub>`,
    },
  },
  [ChordType.Sus2]: {
    scaleDegreeList: ['2', '5'],
    displayName: "Asılı 2'li (sus2)",
    romanNumeral: {
      isLowercase: false,
      postfix: 'sus2',
      viewPostfix: `<sub>sus2</sub>`,
    },
  },
  [ChordType.Major6th]: {
    scaleDegreeList: ['3', '5', '6'],
    displayName: "Majör 6'lı",
    romanNumeral: {
      isLowercase: false,
      postfix: '6',
      viewPostfix: `<sup>6</sup>`,
    },
  },
  [ChordType.Minorb6th]: {
    scaleDegreeList: ['b3', '5', 'b6'],
    displayName: `Minör ${MusicSymbol.Flat}6'lı`,
    romanNumeral: {
      isLowercase: true,
      postfix: 'b6',
      viewPostfix: `<sup>${MusicSymbol.Flat}6</sup>`,
    },
  },
  [ChordType.Diminished7th]: {
    scaleDegreeList: ['b3', 'b5', 'bb7'],
    displayName: "Eksik 7'li",
    romanNumeral: {
      isLowercase: true,
      postfix: 'dim7',
      viewPostfix: `${MusicSymbol.Diminished}<sup>7</sup>`,
    },
  },
  [ChordType.HalfDiminished7th]: {
    scaleDegreeList: ['b3', 'b5', 'b7'],
    displayName: "Yarım eksik 7'li",
    romanNumeral: {
      isLowercase: true,
      postfix: '7b5',
      viewPostfix: MusicSymbol.HalfDiminished,
    },
  },
  [ChordType.MinorMajor7th]: {
    displayName: "Minör majör 7'li",
    scaleDegreeList: ['b3', '5', '7'],
    romanNumeral: {
      isLowercase: true,
      postfix: 'maj7',
      viewPostfix: `<sup>M7</sup>`,
    },
  },
  [ChordType.MinorMajor9th]: {
    displayName: "Minör majör 9'lu",
    romanNumeral: {
      isLowercase: true,
      postfix: 'M9',
      viewPostfix: `<sup>M9</sup>`,
    },
    scaleDegreeList: ['b3', '5', '7', '9'],
  },
  [ChordType.Major9th]: {
    displayName: "Majör 9'lu",
    romanNumeral: {
      isLowercase: false,
      postfix: ChordType.Major9th,
      viewPostfix: `<sup>M9</sup>`,
    },
    scaleDegreeList: ['3', '5', '7', '9'],
  },
  [ChordType.MajorAdd9]: {
    displayName: 'Majör add9',
    romanNumeral: {
      isLowercase: false,
      postfix: 'add9',
      viewPostfix: '<sup>add9</sup>',
    },
    scaleDegreeList: ['3', '5', '9'],
  },
  [ChordType.Major69]: {
    displayName: 'Majör 6/9',
    romanNumeral: {
      isLowercase: false,
      postfix: '6/9',
      viewPostfix: '<sup>6/9</sup>',
    },
    scaleDegreeList: ['3', '5', '6', '9'],
  },
  [ChordType.Major611]: {
    displayName: 'Majör 6/11',
    romanNumeral: {
      isLowercase: false,
      postfix: '6/11',
      viewPostfix: '<sup>6/11</sup>',
    },
    scaleDegreeList: ['3', '5', '6', '9', '11'],
  },
  [ChordType.MinorAdd9]: {
    displayName: 'Minör add9',
    romanNumeral: {
      isLowercase: true,
      postfix: 'add9',
      viewPostfix: '<sup>add9</sup>',
    },
    scaleDegreeList: ['b3', '5', '9'],
  },
  [ChordType.MajorAddSharp4]: {
    scaleDegreeList: ['3', '#4', '5'],
    displayName: `Majör add${MusicSymbol.Sharp}4`,
    romanNumeral: {
      isLowercase: false,
      postfix: 'add#4',
      viewPostfix: `<sup>add#4</sup>`,
    },
  },
  [ChordType.MinorSharp5]: {
    scaleDegreeList: ['b3', '#5'],
    displayName: `Minör ${MusicSymbol.Sharp}5`,
    romanNumeral: {
      isLowercase: true,
      postfix: '#5',
      viewPostfix: `<sup>${MusicSymbol.Sharp}5</sup>`,
    },
  },
  [ChordType.Minor6th]: {
    scaleDegreeList: ['b3', '5', '6'],
    displayName: "Minör 6'lı",
    romanNumeral: {
      isLowercase: true,
      postfix: '6',
      viewPostfix: `<sup>6</sup>`,
    },
  },
};

type RomanNumeralChordTypeParserMap = Record<
  'lowercase',
  Record<MinorChordTypesPostfix, ChordType>
> &
  Record<'uppercase', Record<MajorChordTypesPostfix, ChordType>>;

export const romanNumeralChordTypeParserMap: RomanNumeralChordTypeParserMap =
  _.reduce(
    chordTypeConfigMap,
    (map, config, type) => {
      const key = config.romanNumeral.isLowercase ? 'lowercase' : 'uppercase';
      if (!map[key]) {
        map[key] = {};
      }
      map[key][config.romanNumeral.postfix] = type;
      return map;
    },
    {},
  ) as RomanNumeralChordTypeParserMap;

console.log(romanNumeralChordTypeParserMap); // todo
