import { Injectable, inject, signal } from '@angular/core';
import { StorageService } from '../storage/storage.service';
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_RANGE_STORAGE_KEY,
  VOICE_SETTINGS_STORAGE_KEY,
  VoiceRange,
  VoiceSettings,
  sanitizeVoiceRange,
  sanitizeVoiceSettings,
} from './voice-training.model';

/**
 * Settings and the vocal range of "Ses Eğitimi", kept on this device (Ionic Storage, own keys).
 * A failed read keeps the defaults; a failed write keeps the value in memory for this visit.
 */
@Injectable({
  providedIn: 'root',
})
export class VoiceTrainingStore {
  private readonly _storage = inject(StorageService);
  private readonly _settings = signal<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
  private readonly _range = signal<VoiceRange | null>(null);
  private readonly _loaded = signal(false);
  private _loadPromise: Promise<void> | null = null;

  readonly settings = this._settings.asReadonly();
  readonly range = this._range.asReadonly();
  readonly loaded = this._loaded.asReadonly();

  load(): Promise<void> {
    this._loadPromise ??= (async () => {
      try {
        const [settings, range] = await Promise.all([
          this._storage.get(VOICE_SETTINGS_STORAGE_KEY),
          this._storage.get(VOICE_RANGE_STORAGE_KEY),
        ]);
        this._settings.set(sanitizeVoiceSettings(settings));
        this._range.set(sanitizeVoiceRange(range));
      } catch (e) {
        console.error('Ses eğitimi ayarları okunamadı', e);
      } finally {
        this._loaded.set(true);
      }
    })();
    return this._loadPromise;
  }

  updateSettings(change: Partial<VoiceSettings>): void {
    const next = sanitizeVoiceSettings({ ...this._settings(), ...change });
    this._settings.set(next);
    this._storage
      .set(VOICE_SETTINGS_STORAGE_KEY, next)
      .catch((e) => console.error('Ses eğitimi ayarları kaydedilemedi', e));
  }

  saveRange(
    range: Pick<VoiceRange, 'low' | 'high' | 'source'>,
  ): VoiceRange | null {
    const next = sanitizeVoiceRange({ ...range, savedAt: Date.now() });
    if (!next) {
      return null;
    }
    this._range.set(next);
    this._storage
      .set(VOICE_RANGE_STORAGE_KEY, next)
      .catch((e) => console.error('Ses aralığı kaydedilemedi', e));
    return next;
  }
}
