import 'server-only';

import { Pool, type PoolClient } from 'pg';

let freezePool: Pool | undefined;

function poolForFreeze(): Pool {
  if (freezePool) return freezePool;

  const connectionString = process.env.RACE_FREEZE_DATABASE_URL;
  if (!connectionString) throw new Error('The freeze database is not configured');

  freezePool = new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  freezePool.on('error', () => {
    console.error('An idle freeze database connection closed unexpectedly');
  });
  return freezePool;
}

export async function withFreezeTransaction<Result>(
  freeze: (client: Pick<PoolClient, 'query'>) => Promise<Result>,
): Promise<Result> {
  const client = await poolForFreeze().connect();
  let discard = false;
  const onConnectionError = () => { discard = true; };
  client.on('error', onConnectionError);

  try {
    await client.query('begin isolation level serializable');
    await client.query("set local statement_timeout = '10s'");
    await client.query("set local idle_in_transaction_session_timeout = '10s'");
    const result = await freeze(client);
    const committed = await client.query('commit');
    if (committed.command !== 'COMMIT') throw new Error('The freeze transaction did not commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
    client.off('error', onConnectionError);
  }
}
