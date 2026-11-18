const { pool } = require('../config/db');

const target = {
  customerId: 'LIB0001',
  email: 'librarian@hopehavenschool.org',
  firstName: 'System',
  lastName: 'Administrator'
};

async function columnExists(table, column) {
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return rows.length > 0;
}

async function run() {
  const [matches] = await pool.query(
    `SELECT id, first_name, last_name, email, customer_id, role, status
     FROM users WHERE customer_id = ? OR email = ?`,
    [target.customerId, target.email]
  );
  if (
    matches.length !== 1 ||
    matches[0].customer_id !== target.customerId ||
    matches[0].email.toLowerCase() !== target.email ||
    matches[0].first_name !== target.firstName ||
    matches[0].last_name !== target.lastName ||
    matches[0].status !== 'ACTIVE' ||
    !['LIBRARIAN', 'SUPER_ADMIN'].includes(matches[0].role)
  ) {
    throw new Error('LIB0001 does not match the confirmed active System Administrator account; no migration was applied.');
  }

  if (!(await columnExists('roles', 'is_admin'))) {
    await pool.query('ALTER TABLE roles ADD COLUMN is_admin TINYINT(1) NOT NULL DEFAULT 0');
  }
  if (!(await columnExists('roles', 'responsibility'))) {
    await pool.query("ALTER TABLE roles ADD COLUMN responsibility VARCHAR(30) NOT NULL DEFAULT 'NONE'");
  }
  const [roleColumn] = await pool.query(
    `SELECT DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`
  );
  if (roleColumn.length !== 1) throw new Error('Could not inspect users.role; no role assignment was changed.');
  if (roleColumn[0].DATA_TYPE.toLowerCase() !== 'varchar') {
    await pool.query("ALTER TABLE users MODIFY role VARCHAR(50) NOT NULL DEFAULT 'STUDENT'");
  }

  await pool.query(
    `INSERT INTO roles (name, description, is_admin, responsibility) VALUES
      ('SUPER_ADMIN', 'Unrestricted system administrator', 1, 'ALL'),
      ('SECONDARY_ADMIN', 'Secondary education administrator', 1, 'SECONDARY'),
      ('TVET_ADMIN', 'Technical and vocational education administrator', 1, 'TVET')
     ON DUPLICATE KEY UPDATE
      description = VALUES(description),
      is_admin = VALUES(is_admin),
      responsibility = VALUES(responsibility)`
  );
  await pool.query(
    `UPDATE roles SET is_admin = 1, responsibility = 'ALL'
     WHERE name = 'LIBRARIAN'`
  );
  await pool.query(
    `UPDATE roles SET is_admin = 0, responsibility = 'NONE'
     WHERE name IN ('STUDENT', 'TEACHER', 'GUEST')`
  );
  await pool.query(
    `CREATE TABLE IF NOT EXISTS admin_password_tokens (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token_hash CHAR(64) NOT NULL UNIQUE,
      purpose ENUM('INVITE', 'RESET') NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME NULL,
      revoked_at DATETIME NULL,
      created_by INT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_admin_password_tokens_user (user_id),
      CONSTRAINT fk_admin_password_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_admin_password_tokens_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  );

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [locked] = await conn.query(
      `SELECT id, role FROM users
       WHERE customer_id = ? AND email = ? AND first_name = ? AND last_name = ? AND status = 'ACTIVE'
       FOR UPDATE`,
      [target.customerId, target.email, target.firstName, target.lastName]
    );
    if (locked.length !== 1 || !['LIBRARIAN', 'SUPER_ADMIN'].includes(locked[0].role)) {
      throw new Error('The confirmed Super Admin account changed during migration; assignment was cancelled.');
    }

    const [superRoles] = await conn.query(
      "SELECT id FROM roles WHERE name = 'SUPER_ADMIN' LIMIT 1"
    );
    if (superRoles.length !== 1) throw new Error('SUPER_ADMIN role could not be established.');

    if (locked[0].role !== 'SUPER_ADMIN') {
      await conn.query(
        `UPDATE users SET role = 'SUPER_ADMIN', role_id = ?
         WHERE id = ? AND customer_id = ? AND email = ?`,
        [superRoles[0].id, locked[0].id, target.customerId, target.email]
      );
      await conn.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES (?, 'SUPER_ADMIN_ASSIGNED', 'ADMIN', ?, ?)`,
        [locked[0].id, locked[0].id, 'Confirmed Super Admin role assigned to existing LIB0001 account; password and account data preserved.']
      );
    }
    await conn.commit();
    console.log('Super Admin schema ready; the confirmed LIB0001 account is assigned SUPER_ADMIN.');
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

run()
  .catch((err) => {
    console.error(`Super Admin migration failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
