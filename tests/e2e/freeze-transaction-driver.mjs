// Spawned by freeze-transaction.spec.ts with Node's react-server condition so
// the server-only import resolves. Prints one JSON object to stdout.
import pg from 'pg';

import { withFreezeTransaction } from '../../src/server/freeze-database.ts';

const { Pool } = pg;

function databaseUrl() {
  const connectionString = process.env.RACE_FREEZE_DATABASE_URL;
  if (!connectionString) throw new Error('The driver has no freeze database URL');
  return connectionString;
}

async function withRoster(check) {
  const side = new Pool({
    connectionString: databaseUrl(),
    max: 1,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
  });
  try {
    await side.query('drop table if exists roster');
    await side.query('create table roster (id integer primary key, name text not null)');
    return await check(side);
  } finally {
    await side.end();
  }
}

function errorFacts(error) {
  return {
    message: error instanceof Error ? error.message : String(error),
    code: error && typeof error === 'object' && 'code' in error ? String(error.code) : '',
  };
}

const idleCloseMessage = 'An idle freeze database connection closed unexpectedly';

function recordConsoleErrors() {
  const lines = [];
  const original = console.error;
  console.error = (...args) => {
    lines.push(args.map((part) => String(part)).join(' '));
    original.apply(console, args);
  };
  return lines;
}

async function waitForIdleClose(lines) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (lines.some((line) => line.includes(idleCloseMessage))) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

