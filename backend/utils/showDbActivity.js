/**
 * Finds what is blocking the database: metadata locks, idle-in-transaction
 * connections and long running transactions. Read-only diagnostics.
 * Run: node utils/showDbActivity.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    console.log('\n== processlist (non-sleep) ==');
    const [procs] = await pool.query(
      `SELECT id, user, command, time, state, LEFT(COALESCE(info,''),150) AS stmt
         FROM information_schema.PROCESSLIST
        WHERE command <> 'Sleep' AND id <> CONNECTION_ID()
        ORDER BY time DESC`
    );
    procs.forEach((p) => console.log(`  #${p.id} cmd=${p.command} time=${p.time}s state=${p.state}\n      ${p.stmt}`));

    console.log('\n== idle-in-transaction connections (they hold locks) ==');
    const [idle] = await pool.query(
      `SELECT id, user, time, state, LEFT(COALESCE(info,''),120) AS stmt
         FROM information_schema.PROCESSLIST
        WHERE command = 'Sleep' AND state LIKE '%transaction%' AND id <> CONNECTION_ID()`
    );
    if (idle.length === 0) console.log('  (none)');
    idle.forEach((p) => console.log(`  #${p.id} idle ${p.time}s state=${p.state} last=${p.stmt}`));

    console.log('\n== open transactions ==');
    const [trx] = await pool.query(
      `SELECT trx_id, trx_state, trx_started, trx_mysql_thread_id, trx_rows_locked, trx_rows_modified,
              LEFT(COALESCE(trx_query,''),140) AS q
         FROM information_schema.INNODB_TRX
        WHERE trx_mysql_thread_id <> 0`
    );
    if (trx.length === 0) console.log('  (none)');
    trx.forEach((t) => console.log(
      `  trx=${t.trx_id} thread=${t.trx_mysql_thread_id} state=${t.trx_state} started=${t.trx_started} locked=${t.trx_rows_locked} mod=${t.trx_rows_modified}\n      ${t.q}`
    ));

    console.log('\n== metadata locks (MariaDB) ==');
    try {
      const [ml] = await pool.query(
        `SELECT * FROM information_schema.METADATA_LOCK_INFO`
      );
      console.log(ml.length ? JSON.stringify(ml, null, 2) : '  (none reported)');
    } catch (e) {
      console.log('  (not available on this server: ' + e.message + ')');
    }

    console.log('\n== table states for the tables we touch ==');
    const [t] = await pool.query(
      `SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS, ENGINE
         FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('book_copies','users','books','borrowings')`
    );
    t.forEach((r) => console.log(`  ${r.TABLE_NAME} type=${r.TABLE_TYPE} rows=${r.TABLE_ROWS} engine=${r.ENGINE}`));

    console.log('');
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();
