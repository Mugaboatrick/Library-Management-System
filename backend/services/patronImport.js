const ExcelJS = require('exceljs');
const { passwordStrengthError } = require('../utils/passwordStrength');
const SCHEMA = require('../../shared/patronImportSchema.json');

const SHEETS = Object.keys(SCHEMA.sheets);
const MAX_IMPORT_ROWS = 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEADERS = Object.fromEntries(
  Object.entries(SCHEMA.sheets).map(([name, fields]) => [
    name,
    fields.map((field) => field.header)
  ])
);

function normalizeHeader(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeSheetName(value) {
  return String(value || '').normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim().toLocaleLowerCase();
}

function getWorksheet(workbook, expectedName) {
  return workbook.worksheets.find(
    (sheet) => normalizeSheetName(sheet.name) === normalizeSheetName(expectedName)
  );
}

function configuredColumnMap(sheetName) {
  const map = new Map();
  for (const field of SCHEMA.sheets[sheetName]) {
    for (const label of [field.header, ...(field.aliases || [])]) {
      const key = normalizeHeader(label);
      if (key) map.set(key, field.key);
    }
  }
  return map;
}

function cellValue(cell) {
  if (!cell || cell.value == null) return '';
  if (typeof cell.value === 'object') {
    if (cell.value.formula || cell.value.sharedFormula) {
      throw new Error('Formula cells are not allowed in patron import workbooks');
    }
    if (Array.isArray(cell.value.richText)) {
      return cell.value.richText.map((item) => item.text || '').join('');
    }
    if (cell.value.text != null && cell.value.hyperlink) return cell.value.text;
    throw new Error('Unsupported cell value in patron import workbook');
  }
  if (typeof cell.value === 'string') return cell.value;
  if (typeof cell.value === 'number' || typeof cell.value === 'boolean') return String(cell.value);
  throw new Error('Unsupported cell value in patron import workbook');
}

function isBlankRow(values) {
  return values.every((value) => !String(value || '').trim());
}

async function parsePatronWorkbook(buffer, { commonPassword = '' } = {}) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new Error('The uploaded file is not a valid .xlsx workbook');
  }

  const worksheetNames = new Set();
  for (const sheet of workbook.worksheets) {
    const name = normalizeSheetName(sheet.name);
    if (worksheetNames.has(name)) throw new Error(`The workbook contains duplicate ${sheet.name} worksheets`);
    worksheetNames.add(name);
  }
  if (!getWorksheet(workbook, 'Students')) {
    throw new Error('The workbook is missing the Students worksheet');
  }

  const rows = [];
  for (const sheetName of SHEETS) {
    const sheet = getWorksheet(workbook, sheetName);
    if (!sheet) continue;
    if (sheet.actualRowCount > MAX_IMPORT_ROWS + 1) {
      throw new Error(`The ${sheetName} worksheet exceeds the ${MAX_IMPORT_ROWS} row limit`);
    }
    const fields = SCHEMA.sheets[sheetName];
    const headerRow = sheet.getRow(1);
    const columns = configuredColumnMap(sheetName);
    const fieldColumns = new Map();
    const unknownHeaders = [];
    for (let column = 1; column <= headerRow.cellCount; column += 1) {
      const heading = cellValue(headerRow.getCell(column)).trim();
      if (!heading) continue;
      const fieldKey = columns.get(normalizeHeader(heading));
      if (!fieldKey) unknownHeaders.push(heading);
      else if (fieldColumns.has(fieldKey)) {
        throw new Error(`The ${sheetName} worksheet contains more than one "${fields.find((field) => field.key === fieldKey).header}" column`);
      } else {
        fieldColumns.set(fieldKey, column);
      }
    }
    if (unknownHeaders.length) {
      throw new Error(`The ${sheetName} worksheet has unsupported column heading${unknownHeaders.length === 1 ? '' : 's'}: ${unknownHeaders.join(', ')}`);
    }
    const missingHeadings = fields
      .filter((field) => field.required && !fieldColumns.has(field.key) && !(field.key === 'password' && commonPassword))
      .map((field) => field.header);
    if (missingHeadings.length) {
      throw new Error(`The ${sheetName} worksheet is missing required column headings: ${missingHeadings.join(', ')}`);
    }

    for (let rowNumber = 2; rowNumber <= sheet.actualRowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const maxColumn = Math.max(sheet.columnCount, headerRow.cellCount);
      for (let column = 1; column <= maxColumn; column += 1) {
        if (!fieldColumnsHasColumn(fieldColumns, column) && cellValue(row.getCell(column)).trim()) {
          throw new Error(`The ${sheetName} worksheet has data under an empty column heading at row ${rowNumber}`);
        }
      }
      const values = Object.fromEntries(
        fields.map((field) => {
          const column = fieldColumns.get(field.key);
          return [field.key, column ? cellValue(row.getCell(column)).trim() : ''];
        })
      );
      if (isBlankRow(Object.values(values))) continue;
      const item = {
        row: rowNumber,
        sheet: sheetName,
        role: sheetName.slice(0, -1).toUpperCase(),
        first_name: values.first_name || '',
        last_name: values.last_name || '',
        email: values.email || '',
        phone: values.phone || '',
        password: values.password || '',
        pathway: values.pathway || '',
        class_level: values.class_level || '',
        combination_program: values.combination_program || '',
        errors: []
      };
      rows.push(item);
      if (rows.length > MAX_IMPORT_ROWS) {
        throw new Error(`The workbook exceeds the ${MAX_IMPORT_ROWS} account limit`);
      }
    }
  }
  if (rows.length === 0) throw new Error('Add at least one patron record to the workbook');
  return rows;
}

