# Hope Haven Library

**Library Management System** · _Read • Learn • Grow_

A full-stack web application for managing a modern school library: physical book inventory, QR-code access cards, borrowing/returning, automatic fine calculation, and an online e-book reading platform.

## Tech Stack

| Layer     | Technology                                      |
|-----------|-------------------------------------------------|
| Frontend  | React.js, Tailwind CSS, React Router, Axios     |
| Backend   | Node.js, Express.js, JWT Authentication          |
| Database  | MySQL                                           |
| Extra     | QR Code Generation, QR Scanning, PDF Reader, Cron Jobs for Fines, File Uploads |

## Features by Role

### Librarian (Administrator)
- Login
- Manage users (students/teachers/guests)
- Manage books & copies, retire books (DAMAGED / LOST / DECOMMISSIONED)
- Generate & regenerate QR access cards
- Borrow & return books (QR scan workflow, plus manual student search by name or student ID)
- Upload e-books (PDF/EPUB)
- Manage & record fines and payments
- View reports & audit logs

### Student
- Librarian-created account / QR login
- Borrow up to **30** books
- View QR card, search books, read e-books, history, fines

### Teacher
- Librarian-created account / QR login
- Borrow up to **30** books
- View QR card, search books, read e-books, history, fines

### Guest
- Temporary account (created by librarian)
- Borrow up to **30** books
- View QR card, search books, read e-books

## Borrowing Rules
- Scan customer QR → verify user → check fine status → scan book → create loan → generate due date
- Manual alternative: search a registered student by name, student ID, or email on the Borrow / Return page, select the exact account, then scan books with the same USB scanner. The server re-verifies the selected account and all borrowing limits.
- Students, teachers and guests may each have up to 30 active loans; librarians are not borrowers.
- Physical barcode/QR scanner setup and verification: see [SCANNER_SETUP.md](SCANNER_SETUP.md).

## Fine Calculation
- Formula: `Fine = Overdue Days × Daily Rate` (backend default 100 RWF/day; configurable)
- If unpaid fines exceed the threshold, the account is **BLOCKED**
- Payment methods: Cash, Mobile Money, Bank Transfer

## Project Structure

```
part/
├── backend/                 # Node.js + Express API
│   ├── config/db.js         # MySQL pool
│   ├── controllers/         # auth, user, book, borrow, fine, ebook, report
│   ├── middleware/          # auth (JWT), upload (multer)
│   ├── routes/              # API routes
│   ├── utils/               # QR generator, customer id, fine utils, seed
│   ├── cron/fineCron.js     # daily fine calculation
│   ├── uploads/             # uploaded ebook files & QR images
│   ├── .env                 # configuration
│   └── server.js            # entry point
├── frontend/                # React + Tailwind
│   └── src/
│       ├── components/      # layout, common
│       ├── context/         # AuthContext
│       ├── pages/           # auth, admin, user pages
│       ├── services/        # axios API services
│       └── App.js
└── database/
    ├── hope_haven_library_rebuilt.sql # complete current schema and reference data
    ├── migrate_live_to_rebuilt.sql   # staged legacy data migration
    ├── DATABASE_STRUCTURE.md         # source/schema analysis
    └── DATABASE_SETUP.md             # safe install and recovery steps
```

## Database

The complete current schema, its source-code mapping and the safe fresh-install/data-recovery procedures are documented in [`database/DATABASE_STRUCTURE.md`](database/DATABASE_STRUCTURE.md) and [`database/DATABASE_SETUP.md`](database/DATABASE_SETUP.md). Use [`database/hope_haven_library_rebuilt.sql`](database/hope_haven_library_rebuilt.sql) for a fresh database; the older `database/schema.sql` and `database/seed.sql` are not the complete production rebuild path.

---

## Setup & Installation

### Prerequisites
- Node.js (v18+)
- MySQL Server (running on localhost:3306)

### 1. Create the Database

For the current schema, follow [`database/DATABASE_SETUP.md`](database/DATABASE_SETUP.md). The rebuild script creates the database and reference data, but intentionally creates no demo accounts or sample books. Create the first librarian with the documented one-time backend bootstrap command. Do not import the preserved legacy dump into the live database: it contains `DROP TABLE` statements and must only be imported into a new, isolated staging database.

### 2. Configure Backend

Edit `backend/.env` and set your MySQL credentials:

