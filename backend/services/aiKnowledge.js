// Structured knowledge base for the Hope Haven Library Assistant.
// This is feature/workflow knowledge, not a substitute for live database data.
// Time-sensitive answers should still use the context returned by aiService.

const BRAND = require('../config/branding');

const aiKnowledge = {
  assistant: {
    name: BRAND.assistantName,
    purpose: `Support ${BRAND.name} — ${BRAND.description} users with library functionality, navigation, books, E-books, borrowing, returns, reports, and troubleshooting.`,
    supported_languages: ['English', 'Kinyarwanda'],
    scope: [
      'Library books and physical copies',
      'E-books and reading',
      'Borrowing and returns',
      'Reports and statistics',
      'Educational categories and classes',
      'Accounts and permissions',
      'Navigation and troubleshooting',
    ],
    out_of_scope: [
      'General business advice unrelated to the library',
      'Medical, legal, or financial advice',
      'Personal relationships or non-library topics',
    ],
    source_files: [
      'frontend/src/App.jsx',
      'frontend/src/components/layout/Sidebar.jsx',
      'frontend/src/pages/admin/Borrow.jsx',
      'frontend/src/pages/admin/Books.jsx',
      'frontend/src/pages/admin/AdminAddBook.jsx',
      'frontend/src/pages/admin/Users.jsx',
      'frontend/src/pages/admin/Members.jsx',
      'frontend/src/pages/admin/Categories.jsx',
      'frontend/src/pages/admin/Reports.jsx',
      'frontend/src/pages/admin/Ebooks.jsx',
      'frontend/src/pages/admin/Fines.jsx',
      'frontend/src/pages/MyFines.jsx',
      'frontend/src/pages/admin/Borrowings.jsx',
      'frontend/src/pages/Notifications.jsx',
      'frontend/src/pages/Settings.jsx',
      'backend/routes/borrowRoutes.js',
      'backend/routes/userRoutes.js',
      'backend/routes/fineRoutes.js',
      'backend/routes/notificationRoutes.js',
      'backend/routes/accountRequestRoutes.js',
      'backend/controllers/borrowController.js',
      'backend/controllers/bookController.js',
      'backend/controllers/userController.js',
      'backend/controllers/fineController.js',
      'backend/controllers/notificationController.js',
      'backend/controllers/accountRequestController.js',
      'backend/controllers/reportController.js',
      'backend/controllers/ebookController.js',
      'backend/utils/fineUtils.js',
    ],
  },
  pages: [
    {
      id: 'dashboard',
      title: 'Dashboard',
      routes: [
        { role: 'LIBRARIAN', path: '/admin' },
        { role: 'STUDENT', path: '/student' },
        { role: 'TEACHER', path: '/teacher' },
        { role: 'GUEST', path: '/guest' },
      ],
      purpose: 'Overview of library activity, personal loans, or operational metrics depending on role.',
      data: ['active loans', 'overdue loans', 'available books', 'recent activity'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'books',
      title: 'Books',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/books' },
        { role: 'STUDENT', path: '/books' },
        { role: 'TEACHER', path: '/books' },
        { role: 'GUEST', path: '/books' },
      ],
      purpose: 'Physical book catalogue, classifications, shelf locations, copies, covers, and bulk import.',
      data: ['title', 'author', 'category', 'subject', 'ISBN', 'publisher', 'publication year', 'format', 'price', 'shelf location', 'condition', 'copies', 'availability'],
      workflows: ['Add book', 'Edit book', 'Bulk import', 'Add copies', 'Assign barcode', 'Assess condition'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'ebook-management',
      title: 'E-book Management',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/ebooks' },
        { role: 'STUDENT', path: '/reader' },
        { role: 'TEACHER', path: '/reader' },
        { role: 'GUEST', path: '/reader' },
      ],
      purpose: 'E-book catalogue, protected/unprotected access, reading sessions, downloads, bookmarks, and covers.',
      data: ['title', 'author', 'subject', 'section', 'grade level', 'ISBN', 'format', 'access mode', 'protection', 'cover', 'file path', 'file size'],
      workflows: ['Upload e-book', 'Update metadata', 'Update access mode', 'Read e-book', 'Download e-book', 'Bookmark', 'Update cover'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'borrow-return',
      title: 'Borrow / Return',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/borrow' },
        { role: 'LIBRARIAN', path: '/admin/borrowings' },
        { role: 'STUDENT', path: '/books' },
        { role: 'TEACHER', path: '/books' },
        { role: 'GUEST', path: '/books' },
      ],
      purpose: 'Physical and digital borrowing, approval, returns, due dates, and loan status.',
      data: ['copy code', 'barcode', 'book title', 'customer', 'status', 'due date', 'return date', 'overdue days', 'fine', 'compensation'],
      workflows: ['Borrow', 'Approve', 'Reject', 'Return', 'Return mine', 'Check status'],
      rules: ['Borrowing limit', 'Overdue fine', 'Damage compensation', 'Pending requests'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'reports',
      title: 'Reports',
      routes: [{ role: 'LIBRARIAN', path: '/admin/reports' }],
      purpose: 'Operational borrowing, catalog, user, fine, and audit reports.',
      data: ['dashboard', 'analytics', 'section records', 'most borrowed', 'monthly trends', 'users', 'fines', 'audit logs'],
      workflows: ['View dashboard', 'Filter reports', 'Download/print reports', 'Run fine cron'],
      roles: ['LIBRARIAN'],
    },
    {
      id: 'users-accounts',
      title: 'Users and Accounts',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/users' },
        { role: 'LIBRARIAN', path: '/admin/members' },
        { role: 'STUDENT', path: '/settings' },
      ],
      purpose: 'Member accounts, roles, education assignments, QR cards, and account settings.',
      data: ['user', 'role', 'class', 'education category', 'secondary class', 'academic combination', 'vocational level/program', 'status', 'physical card'],
      workflows: ['Create user', 'Update user', 'Block user', 'Reset password', 'QR card', 'Education assignment'],
      roles: ['LIBRARIAN', 'STUDENT'],
    },
    {
      id: 'education',
      title: 'Education',
      routes: [{ role: 'LIBRARIAN', path: '/admin/members' }],
      purpose: 'Educational Structure and Managed Accounts are available inside Members & Login; the librarian manages categories, classes, combinations, vocational levels/programs, student assignments, and transfers there.',
      data: ['category', 'pathway', 'class', 'level', 'program', 'academic combination', 'student assignment'],
      roles: ['LIBRARIAN'],
    },
    {
      id: 'categories-shelf',
      title: 'Categories and Shelf Locations',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/categories' },
        { role: 'LIBRARIAN', path: '/settings?section=shelf-locations' },
      ],
      purpose: 'Book categories, subjects, shelf locations, and storage arrangements.',
      data: ['category', 'subject', 'shelf location', 'storage arrangement'],
      roles: ['LIBRARIAN'],
    },
    {
      id: 'settings',
      title: 'Settings',
      routes: [{ role: 'LIBRARIAN', path: '/settings' }, { role: 'STUDENT', path: '/settings' }],
      purpose: 'Account, session, notification, and library configuration settings.',
      data: ['account', 'session', 'preferences', 'library settings'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'fines-payments',
      title: 'Fines and Payments',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/fines' },
        { role: 'STUDENT', path: '/my-fines' },
        { role: 'TEACHER', path: '/my-fines' },
        { role: 'GUEST', path: '/my-fines' },
      ],
      purpose: 'The librarian reviews fines and records payments; members see their own fines.',
      data: ['overdue fines', 'damage compensation', 'payments', 'paid status', 'outstanding balance'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'members-and-cards',
      title: 'Members, QR Cards, and Login',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/members' },
        { role: 'LIBRARIAN', path: '/admin/qr-cards' },
        { role: 'LIBRARIAN', path: '/admin/users' },
        { role: 'STUDENT', path: '/my-qr' },
        { role: 'TEACHER', path: '/my-qr' },
        { role: 'GUEST', path: '/my-qr' },
      ],
      purpose: 'The librarian manages member accounts, managed educational accounts, and QR cards. Members can view their own QR card.',
      data: ['account status', 'role', 'customer ID', 'QR card', 'education assignment'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
    {
      id: 'notifications',
      title: 'Notifications',
      routes: [
        { role: 'LIBRARIAN', path: '/admin/notifications' },
        { role: 'STUDENT', path: '/notifications' },
        { role: 'TEACHER', path: '/notifications' },
        { role: 'GUEST', path: '/notifications' },
      ],
      purpose: 'The librarian uses the Notifications Center; members view their own notifications.',
      data: ['messages', 'reminders', 'read state', 'bookmarks'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
    },
  ],
  workflows: [
    {
      id: 'add-book',
      title: 'Add a physical book',
      intents: ['BOOK_MANAGEMENT'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['add', 'create', 'new', 'register'],
        ['book', 'title'],
      ],
      answer: [
        'Open Books from the librarian navigation and click Add New Book.',
        'Step 1, Book Information: enter the required title and category. Author, subject (selected from the chosen category when configured), publisher, and description are available as appropriate.',
        'Complete Classification and Location. The form uses the configured educational category and class/level options. Publication year, ISBN, shelf location, and book price are optional where marked optional.',
        'The Book Cover section has an optional Upload Cover control; supported image files are limited to 5 MB.',
        'Click Next to open Step 2: Add New Copy. Confirm or generate each copy barcode/ID, set its physical condition, and add another copy if needed (up to 20 in this form). A damage description is required for DAMAGED or NEEDS_REPAIR copies.',
        'Click Save Book. The title and registered copies are saved together. Confirm the new title and copy availability on the Books page. Use Add New Copy later to register more copies for an existing title.',
      ].join('\n\n'),
    },
    {
      id: 'upload-book-cover',
      title: 'Upload a book cover',
      intents: ['BOOK_MANAGEMENT'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['upload', 'add', 'change', 'replace'],
        ['cover', 'image', 'photo'],
      ],
      answer: 'On the librarian Books page, click Add New Book (or Edit on an existing book) and use the Book Cover section’s Upload Cover button. The cover is optional; image files up to 5 MB are accepted. When adding a new physical book, save the form to upload the selected cover with the book record.',
    },
    {
      id: 'add-book-copies',
      title: 'Register additional book copies',
      intents: ['BOOK_MANAGEMENT', 'BARCODE_HELP'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['copy', 'copies', 'barcode', 'barcodes'],
        ['add', 'register', 'multiple', 'more', 'another', 'new'],
      ],
      answer: 'On the librarian Books page, click Add New Copy. Select or search for the existing hard-copy title, then enter, scan, or generate a unique barcode/Copy ID for the physical copy. Set its shelf location and initial physical condition, then save. For a new title, Add New Book has a Step 2: Add New Copy where you can register up to 20 copies before saving.',
    },
    {
      id: 'edit-book',
      title: 'Edit a book',
      intents: ['BOOK_MANAGEMENT'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['edit', 'update', 'change'],
        ['book', 'title', 'details'],
      ],
      answer: 'Open the librarian Books page, find the title, and select its Edit (pencil) action. Update the available book information and click Save Changes. Use Manage Copies/Add New Copy for physical copy records and their barcodes.',
    },
    {
      id: 'search-books',
      title: 'Search the book catalogue',
      intents: ['BOOK_MANAGEMENT'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['find', 'search', 'browse', 'look for', 'where'],
        ['book', 'books', 'catalog', 'catalogue', 'igitabo', 'ibitabo'],
      ],
      keywords_rw: [
        ['shaka', 'shakisha', 'nshaka', 'aho', 'giherereye'],
        ['igitabo', 'ibitabo', 'kopi'],
      ],
      answer_by_role: {
        LIBRARIAN: 'Open Admin > Books and use the search and filters to locate a title. Open the record to review its details, copies, barcode, condition, and availability.',
        STUDENT: 'Open Books, then search by title, author, category, subject, or ISBN. Open a result to see its details and availability; shelf location is shown when recorded.',
        TEACHER: 'Open Books, then search by title, author, category, subject, or ISBN. Open a result to see its details and availability; shelf location is shown when recorded.',
        GUEST: 'Open Books and search the public catalogue by title, author, category, subject, or ISBN. Ask the librarian if you need help with availability or access.',
      },
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Fungura Admin > Books ukoreshe search na filters ushake igitabo. Fungura record kugira ngo urebe amakuru, copies, barcode, condition n’uko bihagaze.',
          STUDENT: 'Fungura Books, ushake ukoresheje izina ry’igitabo, umwanditsi, category, subject cyangwa ISBN. Fungura igisubizo urebe amakuru n’uko kiboneka; Shelf Location igaragara iyo yaranditswe.',
          TEACHER: 'Fungura Books, ushake ukoresheje izina ry’igitabo, umwanditsi, category, subject cyangwa ISBN. Fungura igisubizo urebe amakuru n’uko kiboneka; Shelf Location igaragara iyo yaranditswe.',
          GUEST: 'Fungura Books ushakishe mu bitabo biboneka ku mugaragaro ukoresheje izina, umwanditsi, category, subject cyangwa ISBN. Baza umunyamabanga niba ukeneye ubufasha ku kuboneka cyangwa uburenganzira.',
        },
      },
    },
    {
      id: 'find-ebooks',
      title: 'Find and read e-books',
      intents: ['EBOOK_MANAGEMENT'],
      roles: ['STUDENT', 'TEACHER', 'GUEST', 'LIBRARIAN'],
      keywords: [
        ['find', 'where', 'open', 'read', 'access', 'browse'],
        ['ebook', 'ebooks', 'e-book', 'e-books', 'digital'],
      ],
      answer_by_role: {
        LIBRARIAN: 'To manage the e-book catalogue, open E-book Management from the librarian navigation. To browse books as a member, open Books.',
        STUDENT: 'Open My E-books from the navigation to see e-books available to your account and continue reading. Use Books to browse the physical and e-book catalogue.',
        TEACHER: 'Open My E-books from the navigation to see e-books available to your account and continue reading. Use Books to browse the physical and e-book catalogue.',
        GUEST: 'Open My E-books to see e-books available to your account. Use Books to browse the catalogue; ask the librarian if an item is unavailable to your account.',
      },
    },
    {
      id: 'borrow-books',
      title: 'Borrow a book',
      intents: ['BORROWING_HELP'],
      roles: ['STUDENT', 'TEACHER', 'GUEST', 'LIBRARIAN'],
      keywords: [
        ['borrow', 'loan', 'checkout'],
        ['book', 'physical', 'ebook', 'e-book', 'copy'],
      ],
      answer_by_role: {
        LIBRARIAN: 'Open Members & Login to scan/select the borrower, review eligibility, then open Borrow / Return and scan the registered physical copy barcode. Confirm the issue and due date. Member-submitted requests appear separately and are rechecked when approved.',
        STUDENT: 'Open Books, find an available title, and submit the on-screen request if offered. The librarian issues physical copies at the desk. Use My E-books for digital reading.',
        TEACHER: 'Open Books, find an available title, and submit the on-screen request if offered. The librarian issues physical copies at the desk. Use My E-books for digital reading.',
        GUEST: 'Open Books, find an available title, and submit the on-screen request if offered. The librarian issues physical copies at the desk. Use My E-books for digital reading.',
      },
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Fungura Members & Login usome cyangwa uhitemo umunyamuryango, ugenzure eligibility, hanyuma ujye kuri Borrow / Return usome barcode ya physical copy iri muri system. Emeza issue n’itariki yo kugarura. Requests abanyamuryango bohereje zigaragara ukwazo kandi eligibility isubirwamo igihe uzemeza.',
          STUDENT: 'Jya kuri Books ushake igitabo kiri available, wohereze request niba form iyerekana. Physical copy itangwa ku meza y’isomero n’umunyamabanga. Koresha My E-books mu gusoma ibitabo bya digital.',
          TEACHER: 'Jya kuri Books ushake igitabo kiri available, wohereze request niba form iyerekana. Physical copy itangwa ku meza y’isomero n’umunyamabanga. Koresha My E-books mu gusoma ibitabo bya digital.',
          GUEST: 'Jya kuri Books ushake igitabo kiri available, wohereze request niba form iyerekana. Physical copy itangwa ku meza y’isomero n’umunyamabanga. Koresha My E-books mu gusoma ibitabo bya digital.',
        },
      },
    },
    {
      id: 'borrow-book',
      title: 'Borrow a book',
      intents: ['BORROWING_HELP'],
      roles: ['STUDENT', 'TEACHER', 'GUEST', 'LIBRARIAN'],
      keywords: [
        ['borrow', 'loan', 'checkout', 'gutira', 'gutire'],
        ['book', 'copy', 'igitabo', 'kopi'],
      ],
      steps: [
        'Member searches books on the Books page or member dashboard.',
        'The borrower account must be ACTIVE, have no overdue loans or unpaid fines, and be below the shared 30-active-loan limit.',
        'Member submits an eligible request; a librarian may approve or reject it. The limit is checked again at approval.',
        'At the desk, the librarian scans the member QR/customer ID and the physical copy barcode, then confirms the due date.',
      ],
      related_routes: ['/borrowings/borrow', '/admin/borrow', '/borrowings/mine', '/borrowings/mine/status'],
      permissions: ['STUDENT', 'TEACHER', 'GUEST', 'LIBRARIAN'],
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Mu gutira ku meza, banza usome QR/customer ID y’umunyamuryango, urebe ko account iri ACTIVE, nta bitabo byarengeje igihe cyangwa fine itishyuwe, kandi ari munsi ya 30 active loans. Hanyuma usome barcode ya physical copy iri AVAILABLE, ugenzure itariki yo kugarura, wemeze. Borrow request isuzumwa nanone igihe uyemeza.',
          STUDENT: 'Jya kuri Books uhitemo igitabo kiri available, wohereze borrowing request niba ihari. Konti igomba kuba ACTIVE, nta gitabo cyarengeje igihe cyangwa fine itishyuwe, kandi umubare w’ibitabo utarenze 30. Reba uko request yawe yemejwe.',
          TEACHER: 'Jya kuri Books uhitemo igitabo kiri available, wohereze borrowing request niba ihari. Konti igomba kuba ACTIVE, nta gitabo cyarengeje igihe cyangwa fine itishyuwe, kandi umubare w’ibitabo utarenze 30. Reba uko request yawe yemejwe.',
          GUEST: 'Jya kuri Books uhitemo igitabo kiri available, wohereze borrowing request niba ihari. Konti igomba kuba ACTIVE, nta gitabo cyarengeje igihe cyangwa fine itishyuwe, kandi umubare w’ibitabo utarenze 30. Reba uko request yawe yemejwe.',
        },
      },
    },
    {
      id: 'return-book',
      title: 'Return a book',
      intents: ['RETURNING_HELP'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['return', 'returning', 'give back', 'gusubiza', 'garura', 'kugarura'],
        ['book', 'copy', 'igitabo', 'kopi'],
      ],
      steps: [
        'The librarian opens Borrow / Return, scans the physical copy barcode, and confirms the active loan belongs to that copy.',
        'The librarian records the observed return condition and any damage/loss details.',
        'The return is saved against the borrowing and copy; fines/payments are handled separately.',
      ],
      answer_by_role: {
        LIBRARIAN: 'Open Admin > Borrow / Return, scan the physical copy barcode, and confirm the active BORROWED or OVERDUE loan belongs to that copy. Record the observed condition (GOOD, FAIR, DAMAGED, SEVERELY_DAMAGED, NEEDS_REPAIR, or LOST), add damage details when required, then confirm the return. DAMAGED is 50%; SEVERELY_DAMAGED and LOST are 100% of the book price in its recorded currency.',
        STUDENT: 'Return the physical book at the library desk so the librarian can scan its copy barcode, verify the loan and condition, and record the return. If the return option is available for your own loan in My Borrowings, use it there.',
        TEACHER: 'Return the physical book at the library desk so the librarian can scan its copy barcode, verify the loan and condition, and record the return. If the return option is available for your own loan in My Borrowings, use it there.',
        GUEST: 'Return the physical book at the library desk so the librarian can scan its copy barcode, verify the loan and condition, and record the return. If the return option is available for your own loan, use it there.',
      },
      related_routes: ['/borrowings/return', '/borrowings/return-my', '/admin/borrow'],
      permissions: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Kugira ngo ugarure igitabo: jya kuri Admin > Borrow / Return, usome barcode ya physical copy, urebe loan iri BORROWED cyangwa OVERDUE n’umunyamuryango wayo. Andika condition igaragara (GOOD, FAIR, DAMAGED, SEVERELY_DAMAGED, NEEDS_REPAIR cyangwa LOST), wongere ibisobanuro byangiritse niba bikenewe, hanyuma wemeze return. DAMAGED ni 50%; SEVERELY_DAMAGED na LOST ni 100% by’agaciro ka book mu currency yayo.',
          STUDENT: 'Garura physical book ku meza y’isomero kugira ngo umunyamabanga asome barcode ya copy, agenzure loan n’imiterere yayo, hanyuma yemeze return. Ushobora gusubiza eligible loan yawe muri My Borrowings/borrow status flow niba igaragara kuri konti yawe.',
          TEACHER: 'Garura physical book ku meza y’isomero kugira ngo umunyamabanga asome barcode ya copy, agenzure loan n’imiterere yayo, hanyuma yemeze return. Ushobora gusubiza eligible loan yawe muri My Borrowings/borrow status flow niba igaragara kuri konti yawe.',
          GUEST: 'Garura physical book ku meza y’isomero kugira ngo umunyamabanga asome barcode ya copy, agenzure loan n’imiterere yayo, hanyuma yemeze return. Ushobora gusubiza eligible loan yawe muri My Borrowings niba igaragara kuri konti yawe.',
        },
      },
    },
    {
      id: 'read-ebook',
      title: 'Read an E-book',
      intents: ['EBOOK_MANAGEMENT'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['read', 'open', 'access', 'gusoma'],
        ['ebook', 'e-book', 'digital'],
      ],
      steps: [
        'Librarian uploads or updates E-book metadata and access mode.',
        'Member opens My E-books and starts a read session.',
        'Reader uses the protected or unprotected reading interface.',
      ],
      related_routes: ['/reader', '/reader/:id', '/ebooks/:id/read-session', '/ebooks/:id/read'],
      permissions: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Gucunga e-books bikorwa muri Admin > E-book Management. Kugira ngo usome, jya kuri My E-books, uhitemo igitabo wemerewe, ukande Read/Open. E-book irinzwe isaba uburenganzira bwemewe na system.',
          STUDENT: 'Jya kuri My E-books, uhitemo igitabo wemerewe, ukande Read/Open. Niba kitagaragara cyangwa kitafunguka, reba internet n’uko konti yawe yemerewe kugisoma, cyangwa ubaze umunyamabanga.',
          TEACHER: 'Jya kuri My E-books, uhitemo igitabo wemerewe, ukande Read/Open. Niba kitagaragara cyangwa kitafunguka, reba internet n’uko konti yawe yemerewe kugisoma, cyangwa ubaze umunyamabanga.',
          GUEST: 'Jya kuri My E-books, uhitemo igitabo cyemewe kuri konti yawe, ukande Read/Open. Niba kitagaragara, ubaze umunyamabanga.',
        },
      },
    },
    {
      id: 'bulk-import',
      title: 'Bulk import books',
      intents: ['EXCEL_IMPORT_HELP', 'BOOK_MANAGEMENT'],
      roles: ['LIBRARIAN'],
      steps: [
        'Librarian downloads the Excel template.',
        'Librarian completes rows and uploads the workbook.',
        'System validates rows, duplicates, fields, and copies.',
        'Librarian reviews preview and confirms import.',
        'System creates book records and physical copies with barcodes.',
      ],
      related_routes: ['/admin/books', '/books/bulk-import', '/admin/books/import'],
      permissions: ['LIBRARIAN'],
      answer: 'Open Admin > Books > Bulk Import, download the Excel template, and keep its column headers unchanged. Fill the rows, upload the workbook, review the preview and row-level validation errors, then confirm only after checking the data. The import creates book records and associated physical copies/barcodes.',
      keywords: [
        ['excel', 'spreadsheet', 'xlsx', 'import', 'bulk import'],
        ['book', 'books', 'igitabo', 'ibitabo'],
      ],
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Kuri Admin > Books, fungura Bulk Import, ukuremo Excel template, uyuzuze utahinduye column headers, hanyuma wohereze file. Reba preview n’amakosa kuri buri murongo, ukosore amakuru, wemeze import gusa umaze kugenzura. System yemeza amakuru mbere yo gukora book records na copies/barcodes.',
        },
      },
    },
    {
      id: 'manage-shelf-locations',
      title: 'Manage shelf locations',
      intents: ['SETTINGS_HELP'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['shelf', 'shelf location', 'location', 'edit', 'change', 'manage'],
        ['setting', 'settings', 'storage', 'books'],
      ],
      keywords_rw: [
        ['shelf', 'aho ibitabo bibikwa', 'hindura', 'gucunga'],
        ['settings', 'igenamiterere'],
      ],
      answer: 'Open Settings > Shelf Location Management. Select the location to edit or deactivate, make the change, and save it. A shelf location must exist before it can be selected on a book record.',
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Admin > Settings > Shelf Location Management. Hitamo Shelf Location ushaka guhindura cyangwa guhagarika, uvugurure amakuru, hanyuma ubike. Shelf Location igomba kubanza kubaho muri system kugira ngo uyihitemo ku gitabo.',
        },
      },
    },
    {
      id: 'transfer-students',
      title: 'Transfer or promote students',
      intents: ['EDUCATIONAL_STRUCTURE_HELP'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['transfer', 'promote', 'move', 'class', 'student'],
        ['education', 'class', 'level', 'program', 'combination'],
      ],
      keywords_rw: [
        ['himura', 'kwimura', 'abanyeshuri', 'icyiciro', 'urwego'],
        ['ishuri', 'program', 'combination'],
      ],
      answer: 'Open Members & Login > Managed Accounts, choose the source educational group, select eligible students, and start Transfer / Promote. Choose the destination category and class/level, then combination/program when offered; review and confirm. Graduated students cannot be transferred. The wizard reports each success/failure and preserves account credentials, student IDs, and borrowing history.',
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Members & Login > Managed Accounts, hitamo source category/class cyangwa level, uhitemo abanyeshuri, utangize Transfer / Promote. Hitamo destination category na class/level, hanyuma combination/program niba bihari; suzuma Review, wemeze. Abanyeshuri barangije amashuri ntibimurwa. Wizard igaragaza uwimuwe n’uwanze; account, student ID, password n’amateka yo gutira birabikwa.',
        },
      },
    },
    {
      id: 'manage-own-account',
      title: 'Manage your own account',
      intents: ['SELF_ACCOUNT_HELP'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['my', 'mine', 'yanjye'],
        ['account', 'profile', 'password', 'konti', 'umwirondoro'],
      ],
      answer_by_role: {
        LIBRARIAN: 'Open your account/profile settings to review your own details or change your password. Account-administration tasks for other members are under Admin > Users or Members & Login.',
        STUDENT: 'Open Settings/Profile from your account menu to review your own details or change your password. Contact the librarian if you cannot sign in.',
        TEACHER: 'Open Settings/Profile from your account menu to review your own details or change your password. Contact the librarian if you cannot sign in.',
        GUEST: 'Open Settings/Profile from your account menu to review your own details or change your password. Contact the librarian if you cannot sign in.',
      },
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Fungura Settings/Profile ya konti yawe urebe amakuru yawe cyangwa uhindure password. Gucunga konti z’abandi banyamuryango bikorwa muri Admin > Users cyangwa Members & Login.',
          STUDENT: 'Fungura Settings/Profile muri konti yawe urebe amakuru yawe cyangwa uhindure password. Baza umunyamabanga niba udashobora kwinjira.',
          TEACHER: 'Fungura Settings/Profile muri konti yawe urebe amakuru yawe cyangwa uhindure password. Baza umunyamabanga niba udashobora kwinjira.',
          GUEST: 'Fungura Settings/Profile muri konti yawe urebe amakuru yawe cyangwa uhindure password. Baza umunyamabanga niba udashobora kwinjira.',
        },
      },
    },
    {
      id: 'manage-user-accounts',
      title: 'Manage member accounts',
      intents: ['USER_MANAGEMENT'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['manage', 'create', 'edit', 'block', 'approve', 'account', 'user', 'member'],
        ['student', 'teacher', 'staff', 'guest', 'request', 'qr'],
      ],
      keywords_rw: [
        ['cunga', 'ongera', 'hindura', 'abanyeshuri', 'abarimu', 'konti'],
        ['umukoresha', 'account', 'qr'],
      ],
      answer: 'Use Admin > Users to create, search, update, or block/unblock member accounts. Use Members & Login for managed education assignments, QR/login-card workflows, and the Account Requests section. Applicants start from Request an account on the login page and must verify email ownership before submitting; the librarian reviews the pending request in Members & Login. Admin routes require the authenticated LIBRARIAN role; the chat assistant does not change account records.',
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Koresha Admin > Users mu kongera, gushaka, guhindura cyangwa guhagarika/gufungura konti. Koresha Members & Login mu gucunga Managed Accounts, education assignments, QR/login cards na Account Requests. Usaba konti atangirira kuri Request an account kuri login, akabanza kwemeza ko email ari iye; umunyamabanga asuzuma request iri muri Members & Login. Ibi bisaba role ya LIBRARIAN; umufasha wa chat ntahindura konti.',
        },
      },
    },
    {
      id: 'manage-catalog-classifications',
      title: 'Manage categories, subjects, and languages',
      intents: ['CATALOG_CONFIGURATION_HELP'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['add', 'create', 'edit', 'update', 'delete', 'manage', 'change'],
        ['category', 'categories', 'subject', 'subjects', 'language', 'languages'],
      ],
      keywords_rw: [
        ['ongera', 'hindura', 'siba', 'cunga'],
        ['category', 'icyiciro', 'subject', 'isomo', 'language', 'indimi'],
      ],
      answer: 'Open Admin > Categories & Subjects to manage book categories, subjects (within a category), and catalog languages. Select the relevant section, make the change, and save. These catalog options are reused by book forms and filters.',
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Admin > Categories & Subjects ucunge categories z’ibitabo, subjects (muri category), n’indimi zikoreshwa muri catalog. Hitamo igice ushaka, uhindure amakuru, ubike. Ibi ni byo bikoreshwa muri book forms na filters.',
        },
      },
    },
    {
      id: 'manage-fines-and-payments',
      title: 'Review fines and payments',
      intents: ['FINES_HELP'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['fine', 'fines', 'payment', 'payments', 'pay', 'balance', 'compensation'],
        ['review', 'view', 'record', 'adjust', 'waive', 'owe', 'paid', 'my'],
      ],
      answer_by_role: {
        LIBRARIAN: 'Open Admin > Fines to review charges and the Payments tab. Record a payment using the available method; a partial payment leaves the fine PARTIAL and only the full outstanding balance makes it PAID. An unpaid fine can be waived; compensation can be adjusted only while it is still open. Members see their own records under My Fines.',
        STUDENT: 'Open My Fines to see your own charges and payment status. You can submit the Pay All form for your outstanding fines; contact the librarian about a charge or payment record. The assistant cannot collect or change payments.',
        TEACHER: 'Open My Fines to see your own charges and payment status. You can submit the Pay All form for your outstanding fines; contact the librarian about a charge or payment record. The assistant cannot collect or change payments.',
        GUEST: 'Open My Fines to see your own charges and payment status. You can submit the Pay All form for your outstanding fines; contact the librarian about a charge or payment record. The assistant cannot collect or change payments.',
      },
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Admin > Fines urebe charges na Payments. Andika payment ukoresheje uburyo buri muri form; partial payment isigira fine status PARTIAL, kandi kwishyura balance yose ni byo bihindura status ikaba PAID. Fine itarishyuwe ishobora kurekewa; compensation ihindurwa gusa igihe itarafungwa. Abanyamuryango bareba amakuru yabo muri My Fines.',
          STUDENT: 'Jya kuri My Fines urebe charges zawe na status ya payment. Ushobora kohereza Pay All form ku mafaranga yose asigaye; baza umunyamabanga ku kibazo cya charge cyangwa payment. Umufasha wa chat ntakira cyangwa ngo ahindure payment.',
          TEACHER: 'Jya kuri My Fines urebe charges zawe na status ya payment. Ushobora kohereza Pay All form ku mafaranga yose asigaye; baza umunyamabanga ku kibazo cya charge cyangwa payment. Umufasha wa chat ntakira cyangwa ngo ahindure payment.',
          GUEST: 'Jya kuri My Fines urebe charges zawe na status ya payment. Ushobora kohereza Pay All form ku mafaranga yose asigaye; baza umunyamabanga ku kibazo cya charge cyangwa payment. Umufasha wa chat ntakira cyangwa ngo ahindure payment.',
        },
      },
    },
    {
      id: 'manage-notifications',
      title: 'View and manage notifications',
      intents: ['NOTIFICATIONS_HELP'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['notification', 'notifications', 'message', 'messages'],
        ['read', 'unread', 'bookmark', 'bookmarks', 'open', 'manage'],
      ],
      answer_by_role: {
        LIBRARIAN: 'Open Admin > Notifications to review the librarian notification center. Members open Notifications to view their own notices and can mark them read/unread or bookmark them. The assistant cannot read or change notification records.',
        STUDENT: 'Open Notifications to view your own notices. Use the controls to mark a notice read/unread or bookmark it; ask the librarian if you are expecting a notice that is missing.',
        TEACHER: 'Open Notifications to view your own notices. Use the controls to mark a notice read/unread or bookmark it; ask the librarian if you are expecting a notice that is missing.',
        GUEST: 'Open Notifications to view your own notices. Use the controls to mark a notice read/unread or bookmark it; ask the librarian if you are expecting a notice that is missing.',
      },
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Admin > Notifications urebe notification center y’umunyamabanga. Abanyamuryango bajya kuri Notifications bakareba ubutumwa bwabo, bakabushyira kuri read/unread cyangwa bookmark. Umufasha wa chat ntasoma cyangwa ngo ahindure notification records.',
          STUDENT: 'Jya kuri Notifications urebe ubutumwa bwawe. Koresha controls ubushyire kuri read/unread cyangwa bookmark; baza umunyamabanga niba hari ubutumwa wari utegereje butagaragara.',
          TEACHER: 'Jya kuri Notifications urebe ubutumwa bwawe. Koresha controls ubushyire kuri read/unread cyangwa bookmark; baza umunyamabanga niba hari ubutumwa wari utegereje butagaragara.',
          GUEST: 'Jya kuri Notifications urebe ubutumwa bwawe. Koresha controls ubushyire kuri read/unread cyangwa bookmark; baza umunyamabanga niba hari ubutumwa wari utegereje butagaragara.',
        },
      },
    },
    {
      id: 'qr-cards',
      title: 'Find or manage member QR cards',
      intents: ['QR_CARD_HELP'],
      roles: ['LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'],
      keywords: [
        ['qr', 'card', 'manage', 'print', 'show'],
        ['account', 'member', 'customer', 'my', 'borrow'],
      ],
      keywords_rw: [
        ['qr', 'ikarita', 'show', 'reba', 'manage'],
        ['yanjye', 'konti', 'umunyamuryango', 'gutira'],
      ],
      answer_by_role: {
        LIBRARIAN: 'Use Admin > Members & Login to select a member and review their customer ID/card, or open Admin > QR Cards for card management. At the desk, scan the member QR in Admin > Borrow / Return to identify the borrower; scan the physical copy barcode separately.',
        STUDENT: 'Open My QR from your account navigation to display your own customer QR card. The librarian scans it to identify you; the book itself is identified by its physical-copy barcode.',
        TEACHER: 'Open My QR from your account navigation to display your own customer QR card. The librarian scans it to identify you; the book itself is identified by its physical-copy barcode.',
        GUEST: 'Open My QR from your account navigation to display your own customer QR card. The librarian scans it to identify you; the book itself is identified by its physical-copy barcode.',
      },
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Koresha Admin > Members & Login uhitemo umunyamuryango urebe customer ID/card, cyangwa Admin > QR Cards ucunge cards. Ku meza, scan QR y’umunyamuryango muri Admin > Borrow / Return kugira ngo umumenye; barcode ya physical copy isomwa ukwabyo.',
          STUDENT: 'Fungura My QR muri konti yawe werekane QR card yawe. Umunyamabanga ayisoma kugira ngo akumenye; igitabo cyo gisomwa na barcode ya physical copy.',
          TEACHER: 'Fungura My QR muri konti yawe werekane QR card yawe. Umunyamabanga ayisoma kugira ngo akumenye; igitabo cyo gisomwa na barcode ya physical copy.',
          GUEST: 'Fungura My QR muri konti yawe werekane QR card yawe. Umunyamabanga ayisoma kugira ngo akumenye; igitabo cyo gisomwa na barcode ya physical copy.',
        },
      },
    },
    {
      id: 'overdue-reports',
      title: 'Find overdue borrowing records',
      intents: ['REPORTS_HELP'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['overdue', 'late', 'borrowings', 'loans', 'reports', 'report'],
        ['filter', 'date', 'status', 'books'],
      ],
      keywords_rw: [
        ['byarengeje igihe', 'ibitabo byarengeje igihe', 'raporo', 'gutira'],
        ['status', 'reba', 'shakisha'],
      ],
      answer: 'Open Admin > Circulation Records to review and filter individual loans by status, or Admin > Reports for date-filtered borrowing/return summaries and the overdue KPI. For a particular copy, use Admin > Borrow / Return and scan its barcode to verify the active loan.',
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Admin > Circulation Records urebe/filter loans ukurikije status, cyangwa Admin > Reports urebe borrowing/return summaries n’umubare wa overdue muri date range. Niba ushaka kugenzura copy imwe, jya kuri Admin > Borrow / Return usome barcode yayo.',
        },
      },
    },
    {
      id: 'lost-book',
      title: 'Handle a lost book',
      intents: ['RETURNING_HELP'],
      roles: ['LIBRARIAN'],
      keywords: [
        ['lost', 'missing', 'loss', 'return', 'compensation'],
        ['book', 'copy', 'price', 'fine'],
      ],
      keywords_rw: [
        ['cyatakaye', 'yataye', 'cyabuze', 'garura', 'gusubiza'],
        ['igitabo', 'copy', 'igiciro'],
      ],
      answer: 'Process the copy in Admin > Borrow / Return and record condition LOST. Compensation uses 100% of the official replacement value stored on the book record; if the price is missing or invalid, the system blocks the charge and requires the librarian to set the official value. This compensation is distinct from any overdue fine; record a payment separately.',
      answer_by_language: {
        kinyarwanda: {
          LIBRARIAN: 'Jya kuri Admin > Borrow / Return, usome barcode ya copy, wandike condition LOST, wemeze. Compensation ni 100% y’igiciro official cyanditse kuri book record. Iyo igiciro kidahari cyangwa kitari valid, system ihagarika charge isaba librarian gushyiraho igiciro nyacyo; ntugahimbe amafaranga. Compensation itandukanye na overdue fine, kandi payment yandikwa ukwabyo.',
        },
      },
    },
  ],
  permissions: {
    STUDENT: [
      'Browse available physical books',
      'Borrow available books within limits',
      'Read accessible E-books',
      'View own loans, due dates, and fines',
      'Return eligible loans',
      'View own dashboard, activity, and account information',
    ],
    TEACHER: [
      'Browse teacher-appropriate resources',
      'Borrow accessible resources within limits',
      'Read accessible E-books',
      'View own loans and account information',
      'Return eligible loans',
    ],
    GUEST: [
      'Use public catalog information',
      'Use basic member-facing library features where permitted',
    ],
    LIBRARIAN: [
      'Manage books, copies, covers, classifications, and imports',
      'Manage E-books and reading access',
      'Process borrowing and returns',
      'View reports and operational records',
      'Manage users and educational assignments',
      'Run authorized administrative workflows',
    ],
  },
  faqs: [
    {
      question: 'How do I borrow a book?',
      answer: 'Search the book catalogue, choose an available copy or readable E-book, and use the borrowing flow. Librarians can approve or reject requests at the desk.',
    },
    {
      question: 'How do I check my due date?',
      answer: 'Open My E-books or the borrowing status endpoint from the member dashboard, then review active loans and due dates.',
    },
    {
      question: 'How do I import books from Excel?',
      answer: 'Use the librarian Books page bulk import workflow with the Excel template, validation preview, copy creation, barcode generation, and final Done step.',
    },
  ],
};

module.exports = aiKnowledge;
