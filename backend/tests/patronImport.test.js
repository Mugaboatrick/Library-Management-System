const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const {
  HEADERS,
  parsePatronWorkbook,
  validatePatronRows
} = require('../services/patronImport');

const education = {
  categories: [
    { id: 3, name: "O' Level", pathway: 'SECONDARY' },
    { id: 4, name: "A' Level", pathway: 'SECONDARY' },
    { id: 5, name: 'TVET', pathway: 'VOCATIONAL' }
  ],
  classes: [
    { id: 5, name: 'S1 ELIJAH', educational_category_id: 3 },
    { id: 17, name: 'S4 MS I', educational_category_id: 4 }
  ],
  combinations: [{ id: 2, name: 'MS I', secondary_class_id: 17 }],
  levels: [{ id: 1, name: 'L3 SOD', educational_category_id: 5 }],
  programs: [{ id: 1, name: 'SOD', vocational_level_id: 1 }]
};

async function workbookBuffer() {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Instructions');
  for (const [sheetName, headers] of Object.entries(HEADERS)) {
    const sheet = workbook.addWorksheet(sheetName);
    sheet.addRow(headers);
  }
  return workbook;
}

test('parses all account sheets, preserves worksheet row numbers, and rejects formulas', async () => {
  const workbook = await workbookBuffer();
  workbook.getWorksheet('Students').addRow([
    'Ada', 'Student', 'ada@example.org', '', '', "O' Level", 'S1 ELIJAH', ''
  ]);
  workbook.getWorksheet('Teachers').addRow([
    'Tess', 'Teacher', 'tess@example.org', '0780000000', 'TeacherPass1'
  ]);
  workbook.getWorksheet('Guests').addRow([
    'Gus', 'Guest', 'gus@example.org', '', 'GuestPass1'
  ]);
  const parsed = await parsePatronWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()));
  assert.deepEqual(parsed.map((row) => [row.sheet, row.role, row.row]), [
    ['Students', 'STUDENT', 2],
    ['Teachers', 'TEACHER', 2],
    ['Guests', 'GUEST', 2]
  ]);

  workbook.getWorksheet('Students').getCell('C2').value = { formula: '1+1' };
  await assert.rejects(
    parsePatronWorkbook(Buffer.from(await workbook.xlsx.writeBuffer())),
    /Formula cells are not allowed/
  );
});

test('accepts normalized, reordered student headings and configured TVET level abbreviations', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(' students ');
  sheet.addRow([
    ' combination / program ',
    'EMAIL',
    'First Name',
    'Class / Level',
    'Educational Pathway',
    'Last Name',
    'Temporary Password'
  ]);
  sheet.addRow(['SOD', 'tvet@example.org', 'Tess', 'L3', 'TVET', 'Student', '']);

  const rows = await parsePatronWorkbook(
    Buffer.from(await workbook.xlsx.writeBuffer()),
    { commonPassword: 'CommonPass1' }
  );
  validatePatronRows(rows, { education, commonPassword: 'CommonPass1' });
  assert.equal(rows[0].phone, '');
  assert.deepEqual(rows[0].errors, []);
  assert.equal(rows[0].education.vocational_level_id, 1);
  assert.equal(rows[0].education.vocational_program_id, 1);
});

test('reports missing required headings and permits a missing password column with a common password', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Students');
  sheet.addRow(['First Name *', 'Email *', 'Educational Pathway *']);
  sheet.addRow(['A', 'a@example.org', 'Not Assigned']);
  await assert.rejects(
    parsePatronWorkbook(Buffer.from(await workbook.xlsx.writeBuffer())),
    /missing required column headings: Last Name \*/
  );

  sheet.getRow(1).getCell(2).value = 'Last Name';
  sheet.getRow(1).getCell(3).value = 'Email';
  sheet.getRow(1).getCell(4).value = 'Educational Pathway';
  sheet.getRow(2).getCell(2).value = 'Student';
  sheet.getRow(2).getCell(3).value = 'a@example.org';
  sheet.getRow(2).getCell(4).value = 'Not Assigned';
  const rows = await parsePatronWorkbook(
    Buffer.from(await workbook.xlsx.writeBuffer()),
    { commonPassword: 'CommonPass1' }
  );
  validatePatronRows(rows, { education, commonPassword: 'CommonPass1' });
  assert.deepEqual(rows[0].errors, []);
});

test('validates O Level, A Level combinations, TVET programs, and unassigned students', () => {
  const rows = [
    { row: 2, sheet: 'Students', role: 'STUDENT', first_name: 'O', last_name: 'Level', email: 'o@example.org', phone: '', password: '', pathway: "O' Level", class_level: 'S1 ELIJAH', combination_program: '', errors: [] },
    { row: 3, sheet: 'Students', role: 'STUDENT', first_name: 'A', last_name: 'Level', email: 'a@example.org', phone: '', password: '', pathway: "A' Level", class_level: 'S4 MS I', combination_program: 'MS I', errors: [] },
    { row: 4, sheet: 'Students', role: 'STUDENT', first_name: 'T', last_name: 'Vet', email: 't@example.org', phone: '', password: '', pathway: 'TVET', class_level: 'L3 SOD', combination_program: 'SOD', errors: [] },
    { row: 5, sheet: 'Students', role: 'STUDENT', first_name: 'N', last_name: 'Assigned', email: 'n@example.org', phone: '', password: '', pathway: 'Not Assigned', class_level: '', combination_program: '', errors: [] }
  ];

  validatePatronRows(rows, { education, commonPassword: 'CommonPass1' });
  assert.deepEqual(rows.map((row) => row.errors), [[], [], [], []]);
  assert.equal(rows[1].education.academic_combination_id, 2);
  assert.equal(rows[2].education.vocational_program_id, 1);
  assert.equal(rows[3].education, undefined);
});

test('reports invalid pathway relationships, duplicate emails, missing fields, and password errors', () => {
  const rows = [
    { row: 2, sheet: 'Students', role: 'STUDENT', first_name: 'A', last_name: 'One', email: 'duplicate@example.org', phone: '', password: 'short', pathway: "O' Level", class_level: 'L3 SOD', combination_program: 'SOD', errors: [] },
    { row: 3, sheet: 'Guests', role: 'GUEST', first_name: '', last_name: 'Two', email: 'duplicate@example.org', phone: '', password: '', pathway: '', class_level: '', combination_program: '', errors: [] }
  ];

  validatePatronRows(rows, { education, commonPassword: '' });
  assert.ok(rows[0].errors.includes('Duplicate email in this workbook'));
  assert.ok(rows[0].errors.includes('Password must be at least 8 characters'));
  assert.ok(rows[0].errors.includes('Class does not belong to the selected educational pathway'));
  assert.ok(rows[1].errors.includes('First name is required'));
  assert.ok(rows[1].errors.includes('Password must be at least 8 characters'));
});

test('supports at least 1,000 student rows without creating accounts in tests', async () => {
  const workbook = await workbookBuffer();
  const sheet = workbook.getWorksheet('Students');
  for (let index = 0; index < 1000; index += 1) {
    sheet.addRow([
      `Student${index}`, 'Batch', `student${index}@example.org`, '', '',
      'Not Assigned', '', ''
    ]);
  }
  const rows = await parsePatronWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()));
  validatePatronRows(rows, { education, commonPassword: 'CommonPass1' });
  assert.equal(rows.length, 1000);
  assert.equal(rows.filter((row) => row.errors.length === 0).length, 1000);
});
