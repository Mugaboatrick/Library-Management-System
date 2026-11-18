import ExcelJS from 'exceljs';
import { BRAND } from '../config/branding';
import patronImportSchema from '../../../shared/patronImportSchema.json';

const REQUIRED_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3F6115' } };
const OPTIONAL_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8DC640' } };
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 };
const MAX_TEMPLATE_ROWS = 1001;
const PATHWAY_HEADER = patronImportSchema.sheets.Students.find((field) => field.key === 'pathway').header;
const columns = Object.fromEntries(
  Object.entries(patronImportSchema.sheets).map(([name, fields]) => [
    name,
    fields.map(({ header, width, required }) => ({ header, width, required }))
  ])
);

const uniqueNames = (items) => [...new Set(items.map((item) => String(item?.name || '').trim()).filter(Boolean))];
const excelColumn = (number) => {
  let value = number;
  let result = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
};

function addListValidation(sheet, cells, referenceColumn, count, message) {
  if (!count) return;
  sheet.dataValidations.add(cells, {
    type: 'list',
    allowBlank: true,
    formulae: [`Reference!$${referenceColumn}$2:$${referenceColumn}$${count + 1}`],
    showErrorMessage: true,
    errorTitle: 'Choose a configured value',
    error: message,
    showInputMessage: true,
    promptTitle: 'System-configured options',
    prompt: 'Use a configured dropdown value. The importer validates pathway relationships.'
  });
}

function addFormulaValidation(sheet, cells, formula, message) {
  sheet.dataValidations.add(cells, {
    type: 'list',
    allowBlank: true,
    formulae: [formula],
    showErrorMessage: true,
    errorTitle: 'Choose a configured value',
    error: message,
    showInputMessage: true,
    promptTitle: 'System-configured options',
    prompt: 'The available choices depend on your selected educational pathway and class/level.'
  });
}

