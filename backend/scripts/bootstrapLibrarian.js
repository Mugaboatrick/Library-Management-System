const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { generateCustomerId } = require('../utils/customerUtils');
const { passwordStrengthError } = require('../utils/passwordStrength');

const LOCK_NAME = 'hope_haven_library_bootstrap_librarian';

async function bootstrapLibrarian() {
  const firstName = String(process.env.BOOTSTRAP_ADMIN_FIRST_NAME || '').trim();
  const lastName = String(process.env.BOOTSTRAP_ADMIN_LAST_NAME || '').trim();
  const email = String(process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();
  const password = String(process.env.BOOTSTRAP_ADMIN_PASSWORD || '');

  if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100) {
    throw new Error('Provide valid BOOTSTRAP_ADMIN_FIRST_NAME and BOOTSTRAP_ADMIN_LAST_NAME values.');
  }
  if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid BOOTSTRAP_ADMIN_EMAIL.');
  }
  const passwordError = passwordStrengthError(password);
  if (passwordError) throw new Error(passwordError);

  let connection;
  let lockAcquired = false;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    const [locks] = await connection.query('SELECT GET_LOCK(?, 10) AS acquired', [LOCK_NAME]);
    if (Number(locks[0]?.acquired) !== 1) {
      throw new Error('Could not obtain the one-time librarian bootstrap lock.');
    }
    lockAcquired = true;

    await connection.beginTransaction();
    transactionStarted = true;

    const [existingLibrarians] = await connection.query(
      "SELECT id FROM users WHERE role = 'LIBRARIAN' LIMIT 1 FOR UPDATE"
    );
    if (existingLibrarians.length > 0) {
      throw new Error('A librarian already exists. Bootstrap is only allowed once.');
    }

    const [existingEmail] = await connection.query(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (existingEmail.length > 0) {
      throw new Error('That email address is already in use.');
    }

    const [roles] = await connection.query(
      "SELECT id FROM roles WHERE name = 'LIBRARIAN' LIMIT 1"
    );
    if (roles.length === 0) {
      throw new Error('The LIBRARIAN role is missing. Import the rebuilt schema first.');
    }

    const customerId = await generateCustomerId('LIBRARIAN', connection);
    const passwordHash = await bcrypt.hash(password, 10);
    const [created] = await connection.query(
      `INSERT INTO users
         (first_name, last_name, email, password, role, role_id, customer_id, status)
       VALUES (?, ?, ?, ?, 'LIBRARIAN', ?, ?, 'ACTIVE')`,
      [firstName, lastName, email, passwordHash, roles[0].id, customerId]
    );

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'LIBRARIAN_BOOTSTRAPPED', 'USER', ?, ?)`,
      [created.insertId, created.insertId, 'Initial librarian account created by the one-time setup command']
    );

    await connection.commit();
    transactionStarted = false;
    console.log(`Initial librarian account created for ${email} (${customerId}).`);
    console.log('The supplied password was stored as a bcrypt hash and was not printed.');
  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
        transactionStarted = false;
      } catch (rollbackError) {
        console.error('Bootstrap rollback failed:', rollbackError.message);
      }
    }
    throw error;
  } finally {
    if (connection && lockAcquired) {
      try {
        await connection.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
      } catch (error) {
        console.error('Could not release the librarian bootstrap lock:', error.message);
      }
    }
    if (connection) connection.release();
  }
}

bootstrapLibrarian()
  .catch((error) => {
    console.error('Librarian bootstrap failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await pool.end();
    } catch (error) {
      console.error('Could not close the database pool:', error.message);
      process.exitCode = 1;
    }
  });