function fieldColumnsHasColumn(fieldColumns, column) {
  return [...fieldColumns.values()].includes(column);
}

function matchByName(items, name) {
  const normalized = normalizeHeader(name);
  return items.find((item) => normalizeHeader(item.name) === normalized);
}

function matchVocationalLevel(items, name, programs, programName) {
  const exactMatch = matchByName(items, name);
  if (exactMatch) return { match: exactMatch, ambiguous: false };

  const normalized = normalizeHeader(name);
  let candidates = items.filter((item) => normalizeHeader(item.name).startsWith(`${normalized} `));
  if (programName) {
    const matchingProgramLevels = new Set(
      programs
        .filter((program) => matchByName([program], programName))
        .map((program) => Number(program.vocational_level_id))
    );
    const narrowed = candidates.filter((item) => matchingProgramLevels.has(Number(item.id)));
    if (narrowed.length) candidates = narrowed;
  }
  if (candidates.length === 1) return { match: candidates[0], ambiguous: false };
  return { match: null, ambiguous: candidates.length > 1 };
}

function validateEducation(row, education) {
  if (row.role !== 'STUDENT') return;
  const pathway = String(row.pathway || '').trim();
  const classLevel = String(row.class_level || '').trim();
  const combinationProgram = String(row.combination_program || '').trim();
  if (!pathway) {
    row.errors.push('Educational pathway is required');
    return;
  }
  if (pathway.toLocaleLowerCase() === 'not assigned') {
    if (classLevel || combinationProgram) {
      row.errors.push('Class, level, combination and program must be blank when pathway is Not Assigned');
    }
    return;
  }

  const category = matchByName(education.categories, pathway);
  if (!category) {
    row.errors.push('Educational pathway is not configured in the system');
    return;
  }
  if (category.pathway === 'SECONDARY') {
    const selectedClass = matchByName(
      education.classes.filter((item) => Number(item.educational_category_id) === Number(category.id)),
      classLevel
    );
    if (!classLevel) {
      row.errors.push('Class is required for the selected educational pathway');
      return;
    }
    if (!selectedClass) {
      row.errors.push('Class does not belong to the selected educational pathway');
      return;
    }
    const combinations = education.combinations.filter(
      (item) => Number(item.secondary_class_id) === Number(selectedClass.id)
    );
    let selectedCombination = null;
    if (combinations.length > 0 && !combinationProgram) {
      row.errors.push('Academic combination is required for this class');
    } else if (combinationProgram) {
      selectedCombination = matchByName(combinations, combinationProgram);
      if (!selectedCombination) row.errors.push('Academic combination does not belong to this class');
    }
    row.education = {
      educational_category_id: category.id,
      secondary_class_id: selectedClass.id,
      academic_combination_id: selectedCombination?.id || null,
      vocational_level_id: null,
      vocational_program_id: null,
      class_name: selectedClass.name
    };
    return;
  }

  const levels = education.levels.filter(
    (item) => Number(item.educational_category_id) === Number(category.id)
  );
  if (!classLevel) {
    row.errors.push('Level is required for the selected educational pathway');
    return;
  }
  const programs = education.programs;
  const levelResult = matchVocationalLevel(levels, classLevel, programs, combinationProgram);
  const selectedLevel = levelResult.match;
  if (!selectedLevel) {
    row.errors.push(levelResult.ambiguous
      ? 'Level is ambiguous; use the configured full level name'
      : 'Level does not belong to the selected educational pathway');
    return;
  }
  const levelPrograms = programs.filter(
    (item) => Number(item.vocational_level_id) === Number(selectedLevel.id)
  );
  let selectedProgram = null;
  if (levelPrograms.length > 0 && !combinationProgram) {
    row.errors.push('Program is required for this level');
  } else if (combinationProgram) {
    selectedProgram = matchByName(levelPrograms, combinationProgram);
    if (!selectedProgram) row.errors.push('Program does not belong to this level');
  }
  row.education = {
    educational_category_id: category.id,
    secondary_class_id: null,
    academic_combination_id: null,
    vocational_level_id: selectedLevel.id,
    vocational_program_id: selectedProgram?.id || null,
    class_name: null
  };
}

