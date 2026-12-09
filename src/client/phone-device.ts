const storageKey = 'race-results-device-id';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Long enough for a second tab's write to land before either tab shows an id.
const claimSettleMs = 50;
let sameTabWrites = false;

export function isDeviceId(value: string): boolean {
  return uuidPattern.test(value);
}

// A write in this tab does not emit a storage event. Publish one so an open
// timing or pairing screen follows the id the browser actually has.
function notifySameTabDeviceWrites() {
  if (sameTabWrites || typeof window === 'undefined') return;
  sameTabWrites = true;
  const prototype = Storage.prototype as unknown as Record<'setItem' | 'removeItem' | 'clear', (...args: string[]) => unknown>;
  const methods = ['setItem', 'removeItem', 'clear'] as const;
  for (const method of methods) {
    const original = prototype[method];
    prototype[method] = function (this: Storage, ...args: string[]) {
      const wrote = original.apply(this, args);
      if (this === window.localStorage && (method === 'clear' || args[0] === storageKey)) {
        window.dispatchEvent(new StorageEvent('storage', {
          key: method === 'clear' ? null : storageKey,
          newValue: method === 'setItem' ? args[1] : null,
          storageArea: window.localStorage,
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

// Without a lock, both tabs can write before either reads. Wait, then return the
// id that is still stored so neither tab shows a value the other tab replaced.
// A tab that finds an id waits too: another tab's claim may still replace it.
async function claimWithoutLock(): Promise<string> {
  if (!savedPhoneDeviceId()) localStorage.setItem(storageKey, crypto.randomUUID());
  await new Promise((resolve) => window.setTimeout(resolve, claimSettleMs));
  const stored = savedPhoneDeviceId();
  if (!stored) throw new Error('Phone id was not stored');
  return stored;
}

// One id per browser. A lock stops two tabs from saving different ids on the first open.
// The function is async so a storage failure rejects on browsers without Web Locks too.
export async function claimPhoneDeviceId(): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('race-results-device-id', createPhoneDeviceId);
  }
  return claimWithoutLock();
}