```env
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=hope_haven_library
DB_PORT=3306

JWT_SECRET=change_this_to_a_long_random_string
DAILY_FINE_RATE=100
FINE_BLOCK_THRESHOLD=5000
# Optional; used only by the backend Google Books metadata lookup.
GOOGLE_BOOKS_API_KEY=your_google_books_api_key
# Optional; enables natural-language answers from the Library AI Assistant.
# Keep this key in the backend environment only; never use a VITE_ variable.
OPENAI_API_KEY=your_openai_api_key
OPENAI_MODEL=gpt-4o-mini
```

The Google Books key is optional and must remain in `backend/.env`; never add
it to frontend `VITE_` variables or commit the real key.

The Library AI Assistant uses authenticated, role-aware database lookups for
live library questions and documented workflows for operational guidance.
When `OPENAI_API_KEY` is configured, it may also answer general library
questions through the configured OpenAI model. Without that key, it does not
invent answers or records; it returns documented guidance or says it cannot
verify an answer. The API key remains on the backend and is never exposed to
the frontend. When the provider is enabled, non-sensitive conversation turns
are sent to the configured provider to maintain context.

For administrator invitation email, SMTP test delivery, required production
environment variables, and manual invitation links when SMTP is unavailable,
see [`backend/SMTP_SETUP.md`](backend/SMTP_SETUP.md).

### 3. Install & Start Backend

```bash
cd backend
npm install
npm start        # or: npm run dev  (nodemon)
```

Server runs on **http://localhost:5000**

(Optional legacy demo seed; do not use this in production or on a recovered database. It creates accounts with published default passwords. Use the one-time librarian bootstrap for a real installation.)
```bash
npm run seed
```

### 4. Install & Start Frontend

```bash
cd frontend
npm install
npm run dev
```

Open the local URL printed by Vite (default **http://localhost:5173**).

---

## Demo Accounts

These accounts are created only by the optional legacy demo seed, not by the current rebuild or secure librarian bootstrap. Do not use the demo seed in a production or recovered database.

| Role      | Email                         | Password    |
|-----------|-------------------------------|-------------|
| Librarian | librarian@hopehaven.edu       | admin123    |
| Student   | student@hopehaven.edu         | student123  |
| Teacher   | teacher@hopehaven.edu         | teacher123  |
| Guest     | guest@hopehaven.edu           | guest123    |

---

## API Overview (Base URL: `http://localhost:5000/api`)

| Method | Endpoint                     | Access       | Description |
|--------|------------------------------|--------------|-------------|
| POST   | /auth/register               | librarian    | Create a student, teacher or guest account |
| POST   | /auth/login                  | public       | Login, returns JWT |
| GET    | /auth/me                     | any          | Current profile + QR card |
| PUT    | /auth/change-password        | any          | Change password |
| GET/POST | /users                     | librarian    | Manage users |
| PUT    | /users/:id/block             | librarian    | Block/unblock |
| POST   | /users/:id/qrcards/regenerate| librarian    | Regenerate QR card |
| GET/POST | /books                     | all read / lib write | Book inventory |
| POST   | /books/:id/copies            | librarian    | Add copies |
| PUT    | /books/retire/:id            | librarian    | Retire a copy |
| POST   | /borrowings/borrow           | librarian    | Borrow book |
| POST   | /borrowings/return           | librarian    | Return book (calc fine) |
| GET    | /borrowings/mine             | any          | My borrow history |
| GET/POST | /fines                     | lib / own     | Fines management |
| POST   | /fines/:fine_id/pay          | librarian    | Record payment |
| GET/POST | /ebooks                    | all read / lib write | E-book library |
| GET    | /ebooks/:id/read             | protected    | Stream PDF/EPUB (auth) |
| POST   | /ebooks/bookmarks            | any          | Save bookmark |
| GET    | /reports/dashboard           | librarian    | Dashboard stats |
| GET    | /reports/most-borrowed       | librarian    | Most borrowed books |
| GET    | /reports/monthly-trends      | librarian    | Monthly trend |
| GET    | /reports/audit-logs          | librarian    | Audit trail |
| POST   | /reports/run-fine-cron       | librarian    | Run fine cron manually |

---

## Notes
- The fine-cron job runs automatically every day at midnight (node-cron) and can also be triggered manually via `POST /api/reports/run-fine-cron`.
- The e-book reader serves files through a protected, authenticated API (direct file URLs are not exposed). Right-click is disabled in the reader for content protection.
- QR cards are generated automatically on registration and can be regenerated by the librarian.
