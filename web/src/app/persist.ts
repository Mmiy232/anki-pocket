// Asks the browser to keep the collection when space runs low (iOS may otherwise evict a
// site's storage): once per launch, when there is something to keep (the Decks screen
// found decks, or an import worked). A refusal changes nothing.
// License: GNU AGPL, version 3 or later.

/** The part of navigator.storage used here. */
export interface PersistStorage {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

/** A function that asks `storage()` for persistent storage the first time it is called. */
export function persistAsker(storage: () => PersistStorage | undefined): () => Promise<void> {
  let asked = false;
  return async () => {
    if (asked) {
      return;
    }
    asked = true;
    try {
      const s = storage();
      if (s?.persist && !(await s.persisted?.())) {
        await s.persist();
      }
    } catch (e) {
      console.warn("could not ask for persistent storage:", e);
    }
  };
}

/** The app's: asks navigator.storage once per launch. */
export const askPersistentStorage = persistAsker(() => navigator.storage);
