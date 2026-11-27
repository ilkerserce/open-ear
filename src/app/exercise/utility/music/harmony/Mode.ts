export enum Mode {
  Ionian = 1,
  Dorian,
  Phrygian,
  Lydian,
  Mixolydian,
  Aeolian,
  Locrian,
}

export function isMajor(mode: Mode) {
  return [Mode.Ionian, Mode.Mixolydian, Mode.Lydian].includes(mode);
}

export const modeName: Record<Mode, string> = {
  [Mode.Ionian]: 'majör',
  [Mode.Dorian]: 'Dor',
  [Mode.Phrygian]: 'Frig',
  [Mode.Lydian]: 'Lidya',
  [Mode.Mixolydian]: 'Miksolidya',
  [Mode.Aeolian]: 'minör',
  [Mode.Locrian]: 'Lokriyen',
};
