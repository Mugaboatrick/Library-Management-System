const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { askAssistant, retrieveSystemKnowledge } = require('../controllers/aiController');
const { classifyAssistantIntent } = require('../services/assistantIntent');
const { pool } = require('../config/db');

const originalApiKey = process.env.OPENAI_API_KEY;
const originalFetch = global.fetch;

before(() => {
  delete process.env.OPENAI_API_KEY;
});

after(() => {
  if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalApiKey;
  global.fetch = originalFetch;
});

const sendAssistantMessage = async (message, role = 'STUDENT', language = 'English', conversation = []) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
  await askAssistant({
    body: { message, language, conversation },
    user: { role, id: 1 },
  }, res);
  return res;
};

test('classifies the requested English and Kinyarwanda help intents', () => {
  const cases = [
    ['How do I add a book?', 'LIBRARIAN', 'BOOK_MANAGEMENT'],
    ['How can I transfer students to another class?', 'LIBRARIAN', 'EDUCATIONAL_STRUCTURE_HELP'],
    ['What should I check for overdue reports?', 'LIBRARIAN', 'REPORTS_HELP'],
    ['Gutira byanze', 'STUDENT', 'TROUBLESHOOTING'],
    ['Barcode ntiri gusoma', 'LIBRARIAN', 'BARCODE_HELP'],
    ['How do I read an e-book?', 'STUDENT', 'EBOOK_MANAGEMENT'],
    ['Nshaka e-book', 'STUDENT', 'EBOOK_MANAGEMENT'],
    ['Nshaka aho igitabo giherereye', 'STUDENT', 'BOOK_MANAGEMENT'],
    ['How can I see my QR code?', 'STUDENT', 'QR_CARD_HELP'],
    ['Check my loans', 'STUDENT', 'DATA_LOOKUP'],
    ['How do I change my password?', 'STUDENT', 'SELF_ACCOUNT_HELP'],
    ['How do I pay my fine?', 'STUDENT', 'FINES_HELP'],
    ['Where are my notifications?', 'STUDENT', 'NOTIFICATIONS_HELP'],
    ['How do I add a category?', 'LIBRARIAN', 'CATALOG_CONFIGURATION_HELP'],
  ];

  for (const [message, role, expected] of cases) {
    assert.equal(classifyAssistantIntent({ message, role }), expected, message);
  }
});

test('uses prior user context for a short follow-up', () => {
  assert.equal(classifyAssistantIntent({
    message: 'it',
    role: 'LIBRARIAN',
    conversation: [{ role: 'user', content: 'The Excel book import failed' }],
  }), 'EXCEL_IMPORT_HELP');
});

test('retrieves workflows for the user role and selected language', () => {
  const borrowAnswer = retrieveSystemKnowledge(
    'Nigute natira igitabo?',
    'STUDENT',
    [],
    'BORROWING_HELP',
    'Kinyarwanda'
  );
  assert.match(borrowAnswer, /Konti igomba kuba ACTIVE/);

  const transferAnswer = retrieveSystemKnowledge(
    'How do I transfer students to another class?',
    'LIBRARIAN',
    [],
    'EDUCATIONAL_STRUCTURE_HELP',
    'English'
  );
  assert.match(transferAnswer, /Managed Accounts/);
});

test('librarian book and shelf questions get specific instructions', async () => {
  const addBook = await sendAssistantMessage('How do I add a book?', 'LIBRARIAN');
  assert.match(addBook.payload.data.answer, /Add New Book/);
  assert.doesNotMatch(addBook.payload.data.answer, /What administrative task do you need help with/);

  const shelf = await sendAssistantMessage('How can I change a shelf location?', 'LIBRARIAN');
  assert.match(shelf.payload.data.answer, /Shelf Location Management/);

  const location = await sendAssistantMessage('Nshaka aho igitabo giherereye', 'STUDENT', 'Kinyarwanda');
  assert.match(location.payload.data.answer, /Shelf Location/);
});

test('student administrative requests are denied, while own account help remains available', async () => {
  const denied = await sendAssistantMessage('How do I manage user accounts?', 'STUDENT');
  assert.match(denied.payload.data.answer, /librarian only/);

  const selfHelp = await sendAssistantMessage('How do I change my password?', 'STUDENT');
  assert.match(selfHelp.payload.data.answer, /Settings\/Profile/);
});

test('ambiguous Borrow / Return failures ask a clarifying question', async () => {
  const result = await sendAssistantMessage('Ikibazo kuri Borrow/Return', 'LIBRARIAN', 'Kinyarwanda');
  assert.match(result.payload.data.answer, /Ese ikibazo kiri mu gutira/);
  assert.equal(result.payload.data.language, 'Kinyarwanda');
});

test('fines, account requests, and notifications use their documented workflows', async () => {
  const fine = await sendAssistantMessage('How do I pay my fine?', 'STUDENT');
  assert.match(fine.payload.data.answer, /My Fines/);

  const account = await sendAssistantMessage('How do I manage account requests?', 'LIBRARIAN');
  assert.match(account.payload.data.answer, /verify email ownership/);
  assert.match(account.payload.data.answer, /Members & Login/);

  const notifications = await sendAssistantMessage('How do I manage notifications?', 'STUDENT');
  assert.match(notifications.payload.data.answer, /your own notices/);

  const qrCard = await sendAssistantMessage('How can I see my QR code?', 'STUDENT');
  assert.match(qrCard.payload.data.answer, /My QR/);
});

