/** In-memory storage that, like IndexedDB, stores a copy (not a reference). */
export class InMemoryStorage {
  readonly map = new Map<string, string>();

  async get(key: string): Promise<any> {
    const value = this.map.get(key);
    return value === undefined ? null : JSON.parse(value);
  }

  async set(key: string, value: any): Promise<any> {
    this.map.set(key, JSON.stringify(value));
    return value;
  }
}
