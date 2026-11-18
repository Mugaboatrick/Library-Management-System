const { pool } = require('../config/db');

async function run() {
  const [tokenTables] = await pool.query(
    `SELECT 1 FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_password_tokens'`
  );
  if (!tokenTables.length) {
    throw new Error('admin_password_tokens does not exist. Run the Super Admin upgrade first.');
  }

  const [columns] = await pool.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'admin_password_tokens'
       AND COLUMN_NAME = 'revoked_at'`
  );
  if (!columns.length) {
    await pool.query('ALTER TABLE admin_password_tokens ADD COLUMN revoked_at DATETIME NULL AFTER used_at');
  }

  const [sessionColumns] = await pool.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'users'
       AND COLUMN_NAME = 'session_version'`
  );
  if (!sessionColumns.length) {
    await pool.query('ALTER TABLE users ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 0 AFTER status');
  }
  console.log('Administrator invitation and session invalidation schema is ready.');
}

if (require.main === module) {
  run()
    .catch((error) => {
      console.error('Administrator invitation migration failed:', error.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = { run };
