import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Config, IonicModule } from '@ionic/angular';
import { ChordPlayer, GUITAR_SYNTH_FACTORY, PlayMode } from './chord-audio';
import { CHORD_DATA_LICENSE } from './chord-data-license';
import { ChordDiagramComponent } from './chord-diagram/chord-diagram.component';
import { ChordGuideStore } from './chord-guide-store.service';
import { ChordEntry, chordLibrary } from './chord-library';
import {
  CHORD_TYPES,
  ChordName,
  PASSING_CHORD_TEXT,
  PASSING_CHORD_USES,
  ROOT_SPELLINGS,
  SLASH_CHORD_DESCRIPTION,
  chordName,
  searchChords,
  spellingSymbol,
  spellingTurkishShort,
} from './chord-naming';
import {
  CHORD_TYPE_IDS,
  ChordTypeId,
  baseFretOf,
  deriveBarres,
  isPassingSlashChord,
  lowestFret,
} from './chord-theory';

export interface BeginnerChord {
  readonly id: string;
  readonly tip: string;
  /** F: needs a barre, learn it after the others. */
  readonly later?: boolean;
}

export const BEGINNER_CHORDS: readonly BeginnerChord[] = [
  {
    id: 'C',
    tip: 'Yüzük parmağı 5. telde 3. perdede, orta parmak 4. telde 2. perdede, işaret parmağı 2. telde 1. perdede. En kalın teli çalma.',
  },
  {
    id: 'G',
    tip: 'Orta parmak en kalın telde, işaret parmağı 5. telde, yüzük parmağı en ince telde. Altı teli de çal.',
  },
  {
    id: 'D',
    tip: 'Üç parmak küçük bir üçgen yapar. Sadece ince dört teli çal (Re telinden başla).',
  },
  {
    id: 'Em',
    tip: 'En kolay akor: orta ve yüzük parmağı 5. ve 4. telde, 2. perdede. Altı teli de çal.',
  },
  {
    id: 'Am',
    tip: 'C’ye benzer: işaret parmağı 2. telde 1. perdede, orta ve yüzük 2. perdede. En kalın teli çalma.',
  },
  {
    id: 'E',
    tip: 'Em’in aynısı, üstüne işaret parmağı 3. telde 1. perdede. Altı teli de çal.',
  },
  {
    id: 'A',
    tip: 'Üç parmak yan yana, hepsi 2. perdede (4., 3. ve 2. tel). En kalın teli çalma.',
  },
  {
    id: 'Dm',
    tip: 'D’ye benzer ama işaret parmağı en ince telde 1. perdede. Sadece ince dört teli çal.',
  },
  {
    id: 'F',
    tip: 'F barre ister: işaret parmağın 1. perdede bütün telleri birden basar. Zordur; önce diğerlerini öğren, F’yi sonra dene.',
    later: true,
  },
];

/** Slash chords most songs use; listed first. */
const COMMON_SLASH_CHORDS = [
  'D/F#',
  'G/B',
  'C/E',
  'C/G',
  'Am/G',
  'Em/D',
  'D/A',
  'F/C',
];

const MAX_SEARCH_RESULTS = 30;

export interface RootOption {
  readonly root: number;
  readonly turkish: string;
  readonly symbol: string;
}

export interface TypeOption {
  readonly id: ChordTypeId;
  readonly label: string;
  readonly turkish: string;
}

interface NamedChord {
  readonly entry: ChordEntry;
  readonly name: ChordName;
}

@Component({
  selector: 'app-akorlar',
  templateUrl: './akorlar.page.html',
  styleUrls: ['./akorlar.page.scss'],
  standalone: true,
  imports: [IonicModule, RouterLink, ChordDiagramComponent],
})
export class AkorlarPage implements OnInit, OnDestroy {
  private readonly _store = inject(ChordGuideStore);
  private readonly _player = new ChordPlayer(inject(GUITAR_SYNTH_FACTORY));
  private readonly _library = chordLibrary();
  private _playingTimer: ReturnType<typeof setTimeout> | null = null;
  private _swipeStartX: number | null = null;

  readonly viewer = viewChild<ElementRef<HTMLElement>>('viewer');

  // iOS mode shows a text next to the back icon (defaults to English "Back")
  readonly backButtonText =
    inject(Config).get('mode') === 'ios' ? 'Geri' : null;