export async function buildPatronImportWorkbook({
  categories = [],
  classes = [],
  combinations = [],
  levels = [],
  programs = []
} = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = BRAND.name;
  workbook.created = new Date();
  workbook.title = `${BRAND.name} Patron Import Template`;

  const reference = workbook.addWorksheet('Reference', { state: 'veryHidden' });
  const configuredPathways = uniqueNames(categories);
  const pathways = ['Not Assigned', ...configuredPathways];
  pathways.forEach((value, rowIndex) => {
    reference.getCell(rowIndex + 2, 1).value = value;
  });
  reference.getCell('B2').value = '';
  workbook.definedNames.add('Reference!$B$2:$B$2', 'NoOptions');

  const categoryLookupStart = 3;
  const groupLookupStart = 5;
  const optionColumnsStart = 7;
  const groupOptions = [];
  categories.forEach((category, index) => {
    const categoryColumn = optionColumnsStart + index;
    const categoryKey = `Category_${category.id}`;
    const categoryValues = category.pathway === 'VOCATIONAL'
      ? levels.filter((item) => Number(item.educational_category_id) === Number(category.id))
      : classes.filter((item) => Number(item.educational_category_id) === Number(category.id));
    const names = uniqueNames(categoryValues);
    reference.getCell(1, categoryColumn).value = categoryKey;
    names.forEach((name, rowIndex) => reference.getCell(rowIndex + 2, categoryColumn).value = name);
    if (names.length) {
      workbook.definedNames.add(
        `Reference!$${String.fromCharCode(64 + categoryColumn)}$2:$${String.fromCharCode(64 + categoryColumn)}$${names.length + 1}`,
        categoryKey
      );
    }
    reference.getCell(index + 2, categoryLookupStart).value = category.name;
    reference.getCell(index + 2, categoryLookupStart + 1).value = names.length ? categoryKey : 'NoOptions';

    categoryValues.forEach((group) => {
      const relatedOptions = category.pathway === 'VOCATIONAL'
        ? programs.filter((item) => Number(item.vocational_level_id) === Number(group.id))
        : combinations.filter((item) => Number(item.secondary_class_id) === Number(group.id));
      const optionNames = uniqueNames(relatedOptions);
      groupOptions.push({
        key: `${category.name}|${group.name}`,
        values: optionNames,
        rangeName: optionNames.length
          ? `Group_${category.pathway === 'VOCATIONAL' ? 'L' : 'C'}${group.id}`
          : 'NoOptions'
      });
    });
  });
  groupOptions.forEach((group, index) => {
    const column = optionColumnsStart + categories.length + index;
    if (group.values.length) {
      const columnLetter = excelColumn(column);
      reference.getCell(1, column).value = group.rangeName;
      group.values.forEach((value, rowIndex) => reference.getCell(rowIndex + 2, column).value = value);
      workbook.definedNames.add(
        `Reference!$${columnLetter}$2:$${columnLetter}$${group.values.length + 1}`,
        group.rangeName
      );
    }
    reference.getCell(index + 2, groupLookupStart).value = group.key;
    reference.getCell(index + 2, groupLookupStart + 1).value = group.rangeName;
  });

  ['Instructions', 'Students', 'Teachers', 'Guests'].forEach((name) => {
    const sheet = workbook.addWorksheet(name);
    if (name === 'Instructions') return;
    const sheetColumns = columns[name];
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheetColumns.forEach((column, index) => {
      sheet.getColumn(index + 1).width = column.width;
      sheet.getColumn(index + 1).numFmt = '@';
      const cell = sheet.getCell(1, index + 1);
      cell.value = column.header;
      cell.font = HEADER_FONT;
      cell.fill = column.required ? REQUIRED_FILL : OPTIONAL_FILL;
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    sheet.getRow(1).height = 36;
    if (name === 'Students') {
      addListValidation(sheet, `F2:F${MAX_TEMPLATE_ROWS}`, 'A', pathways.length, 'Choose a configured pathway or Not Assigned.');
      const lastCategoryRow = categories.length + 1;
      const lastGroupRow = groupOptions.length + 1;
      addFormulaValidation(
        sheet,
        `G2:G${MAX_TEMPLATE_ROWS}`,
        categories.length
          ? `=IFERROR(INDIRECT(INDEX(Reference!$D$2:$D$${lastCategoryRow},MATCH($F2,Reference!$C$2:$C$${lastCategoryRow},0))),NoOptions)`
          : 'NoOptions',
        'Choose a class/level configured for the selected educational pathway.'
      );
      addFormulaValidation(
        sheet,
        `H2:H${MAX_TEMPLATE_ROWS}`,
        groupOptions.length
          ? `=IFERROR(INDIRECT(INDEX(Reference!$F$2:$F$${lastGroupRow},MATCH($F2&"|"&$G2,Reference!$E$2:$E$${lastGroupRow},0))),NoOptions)`
          : 'NoOptions',
        'Choose a combination/program configured for the selected class or level.'
      );
    }
  });

  const instructions = workbook.getWorksheet('Instructions');
  instructions.getColumn(1).width = 28;
  instructions.getColumn(2).width = 88;
  instructions.mergeCells('A1:B1');
  instructions.getCell('A1').value = `${BRAND.name} — Patron Import`;
  instructions.getCell('A1').font = { bold: true, color: { argb: 'FF2D430E' }, name: 'Calibri', size: 16 };
  const instructionRows = [
    ['Workflow', 'Fill one or more account worksheets, save as .xlsx, upload on Patron, review the preview, then explicitly choose Import Accounts. Uploading alone never creates accounts.'],
    ['Required fields', 'Dark green headers are required. First Name, Last Name and Email are required for all account types. Students also require Educational Pathway.'],
    ['Temporary password', 'Enter a password of at least 8 characters for each record, or leave these cells blank and enter a common temporary password in the import screen. Passwords are never included in the preview or error report.'],
    ['Students', 'Educational Pathway must be Not Assigned or match a pathway currently configured in the library system. If assigned, choose a class/level and any required combination/program from the current configuration.'],
    ['Education values', `Current configured pathway values: ${configuredPathways.join(', ') || 'none configured'}. Classes, levels, combinations and programs are live database values. A class/level or combination/program that does not belong to the selected pathway is rejected.`],
    ['Not Assigned', 'When Educational Pathway is Not Assigned, leave Class / Level and Combination / Program blank.'],
    ['Teachers and Guests', 'Use the Teachers and Guests worksheets. They do not have student pathway, class, level, combination or program fields.'],
    ['Data format', 'Use plain text values and avoid formulas. Email addresses must be unique in the workbook and must not already belong to an account. Phone is optional (maximum 20 characters).'],
    ['Large imports', 'One workbook can contain up to 1,000 account records. Valid records are created in safe per-account transactions; invalid rows are reported without blocking other valid rows.'],
    ['Privacy', 'Do not share this workbook: it may contain temporary passwords. The server stores only securely hashed passwords and requires newly imported patrons to change their password after first sign-in.']
  ];
  instructionRows.forEach(([heading, description], index) => {
    const row = index + 3;
    instructions.getCell(row, 1).value = heading;
    instructions.getCell(row, 1).font = { bold: true, color: { argb: 'FF3F6115' } };
    instructions.getCell(row, 2).value = description;
    instructions.getCell(row, 2).alignment = { wrapText: true, vertical: 'top' };
    instructions.getRow(row).height = 42;
  });

  workbook.views = [{ activeTab: 2 }];
  return workbook;
}

export async function downloadPatronImportTemplate(options) {
  const workbook = await buildPatronImportWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Hope-Haven-Patron-Import-Template.xlsx';
  link.click();
  URL.revokeObjectURL(url);
}

function safeCell(value) {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export async function downloadPatronImportErrorReport(failedRows = []) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Rows to Correct');
  const headers = [
    'Worksheet', 'Excel Row', 'Account Type', 'First Name', 'Last Name', 'Email',
    'Phone', 'Educational Pathway', 'Class / Level', 'Combination / Program', 'Errors'
  ];
  sheet.columns = headers.map((header, index) => ({
    header,
    key: `column${index}`,
    width: index === 10 ? 60 : index === 5 ? 32 : 20
  }));
  sheet.getRow(1).font = HEADER_FONT;
  sheet.getRow(1).fill = OPTIONAL_FILL;
  failedRows.forEach((row) => {
    sheet.addRow([
      safeCell(row.sheet),
      row.row,
      safeCell(row.role),
      safeCell(row.first_name),
      safeCell(row.last_name),
      safeCell(row.email),
      safeCell(row.phone),
      safeCell(row.pathway),
      safeCell(row.class_level),
      safeCell(row.combination_program),
      safeCell(row.message || (row.errors || []).join('; '))
    ]);
  });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Hope-Haven-Patron-Import-Errors.xlsx';
  link.click();
  URL.revokeObjectURL(url);
}

