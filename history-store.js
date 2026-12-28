// Two homes for the search history: a file on the Mac (through server.py), or the device's own browser on the web.
// Both offer load, record and setFavorite; each answers with the full list, or throws with a readable reason.
const DEVICE_KEY = 'falcon-florida.searches';
const KEEP_RECENT = 50;

export function createFileStore() {
  const ask = async (path, body) => {
    const response = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    return answer;
  };
  return {
    load: () => ask('/api/searches'),
    record: (place) => ask('/api/searches', place),
    setFavorite: (id, favorite) => ask('/api/favorites', { id, favorite }),
  };
}

export function createDeviceStore(storage, firstFavorite, now = Date.now) {
  // A damaged list throws here, before anything could overwrite it.
  const read = () => {
    const saved = storage.getItem(DEVICE_KEY);
    if (saved === null) return [{ ...firstFavorite }];
    const entries = JSON.parse(saved);
    if (!Array.isArray(entries)) throw new Error('the saved list on this device is damaged');
    return entries;
  };
  const write = (entries) => {
    const recent = new Set(entries.filter(({ favorite }) => !favorite).slice(0, KEEP_RECENT).map(({ id }) => id));
    const kept = entries.filter(({ id, favorite }) => favorite || recent.has(id));
    storage.setItem(DEVICE_KEY, JSON.stringify(kept));
    return kept;
  };
  return {
    load: async () => read(),
    record: async ({ id, name, detail, kind, at, extent }) => {
      const entries = read();
      const known = entries.find((entry) => entry.id === id);
      const entry = { id, name, detail, kind, at, extent, favorite: known?.favorite ?? false, favoritedAt: known?.favoritedAt ?? null, searchedAt: now() };
      return write([entry, ...entries.filter((other) => other.id !== id)]);
    },
    setFavorite: async (id, favorite) => {
      const entries = read();
      const entry = entries.find((other) => other.id === id);
      if (!entry) throw new Error('that search is no longer saved');
      Object.assign(entry, { favorite, favoritedAt: favorite ? now() : null });
      return write(entries);
    },
  };
}
