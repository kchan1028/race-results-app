type TimingOutbox<Write extends { clientId: string }> = {
  pending(): Promise<Write[]>;
  removeAcknowledged(clientId: string): Promise<void>;
};

export type TimingSyncResult =
  | { status: 'complete'; acknowledged: number }
  | { status: 'blocked'; acknowledged: number; clientId: string; error: unknown };

export function createTimingSync<Write extends { clientId: string }>(
  outbox: TimingOutbox<Write>,
  send: (write: Write) => Promise<void>,
) {
  let active: Promise<TimingSyncResult> | undefined;

  async function flushPending(): Promise<TimingSyncResult> {
    let acknowledged = 0;
    for (const write of await outbox.pending()) {
      try {
        // The transport resolves only after the server acknowledges this client ID.
        await send(write);
        await outbox.removeAcknowledged(write.clientId);
      } catch (error) {
        return { status: 'blocked', acknowledged, clientId: write.clientId, error };
      }
      acknowledged += 1;
    }
    return { status: 'complete', acknowledged };
  }

  return {
    flush(): Promise<TimingSyncResult> {
      active ??= flushPending().finally(() => { active = undefined; });
      return active;
    },
  };
}
