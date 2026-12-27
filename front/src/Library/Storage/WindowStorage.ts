/**
 * State of one browser tab (window) - open tabs, their content, open items of sidebar. More browser tabs with Flase
 * do not overwrite each other: every one keeps its state in sessionStorage, which survives reload of page and restored
 * session of browser. Copy in localStorage is the last used state - a new browser tab starts with it.
 */

/** ids of open tabs and their content belong together - copy must not mix them from two browser tabs */
const LINKED_KEYS = ['open-tabs', 'tab-state'];

const WindowStorage = {
  get: (key: string): string | null => {
    try {
      const own = sessionStorage.getItem(key);
      if (own !== null) return own;
    } catch (e) {
      // only the shared copy is available
    }
    const shared = localStorage.getItem(key);
    if (shared !== null) {
      // taken over at once - other browser tab can change the shared copy before the next save
      try {
        sessionStorage.setItem(key, shared);
      } catch (e) {
        // not available or full
      }
    }
    return shared;
  },

  /** throws when nothing could be stored */
  set: (key: string, value: string): void => {
    let stored = false;
    try {
      sessionStorage.setItem(key, value);
      stored = true;
    } catch (e) {
      // old value would win over the shared copy
      try {
        sessionStorage.removeItem(key);
      } catch (removeError) {
        // not available
      }
    }
    try {
      localStorage.setItem(key, value);
      if (LINKED_KEYS.includes(key)) {
        LINKED_KEYS.filter((linked) => linked !== key).forEach((linked) => {
          const own = sessionStorage.getItem(linked);
          if (own !== null) localStorage.setItem(linked, own);
        });
      }
    } catch (e) {
      if (!stored) throw e;
    }
  },
};

export default WindowStorage;
