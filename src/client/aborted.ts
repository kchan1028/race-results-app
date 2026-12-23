// Reading the session can stall on a token refresh and can’t be cancelled, so the deadline races it.
export function aborted(signal: AbortSignal) {
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}