const scenarios = {
  async 'missing-database'() {
    delete process.env.RACE_FREEZE_DATABASE_URL;
    try {
      await withFreezeTransaction(async () => 'started');
      return { message: '' };
    } catch (error) {
      return errorFacts(error);
    }
  },

  async 'isolation-and-commit'() {
    return withRoster(async (side) => {
      const written = await withFreezeTransaction(async (client) => {
        const settings = await client.query(`
          select current_setting('transaction_isolation') as isolation,
                 current_setting('statement_timeout') as statement_timeout,
                 current_setting('idle_in_transaction_session_timeout') as idle_timeout
        `);
        await client.query("insert into roster (id, name) values (1, 'Ada')");
        return settings.rows[0];
      });
      const visible = await side.query('select name from roster where id = 1');
      return {
        isolation: written.isolation,
        statementTimeout: written.statement_timeout,
        idleTimeout: written.idle_timeout,
        visibleName: visible.rows[0].name,
      };
    });
  },

  async 'concurrent-roster-edit'() {
    return withRoster(async (side) => {
      await side.query("insert into roster (id, name) values (1, 'Ada')");
      let markEntered;
      const entered = new Promise((resolve) => {
        markEntered = resolve;
      });
      let markEdited;
      const edited = new Promise((resolve) => {
        markEdited = resolve;
      });

      const freeze = withFreezeTransaction(async (client) => {
        const before = await client.query('select name from roster where id = 1');
        markEntered();
        await edited;
        const during = await client.query('select name from roster where id = 1');
        return {
          readBefore: before.rows[0].name,
          readDuring: during.rows[0].name,
        };
      });

      await entered;
      await side.query("update roster set name = 'Bea' where id = 1");
      markEdited();
      const seen = await freeze;
      const after = await side.query('select name from roster where id = 1');
      return { ...seen, committedName: after.rows[0].name };
    });
  },

  async 'failed-write'() {
    return withRoster(async (side) => {
      let failure = { message: '', code: '' };
      try {
        await withFreezeTransaction(async (client) => {
          await client.query("insert into roster (id, name) values (2, 'Cara')");
          throw new Error('freeze failed');
        });
      } catch (error) {
        failure = errorFacts(error);
      }
      const left = await side.query('select count(*)::int as n from roster where id = 2');
      const next = await withFreezeTransaction(async (client) => {
        await client.query("insert into roster (id, name) values (3, 'Eden')");
        const row = await client.query('select name from roster where id = 3');
        return row.rows[0].name;
      });
      const visible = await side.query('select name from roster where id = 3');
      return {
        message: failure.message,
        rolledBack: left.rows[0].n === 0,
        next,
        visibleNext: visible.rows[0].name,
      };
    });
  },

  async 'dropped-connection'() {
    const lines = recordConsoleErrors();
    return withRoster(async (side) => {
      let failure = { message: '', code: '' };
      let lostPid = 0;
      try {
        await withFreezeTransaction(async (client) => {
          await client.query("insert into roster (id, name) values (4, 'Dina')");
          const pid = await client.query('select pg_backend_pid() as pid');
          lostPid = Number(pid.rows[0].pid);
          const disconnected = new Promise((resolve) => client.once('end', resolve));
          await side.query('select pg_terminate_backend($1::int)', [pid.rows[0].pid]);
          await disconnected;
          throw new Error('connection dropped');
        });
      } catch (error) {
        failure = errorFacts(error);
      }
      const left = await side.query('select count(*)::int as n from roster where id = 4');
      const next = await withFreezeTransaction(async (client) => {
        const identity = await client.query('select pg_backend_pid() as pid');
        await client.query("insert into roster (id, name) values (5, 'Fia')");
        const row = await client.query('select name from roster where id = 5');
        return { pid: Number(identity.rows[0].pid), name: row.rows[0].name };
      });
      const visible = await side.query('select name from roster where id = 5');
      return {
        message: failure.message,
        rolledBack: left.rows[0].n === 0,
        replacedConnection: lostPid !== 0 && next.pid !== lostPid,
        reportedAsIdleClose: lines.some((line) => line.includes(idleCloseMessage)),
        next: next.name,
        visibleNext: visible.rows[0].name,
      };
    });
  },

  async 'idle-connection-closed'() {
    const lines = recordConsoleErrors();
    return withRoster(async (side) => {
      const pid = await withFreezeTransaction(async (client) => {
        const row = await client.query('select pg_backend_pid() as pid');
        return row.rows[0].pid;
      });
      const stopped = await side.query('select pg_terminate_backend($1::int) as stopped', [pid]);
      if (stopped.rows[0].stopped !== true) throw new Error('idle backend was not stopped');
      const logged = await waitForIdleClose(lines);
      const next = await withFreezeTransaction(async (client) => {
        const identity = await client.query('select pg_backend_pid() as pid');
        await client.query("insert into roster (id, name) values (6, 'Gia')");
        const row = await client.query('select name from roster where id = 6');
        return { pid: identity.rows[0].pid, name: row.rows[0].name };
      });
      const visible = await side.query('select name from roster where id = 6');
      return {
        logged,
        replacedConnection: Number(next.pid) !== Number(pid),
        next: next.name,
        visibleNext: visible.rows[0].name,
      };
    });
  },

  async 'reused-connection-listeners'() {
    return withRoster(async () => {
      const inside = async () => withFreezeTransaction(async (client) => {
        const identity = await client.query('select pg_backend_pid() as pid');
        return { pid: Number(identity.rows[0].pid), listeners: client.listenerCount('error') };
      });
      const first = await inside();
      const second = await inside();
      const third = await inside();
      return {
        reused: first.pid === second.pid && second.pid === third.pid,
        listenersFirst: first.listeners,
        listenersSecond: second.listeners,
        listenersThird: third.listeners,
      };
    });
  },

  async 'statement-timeout'() {
    return withRoster(async (side) => {
      let failure = { message: '', code: '' };
      try {
        await withFreezeTransaction(async (client) => {
          await client.query("insert into roster (id, name) values (9, 'Slow')");
          await client.query('select pg_sleep(30)');
          return 'finished';
        });
      } catch (error) {
        failure = errorFacts(error);
      }
      const left = await side.query('select count(*)::int as n from roster where id = 9');
      const next = await withFreezeTransaction(async (client) => {
        await client.query("insert into roster (id, name) values (8, 'Nia')");
        const row = await client.query('select name from roster where id = 8');
        return row.rows[0].name;
      });
      const visible = await side.query('select name from roster where id = 8');
      return {
        code: failure.code,
        rolledBack: left.rows[0].n === 0,
        next,
        visibleNext: visible.rows[0].name,
      };
    });
  },
};

const scenario = process.argv[2];
const run = scenarios[scenario];
if (!run) {
  process.stderr.write(`Unknown freeze scenario: ${scenario ?? ''}\n`);
  process.exit(2);
}

try {
  const result = await run();
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  process.stderr.write(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.stderr.write('\n');
  process.exit(1);
}