  readonly rootOptions: readonly RootOption[] = ROOT_SPELLINGS.map(
    ({ primary, alias }, root) => ({
      root,
      turkish: spellingTurkishShort(primary),
      symbol: alias
        ? `${spellingSymbol(primary)}/${spellingSymbol(alias)}`
        : spellingSymbol(primary),
    }),
  );

  readonly typeOptions: readonly TypeOption[] = CHORD_TYPE_IDS.map((id) => ({
    id,
    label:
      id === 'major'
        ? 'Majör'
        : id === 'minor'
          ? 'Minör'
          : CHORD_TYPES[id].suffix,
    turkish: CHORD_TYPES[id].turkish,
  }));

  /** Every type with C (Do) as the example root: "Cm (Do minör)". */
  readonly legend = CHORD_TYPE_IDS.map((id) => {
    const example = chordName({ spec: { root: 0, type: id } });
    return {
      id,
      symbol: example.symbol,
      turkish: example.turkish,
      description: CHORD_TYPES[id].description,
    };
  });
  readonly slashDescription = SLASH_CHORD_DESCRIPTION;
  readonly license = CHORD_DATA_LICENSE;

  readonly beginnerChords = BEGINNER_CHORDS.map((b) => {
    const entry = this._find(b.id)!;
    return { ...b, entry, name: chordName(entry) };
  });

