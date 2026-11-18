const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { resolveUserRole, isLibraryAdminRole, isConfirmedSuperAdmin } = require('./userRoles');
const { readSessionCookie } = require('./sessionCookie');
const { corsOrigin } = require('./originPolicy');

let io = null;

function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true
    },
    pingTimeout: 60000
  });

  io.use(async (socket, next) => {
    try {
      const token = readSessionCookie({ headers: socket.handshake.headers });
      if (!token) return next(new Error('Authentication required'));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const [rows] = await pool.query(
        `SELECT id, email, customer_id, role, role_id, status, must_change_password,
                session_version,
                (must_change_password = 1 AND temporary_password_expires_at IS NOT NULL
                  AND temporary_password_expires_at <= NOW()) AS temporary_password_expired
         FROM users WHERE id = ?`,
        [decoded.id]
      );
      if (
        !rows.length ||
        rows[0].status !== 'ACTIVE' ||
        rows[0].must_change_password ||
        Number(rows[0].temporary_password_expired) === 1 ||
        Number(decoded.session_version || 0) !== Number(rows[0].session_version || 0)
      ) {
        return next(new Error('Authentication required'));
      }
      const role = await resolveUserRole(pool, rows[0]);
      if (!role) return next(new Error('Invalid role assignment'));
      socket.data.user = {
        id: rows[0].id,
        role,
        email: rows[0].email,
        customer_id: rows[0].customer_id
      };
      next();
    } catch (err) {
      next(new Error('Authentication required'));
    }
  });

  io.on('connection', (socket) => {
    const { role, id: userId } = socket.data.user;

    if (isLibraryAdminRole(role)) {
      socket.join('librarians');
      socket.join(`librarian-owner-${userId}`);
      if (isConfirmedSuperAdmin(socket.data.user)) socket.join('super-administrators');
    }
    socket.join(`user-${userId}`);

    socket.on('disconnect', () => {});
  });

  return io;
}

// Emit an event to the librarian room (real-time updates)
function emitToLibrarians(event, payload) {
  if (io) {
    io.to('librarians').emit(event, payload);
  }
}

function emitToLibraryOwners(ownerAdminIds, event, payload) {
  if (!io) return;
  const ownerIds = [...new Set((Array.isArray(ownerAdminIds) ? ownerAdminIds : [ownerAdminIds])
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))];
  const rooms = [...ownerIds.map((id) => `librarian-owner-${id}`), 'super-administrators'];
  io.to(rooms).emit(event, payload);
}

// Emit an event to EVERY connected client. Used for `library:changed` so any
// page any user is looking at (catalog, inventory, borrow desk) reloads its
// data the moment a borrow/return/book change happens anywhere — nobody has
// to refresh.
function emitToAll(event, payload) {
  if (io) {
    io.emit(event, payload);
  }
}

// Emit to a specific user room
function emitToUser(userId, event, payload) {
  if (io) {
    io.to(`user-${userId}`).emit(event, payload);
  }
}

function disconnectUserSessions(userId) {
  if (io) {
    io.in(`user-${userId}`).disconnectSockets(true);
  }
}

function getUserSocket(io) {
  return io;
}

module.exports = {
  initSocket,
  emitToLibrarians,
  emitToLibraryOwners,
  emitToUser,
  emitToAll,
  disconnectUserSessions,
  getUserSocket
};
