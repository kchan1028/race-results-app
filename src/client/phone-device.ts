const storageKey = 'race-results-device-id';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let sameTabWrites = false;

export function isDeviceId(value: string): boolean {
  return uuidPattern.test(value);
}

// A write in this tab does not emit a storage event. Publish one so an open
// timing or pairing screen follows the id the browser actually has.
function notifySameTabDeviceWrites() {
  if (sameTabWrites || typeof window === 'undefined') return;
  sameTabWrites = true;
  let local: Storage | undefined;
  try {
    local = window.localStorage;
  } catch {
    return; // No local storage: nothing to follow, and other storage writes stay untouched.
  }
  const prototype = Storage.prototype as unknown as Record<'setItem' | 'removeItem' | 'clear', (...args: string[]) => unknown>;
  const methods = ['setItem', 'removeItem', 'clear'] as const;
  for (const method of methods) {
    const original = prototype[method];
    prototype[method] = function (this: Storage, ...args: string[]) {
      const wrote = original.apply(this, args);
      if (this === local && (method === 'clear' || args[0] === storageKey)) {
        window.dispatchEvent(new StorageEvent('storage', {
          key: method === 'clear' ? null : storageKey,
          newValue: method === 'setItem' ? args[1] : null,
          storageArea: local,
        }));
      }
      return wrote;
    };
  }
}

// Read the id the official already approved. Do not mint one here: the original
// timing phone is registered on the server, and a new id would not match it.
export function savedPhoneDeviceId(): string | null {
  notifySameTabDeviceWrites();
  try {
    const saved = localStorage.getItem(storageKey);
    return saved && isDeviceId(saved) ? saved : null;
  } catch {
    return null;
  }
}

function createPhoneDeviceId(): string {
  const saved = savedPhoneDeviceId();
  if (saved) return saved;
  const created = crypto.randomUUID();
  localStorage.setItem(storageKey, created);
  const stored = savedPhoneDeviceId();
  // The timing console identifies this browser by reading the same key. Showing
  // an id that cannot be read back would let an official approve a phone that
  // then refuses to capture.
  if (!stored) throw new Error('Phone id was not stored');
  return stored;
}

export class PhoneIdUnsupportedError extends Error {}

// One id per browser. The lock stops two tabs from saving different ids on the
// first open. Local storage alone cannot check-and-write atomically, so a browser
// without Web Locks (all current browsers have them) gets no id rather than one
// another tab could later overwrite after an official approved it.
// An aborted signal drops a request still queued for the lock, and a callback
// that already holds it writes nothing.
export async function claimPhoneDeviceId(signal?: AbortSignal): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.locks) throw new PhoneIdUnsupportedError();
  return navigator.locks.request('race-results-device-id', { signal }, () => {
    signal?.throwIfAborted();
    return createPhoneDeviceId();
  });
}