  readonly slashChords: readonly NamedChord[] = this._library
    .filter((e) => e.spec.bass !== undefined)
    .sort((a, b) => {
      const ia = COMMON_SLASH_CHORDS.indexOf(a.id);
      const ib = COMMON_SLASH_CHORDS.indexOf(b.id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    })
    .map((entry) => ({ entry, name: chordName(entry) }));
  readonly commonSlashCount = COMMON_SLASH_CHORDS.length;

  readonly selectedId = signal('C');
  readonly positionIndex = signal(0);
  readonly query = signal('');
  readonly playing = signal<PlayMode | null>(null);

  readonly settings = this._store.settings;
  readonly mirrored = computed(() => this.settings().leftHanded);

  readonly selected = computed(
    () => this._find(this.selectedId()) ?? this._find('C')!,
  );
  readonly name = computed(() => chordName(this.selected()));
  readonly typeInfo = computed(() => CHORD_TYPES[this.selected().spec.type]);
  readonly isSlash = computed(() => this.selected().spec.bass !== undefined);
  readonly voicings = computed(() => this.selected().voicings);
  readonly voicing = computed(
    () =>
      this.voicings()[
        Math.min(this.positionIndex(), this.voicings().length - 1)
      ],
  );
  readonly positionText = computed(
    () => `Konum ${this.positionIndex() + 1}/${this.voicings().length}`,
  );
  readonly positionDetail = computed(() => {
    const v = this.voicing();
    const lowest = lowestFret(v.frets);
    const parts: string[] = [];
    if (lowest === 0 || (baseFretOf(v.frets) === 1 && v.frets.includes(0))) {
      parts.push('açık konum');
    } else {
      parts.push(`${lowest}. perde`);
    }
    if (deriveBarres(v).length) {
      parts.push('barre');
    }
    return parts.join(', ');
  });
  readonly diagramLabel = computed(
    () => `${this.name().full}, ${this.positionText()}`,
  );
  /** The tip describes the first (open) shape, so it is shown only there. */
  readonly beginnerTip = computed(() =>
    this.positionIndex() === 0
      ? BEGINNER_CHORDS.find((b) => b.id === this.selectedId())?.tip ?? null
      : null,
  );
  readonly isFavorite = computed(() =>
    this.settings().favorites.includes(this.selectedId()),
  );
  readonly favorites = computed<NamedChord[]>(() =>
    this.settings()
      .favorites.map((id) => this._find(id))
      .filter((e): e is ChordEntry => !!e)
      .map((entry) => ({ entry, name: chordName(entry) })),
  );

  private readonly _allSearchResults = computed(() =>
    searchChords(this.query(), this._library),
  );
  readonly searchResults = computed<NamedChord[]>(() =>
    this._allSearchResults()
      .slice(0, MAX_SEARCH_RESULTS)
      .map((entry) => ({ entry, name: chordName(entry) })),
  );
  readonly searchCapped = computed(
    () => this._allSearchResults().length > MAX_SEARCH_RESULTS,
  );
  readonly maxSearchResults = MAX_SEARCH_RESULTS;
  /** Passing slash chords (bass not in the chord): what they are and a typical use. */
  readonly passingNote = computed(() => {
    const entry = this.selected();
    if (!isPassingSlashChord(entry.spec)) {
      return null;
    }
    const use = PASSING_CHORD_USES[entry.id];
    return use ? `${PASSING_CHORD_TEXT} Örnek: ${use}` : PASSING_CHORD_TEXT;
  });

  ngOnInit(): void {
    void this._store.load();
  }

  select(id: string, scroll = false): void {
    if (!this._find(id)) {
      return;
    }
    this.selectedId.set(id);
    this.positionIndex.set(0);
    if (scroll) {
      // after the page has re-rendered (e.g. the search results above it are gone)
      setTimeout(() =>
        this.viewer()?.nativeElement.scrollIntoView?.({
          behavior: 'smooth',
          block: 'start',
        }),
      );
    }
  }

  selectRoot(root: number): void {
    const { type } = this.selected().spec;
    const id = this._idFor(root, this.isSlash() ? 'major' : type);
    if (id) {
      this.select(id);
    }
  }

  selectType(type: ChordTypeId): void {
    const id = this._idFor(this.selected().spec.root, type);
    if (id) {
      this.select(id);
    }
  }

  isRootSelected(root: number): boolean {
    return this.selected().spec.root === root;
  }

  isTypeSelected(type: ChordTypeId): boolean {
    return !this.isSlash() && this.selected().spec.type === type;
  }

  pickSearchResult(id: string): void {
    this.query.set('');
    this.select(id, true);
  }

  onSearch(event: Event): void {
    const value = (event as CustomEvent<{ value?: string | null }>).detail
      ?.value;
    this.query.set(value ?? '');
  }

  previousPosition(): void {
    this.positionIndex.update((i) => Math.max(0, i - 1));
  }

  nextPosition(): void {
    this.positionIndex.update((i) =>
      Math.min(this.voicings().length - 1, i + 1),
    );
  }

  onSwipeStart(event: TouchEvent): void {
    this._swipeStartX = event.touches[0]?.clientX ?? null;
  }

  onSwipeEnd(event: TouchEvent): void {
    const start = this._swipeStartX;
    this._swipeStartX = null;
    const end = event.changedTouches[0]?.clientX;
    if (start === null || end === undefined || Math.abs(end - start) < 50) {
      return;
    }
    // swipe left = next position (like turning a page)
    if (end < start) {
      this.nextPosition();
    } else {
      this.previousPosition();
    }
  }

  setLeftHanded(event: Event): void {
    const checked = (event as CustomEvent<{ checked: boolean }>).detail
      ?.checked;
    this._store.setLeftHanded(!!checked);
  }

  toggleFavorite(): void {
    this._store.toggleFavorite(this.selectedId());
  }

  /** Must run inside the tap: audio may only start from a user gesture. */
  play(mode: PlayMode): void {
    this._clearPlayingTimer();
    this.playing.set(mode);
    this._player
      .play(this.voicing(), mode)
      .then((seconds) => {
        if (seconds === null) {
          return;
        }
        this._playingTimer = setTimeout(() => {
          this._playingTimer = null;
          this.playing.set(null);
        }, seconds * 1000);
      })
      .catch((e) => {
        console.error('Akor çalınamadı', e);
        this.playing.set(null);
      });
  }

  stop(): void {
    this._clearPlayingTimer();
    this._player.stop();
    this.playing.set(null);
  }

  ionViewWillLeave(): void {
    this._release();
  }

  ngOnDestroy(): void {
    this._release();
  }

  private _release(): void {
    this._clearPlayingTimer();
    this.playing.set(null);
    this._player.release();
  }

  private _clearPlayingTimer(): void {
    if (this._playingTimer !== null) {
      clearTimeout(this._playingTimer);
      this._playingTimer = null;
    }
  }

  private _find(id: string): ChordEntry | undefined {
    return this._library.find((c) => c.id === id);
  }

  private _idFor(root: number, type: ChordTypeId): string | undefined {
    return this._library.find(
      (c) =>
        c.spec.root === root &&
        c.spec.type === type &&
        c.spec.bass === undefined,
    )?.id;
  }
}
