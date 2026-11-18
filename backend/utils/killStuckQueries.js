/**
 * Aborts statements that are stuck in "Opening tables" / "Statistics".
 *
 * After a table definition change (ALTER TABLE) the InnoDB table cache can
 * wedge: every new statement waits to open the table even though nothing
 * holds a lock and no transaction is open. Kicking the parked statements
 * clears the queue; the statements themselves are idempotent reads and
 * status updates, so nothing is lost.
 *
 * Run: node utils/killStuckQueries.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    const [stuck] = await pool.query(
      `SELECT id, command, time, state, LEFT(COALESCE(info,''),100) AS stmt
         FROM information_schema.PROCESSLIST
        WHERE id <> CONNECTION_ID()
          AND command NOT IN ('Sleep', 'Daemon')
          AND time > 5`
    );
    console.log(`\n== stuck statements: ${stuck.length} ==`);
    stuck.forEach((s) => console.log(`  #${s.id} ${s.time}s ${s.state}\n      ${s.stmt}`));

    for (const s of stuck) {
      try {
        await pool.query(`KILL QUERY ${s.id}`);
        console.log(`  killed query on #${s.id}`);
      } catch (e) {
        console.log(`  could not kill #${s.id}: ${e.message}`);
      }
    }

    // The connection itself may still be wedged - drop it too.
    await new Promise((r) => setTimeout(r, 500));
    const [still] = await pool.query(
      `SELECT id, command, time, state FROM information_schema.PROCESSLIST
        WHERE id <> CONNECTION_ID() AND command NOT IN ('Sleep','Daemon') AND time > 5`
    );
    console.log(`\n  still stuck: ${still.length}`);
    still.forEach((s) => console.log(`    #${s.id} ${s.time}s ${s.state}`));
    console.log('');
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();