test('import, return, lost-copy, and overdue-report questions route to their specific workflows', async () => {
  const excel = await sendAssistantMessage('How do I import books from Excel?', 'LIBRARIAN');
  assert.match(excel.payload.data.answer, /Excel template/);

  const returned = await sendAssistantMessage('How do I return a book?', 'LIBRARIAN');
  assert.match(returned.payload.data.answer, /physical copy barcode/);
  assert.match(returned.payload.data.answer, /condition/);

  const lost = await sendAssistantMessage('How do I handle a lost book?', 'LIBRARIAN');
  assert.match(lost.payload.data.answer, /official replacement value/);

  const overdue = await sendAssistantMessage('How should I find overdue reports?', 'LIBRARIAN');
  assert.match(overdue.payload.data.answer, /Admin > Circulation Records/);
});

test('unknown questions do not receive an unrelated book-creation fallback', async () => {
  const result = await sendAssistantMessage('What is the weather today?', 'STUDENT');
  assert.match(result.payload.data.answer, /could not verify an answer/i);
  assert.doesNotMatch(result.payload.data.answer, /add a book/i);
});

test('provider failures fall back safely while using bounded conversation context', async () => {
  process.env.OPENAI_API_KEY = 'test-key';
  let providerBody;
  global.fetch = async (_url, options) => {
    providerBody = JSON.parse(options.body);
    throw Object.assign(new Error('simulated provider outage'), { code: 'TEST_PROVIDER_FAILURE' });
  };
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const result = await sendAssistantMessage(
      'What is the weather today?',
      'STUDENT',
      'English',
      [{ role: 'user', content: 'I borrowed a book yesterday.' }]
    );
    assert.equal(result.statusCode, 200);
    assert.match(result.payload.data.answer, /could not verify an answer/i);
  } finally {
    console.error = originalConsoleError;
  }

  const submittedMessages = providerBody.messages.map((entry) => entry.content).join('\n');
  assert.doesNotMatch(submittedMessages, /Authorized context|Recent conversation|"loans":/i);
  assert.match(submittedMessages, /I borrowed a book yesterday\./);
  assert.match(submittedMessages, /What is the weather today\?/);
});

test('non-librarian copy lookups never return another patron borrowing details', async () => {
  const originalQuery = pool.query;
  let executedQuery = '';
  pool.query = async (query) => {
    executedQuery = query;
    return [[{
      copy_code: 'HHRQCCMUG001',
      copy_status: 'BORROWED',
      book_title: 'Library book',
      author: 'Library author',
      borrowing_status: 'OVERDUE',
      due_date: '2026-11-09',
    }], []];
  };

  try {
    const result = await sendAssistantMessage('Check book copy HHRQCCM001 status', 'STUDENT');
    assert.equal(result.statusCode, 200);
    assert.match(result.payload.data.answer, /Library book/);
    assert.doesNotMatch(result.payload.data.answer, /OVERDUE|2026-11-09/);
    assert.doesNotMatch(executedQuery, /borrowings|due_date/i);
  } finally {
    pool.query = originalQuery;
  }
});

test('librarians retain authorized copy borrowing detail lookup', async () => {
  const originalQuery = pool.query;
  let executedQuery = '';
  pool.query = async (query) => {
    executedQuery = query;
    return [[{
      copy_code: 'HHRQCCMUG001',
      copy_status: 'BORROWED',
      book_title: 'Library book',
      author: 'Library author',
      borrowing_status: 'OVERDUE',
      due_date: '2026-11-09',
    }], []];
  };

  try {
    const result = await sendAssistantMessage('Check book copy HHRQCCM001 status', 'LIBRARIAN');
    assert.equal(result.statusCode, 200);
    assert.match(result.payload.data.answer, /OVERDUE/);
    assert.match(result.payload.data.answer, /2026-11-09/);
    assert.match(executedQuery, /br\.due_date/);
  } finally {
    pool.query = originalQuery;
  }
});

test('provider is not called when the message contains personal information or code', async () => {
  process.env.OPENAI_API_KEY = 'test-key';
  let providerCalled = false;
  global.fetch = async () => {
    providerCalled = true;
    throw new Error('must not be called');
  };
  const personalInfo = await sendAssistantMessage('I am Jane Doe, call me at +250 788 123 456');
  assert.equal(personalInfo.statusCode, 200);
  const personalName = await sendAssistantMessage('I am Jane Doe; how does the library work?');
  assert.equal(personalName.statusCode, 200);
  const sourceCode = await sendAssistantMessage('SELECT * FROM users;');
  assert.equal(sourceCode.statusCode, 200);
  assert.equal(providerCalled, false);
});

test('provider conversation context omits turns containing personal information', async () => {
  process.env.OPENAI_API_KEY = 'test-key';
  let providerBody;
  global.fetch = async (_url, options) => {
    providerBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'I can help with library workflows.' } }] }),
    };
  };

  const result = await sendAssistantMessage(
    'What is a good way to stay organized?',
    'STUDENT',
    'English',
    [
      { role: 'user', content: 'My email is jane@example.com' },
      { role: 'assistant', content: 'I found Jane Doe.' },
      { role: 'user', content: 'How do I borrow a book?' },
    ]
  );
  assert.equal(result.statusCode, 200);
  const submittedMessages = providerBody.messages.map((entry) => entry.content).join('\n');
  assert.doesNotMatch(submittedMessages, /jane@example\.com|Jane Doe/);
  assert.match(submittedMessages, /What is a good way to stay organized\?/);
});