function validatePatronRows(rows, { education, existingEmails = new Set(), commonPassword = '' }) {
  const emailCounts = new Map();
  for (const row of rows) {
    const email = row.email.trim().toLocaleLowerCase();
    if (email) emailCounts.set(email, (emailCounts.get(email) || 0) + 1);
  }

  for (const row of rows) {
    row.first_name = row.first_name.trim();
    row.last_name = row.last_name.trim();
    row.email = row.email.trim();
    row.phone = row.phone.trim();
    row.password = row.password || commonPassword;
    if (!row.first_name) row.errors.push('First name is required');
    else if (row.first_name.length > 100) row.errors.push('First name must be 100 characters or fewer');
    if (!row.last_name) row.errors.push('Last name is required');
    else if (row.last_name.length > 100) row.errors.push('Last name must be 100 characters or fewer');
    if (!row.email) row.errors.push('Email is required');
    else if (!EMAIL_PATTERN.test(row.email)) row.errors.push('Enter a valid email address');
    else if (row.email.length > 150) row.errors.push('Email must be 150 characters or fewer');
    else if (emailCounts.get(row.email.toLocaleLowerCase()) > 1) row.errors.push('Duplicate email in this workbook');
    else if (existingEmails.has(row.email.toLocaleLowerCase())) row.errors.push('Email already exists');
    if (row.phone.length > 20) row.errors.push('Phone must be 20 characters or fewer');
    const passwordError = passwordStrengthError(row.password);
    if (passwordError) row.errors.push(passwordError);
    validateEducation(row, education);
  }
  return rows;
}

function publicPatronRow(row) {
  return {
    row: row.row,
    sheet: row.sheet,
    role: row.role,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    pathway: row.pathway,
    class_level: row.class_level,
    combination_program: row.combination_program,
    errors: row.errors
  };
}

module.exports = {
  HEADERS,
  MAX_IMPORT_ROWS,
  parsePatronWorkbook,
  publicPatronRow,
  validatePatronRows
};
