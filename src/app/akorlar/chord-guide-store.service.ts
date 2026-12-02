import { Injectable, inject, signal } from '@angular/core';
import { StorageService } from '../storage/storage.service';

export const CHORD_GUIDE_STORAGE_KEY = 'gitarAkorlari';

export interface ChordGuideSettings {
  /** "Solak görünüm": diagrams drawn mirrored (thick string on the right). */
  readonly leftHanded: boolean;
  /** Chord ids starred by the user ("Favorilerim"). */
  readonly favorites: readonly string[];
}

export const DEFAULT_CHORD_GUIDE_SETTINGS: ChordGuideSettings = {
  leftHanded: false,
  favorites: [],
};

const MAX_FAVORITES = 100;

export function sanitizeChordGuideSettings(value: unknown): ChordGuideSettings {
  if (!value || typeof value !== 'object') {
    return DEFAULT_CHORD_GUIDE_SETTINGS;
  }
  const v = value as Partial<Record<keyof ChordGuideSettings, unknown>>;
  const favorites = Array.isArray(v.favorites)
    ? [
        ...new Set(
          v.favorites.filter(
            (f): f is string => typeof f === 'string' && f.length <= 20,
          ),
        ),
      ].slice(0, MAX_FAVORITES)
    : [];
  return { leftHanded: v.leftHanded === true, favorites };
}

/**
 * Settings of the "Gitar Akorları" page, kept on this device (Ionic Storage, own key).
 * A failed read keeps the defaults; a failed write keeps the value in memory for this visit.
 */
@Injectable({
  providedIn: 'root',
})
export class ChordGuideStore {
  private readonly _storage = inject(StorageService);
  private readonly _settings = signal<ChordGuideSettings>(
    DEFAULT_CHORD_GUIDE_SETTINGS,
  );
  private _loadPromise: Promise<void> | null = null;
  private _changedBeforeLoad = false;

  readonly settings = this._settings.asReadonly();

  load(): Promise<void> {
    this._loadPromise ??= (async () => {
      try {
        const stored = await this._storage.get(CHORD_GUIDE_STORAGE_KEY);
        if (!this._changedBeforeLoad) {
          this._settings.set(sanitizeChordGuideSettings(stored));
        }
      } catch (e) {
        console.error('Gitar akorları ayarları okunamadı', e);
      }
    })();
    return this._loadPromise;
  }

  setLeftHanded(leftHanded: boolean): void {
    this._update({ ...this._settings(), leftHanded });
  }

  toggleFavorite(id: string): void {
    const favorites = this._settings().favorites;
    this._update({
      ...this._settings(),
      favorites: favorites.includes(id)
        ? favorites.filter((f) => f !== id)
        : [...favorites, id],
    });
  }

  private _update(next: ChordGuideSettings): void {
    this._changedBeforeLoad = true;
    const sanitized = sanitizeChordGuideSettings(next);
    this._settings.set(sanitized);
    this._storage
      .set(CHORD_GUIDE_STORAGE_KEY, sanitized)
      .catch((e) => console.error('Gitar akorları ayarları kaydedilemedi', e));
  }
}
