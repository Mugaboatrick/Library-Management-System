const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const ebookController = require('../controllers/ebookController');
const educationController = require('../controllers/educationController');

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

const superAdmin = {
  id: 1,
  role: 'SUPER_ADMIN',
  customer_id: 'LIB0001',
  email: 'librarian@hopehavenschool.org',
  is_admin: true
};

const uploadRequest = (education, user = superAdmin) => ({
  files: { file: [{ originalname: 'sample.pdf', filename: 'sample.pdf', size: 12 }] },
  body: { title: 'Sample e-book', ...education },
  user
});

test('e-book uploads save only classes belonging to their selected education category', async (t) => {
  const scenarios = [
    {
      educationalCategoryId: 3,
      pathway: 'SECONDARY',
      classId: 5,
      className: 'S1 ELIJAH',
      relation: { educational_category_id: '3', secondary_class_id: '5' },
      expected: [3, 5, null]
    },
    {
      educationalCategoryId: 5,
      pathway: 'VOCATIONAL',
      classId: 1,
      className: 'L3 SOD',
      relation: { educational_category_id: '5', vocational_level_id: '1' },
      expected: [5, null, 1]
    }
  ];
  let scenario = scenarios[0];
  let insertParams;

  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('FROM educational_categories ec')) {
      return [[{
        id: scenario.educationalCategoryId,
        pathway: scenario.pathway,
        owner_admin_id: 1
      }], []];
    }
    if (text.includes('FROM secondary_classes edu_class') || text.includes('FROM vocational_levels edu_class')) {
      return params[0] === scenario.classId && params[1] === scenario.educationalCategoryId
        ? [[{ id: scenario.classId, name: scenario.className }], []]
        : [[], []];
    }
    if (text.includes('INSERT INTO ebooks')) {
      insertParams = params;
      return [{ insertId: 91 }, []];
    }
    if (text.includes("EBOOK_UPLOADED")) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  for (const nextScenario of scenarios) {
    scenario = nextScenario;
    insertParams = null;
    const res = response();
    await ebookController.uploadEbook(uploadRequest(scenario.relation), res);
    assert.equal(res.statusCode, 201);
    assert.deepEqual(insertParams.slice(5, 8), scenario.expected);
  }
});

test('e-book uploads reject a class from another education category', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push(text);
    if (text.includes('FROM educational_categories ec')) {
      return [[{ id: 4, pathway: 'SECONDARY', owner_admin_id: 1 }], []];
    }
    if (text.includes('FROM secondary_classes edu_class')) return [[], []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await ebookController.uploadEbook(uploadRequest({
    educational_category_id: '4',
    secondary_class_id: '5'
  }), res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /does not belong/);
  assert.ok(queries.every((query) => !query.includes('INSERT INTO ebooks')));
});

test('e-book updates reject a class from another education category', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push(text);
    if (text.includes('SELECT id, section, subject, uploaded_by, grade_level')) {
      return [[{
        id: 91,
        section: null,
        subject: null,
        uploaded_by: 1,
        grade_level: 'S1',
        educational_category_id: 3,
        secondary_class_id: 5,
        vocational_level_id: null
      }], []];
    }
    if (text.includes('FROM educational_categories ec')) {
      return [[{ id: 4, pathway: 'SECONDARY', owner_admin_id: 1 }], []];
    }
    if (text.includes('FROM secondary_classes edu_class')) return [[], []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await ebookController.updateEbook({
    params: { id: '91' },
    body: {
      educational_category_id: '4',
      secondary_class_id: '5',
      vocational_level_id: null
    },
    user: superAdmin
  }, res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /does not belong/);
  assert.ok(queries.every((query) => !query.includes('UPDATE ebooks SET')));
});

test('e-book edits persist the validated vocational level relationship', async (t) => {
  let updateParams;
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('SELECT id, section, subject, uploaded_by, grade_level')) {
      return [[{
        id: 91,
        section: null,
        subject: null,
        uploaded_by: 1,
        grade_level: null,
        educational_category_id: null,
        secondary_class_id: null,
        vocational_level_id: null
      }], []];
    }
    if (text.includes('FROM educational_categories ec')) {
      return [[{ id: 5, pathway: 'VOCATIONAL', owner_admin_id: 1 }], []];
    }
    if (text.includes('FROM vocational_levels edu_class')) {
      return [[{ id: 1, name: 'L3 SOD' }], []];
    }
    if (text.includes('UPDATE ebooks SET')) {
      updateParams = params;
      return [{ affectedRows: 1 }, []];
    }
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await ebookController.updateEbook({
    params: { id: '91' },
    body: {
      educational_category_id: '5',
      secondary_class_id: null,
      vocational_level_id: '1'
    },
    user: superAdmin
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(updateParams.slice(6, 12), [1, 5, 1, null, 1, 1]);
});

test('e-book lists include their education category and registered class names', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push(text);
    if (text.includes('COUNT(*) AS total FROM ebooks')) return [[{ total: 1 }], []];
    return [[{
      id: 91,
      educational_category_id: 5,
      educational_category_name: 'TVET',
      vocational_level_id: 1,
      class_name: 'L3 SOD'
    }], []];
  });

  const res = response();
  await ebookController.listEbooks({ query: {}, user: superAdmin }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data[0].educational_category_name, 'TVET');
  assert.equal(res.body.data[0].class_name, 'L3 SOD');
  assert.match(queries[1], /LEFT JOIN educational_categories/);
  assert.match(queries[1], /LEFT JOIN secondary_classes/);
  assert.match(queries[1], /LEFT JOIN vocational_levels/);
});

test('education class endpoints filter by the selected category ID', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    queries.push({ sql: String(sql), params });
    return [[], []];
  });
  const admin = { id: 211, role: 'SECONDARY_ADMIN', is_admin: true };

  const secondaryResponse = response();
  await educationController.listSecondaryClasses({
    query: { educational_category_id: '3' },
    user: admin
  }, secondaryResponse);

  const vocationalResponse = response();
  await educationController.listVocationalLevels({
    query: { educational_category_id: '5' },
    user: admin
  }, vocationalResponse);

  assert.equal(secondaryResponse.statusCode, 200);
  assert.equal(vocationalResponse.statusCode, 200);
  assert.match(queries[0].sql, /sc\.educational_category_id = \?/);
  assert.match(queries[1].sql, /vl\.educational_category_id = \?/);
  assert.deepEqual(queries[0].params, [211, 3]);
  assert.deepEqual(queries[1].params, [211, 5]);
});
