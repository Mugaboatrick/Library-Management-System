import ExcelJS from 'exceljs';
import { BRAND } from '../config/branding';

export const BOOK_IMPORT_SHEET_NAME = 'Books Import';
export const BOOK_IMPORT_COLUMNS = [
  { header: 'Title', key: 'title', width: 32, required: true },
  { header: 'Author', key: 'author', width: 22 },
  { header: 'Category', key: 'category', width: 22, required: true },
  { header: 'Subject', key: 'subject', width: 22 },
  { header: 'Language', key: 'language', width: 20, required: true },
  { header: 'Publisher', key: 'publisher', width: 22 },
  { header: 'Description', key: 'description', width: 40 },
  { header: 'Educational Category', key: 'educational_category', width: 26 },
  { header: 'Class / Level', key: 'class_level', width: 18 },
  { header: 'Shelf Location', key: 'shelf_location', width: 26 },
  { header: 'Publication Year', key: 'publish_year', width: 16 },
  { header: 'ISBN', key: 'isbn', width: 18 },
  { header: 'Book Price (USD)', key: 'price', width: 18 },
  { header: 'Number of Copies', key: 'copies', width: 18, required: true },
];

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8DC640' } };
const REQUIRED_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3F6115' } };
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 };
const TITLE_FONT = { bold: true, color: { argb: 'FF2D430E' }, name: 'Calibri', size: 16 };
const UNIQUE_VALUES = (values) => [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];

const colLetter = (index) => String.fromCharCode(65 + index);

function fillListColumn(sheet, column, heading, values) {
  sheet.getCell(1, column).value = heading;
  sheet.getCell(1, column).font = { bold: true };
  values.forEach((value, index) => {
    sheet.getCell(index + 2, column).value = value;
  });
  return values.length ? `${colLetter(column - 1)}$2:${colLetter(column - 1)}$${values.length + 1}` : null;
}

function addListValidation(sheet, sqref, range, { allowBlank = true, error } = {}) {
  if (!range) return;
  sheet.dataValidations.add(sqref, {
    type: 'list',
    allowBlank,
    formulae: [`Lists!${range}`],
    showErrorMessage: true,
    errorTitle: 'Invalid value',
    error: error || 'Choose a value from the dropdown. It must already exist in the library system.',
    showInputMessage: true,
    promptTitle: 'Configured values',
    prompt: 'Select a value that is already configured in Hope Haven Library.',
  });
}

export async function buildBookImportWorkbook({
  categories = [],
  subjectsByCategory = {},
  eduCategories = [],
  secondaryClasses = [],
  vocationalLevels = [],
  shelfLocations = [],
  languages = [],
} = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = BRAND.name;
  workbook.created = new Date();
  workbook.title = `${BRAND.name} Books Import Template`;

  const lists = workbook.addWorksheet('Lists', { state: 'veryHidden' });
  const categoryNames = UNIQUE_VALUES(categories.map((category) => category.name));
  const subjectNames = UNIQUE_VALUES(Object.values(subjectsByCategory).flat());
  const educationalNames = UNIQUE_VALUES(eduCategories.map((item) => item.name));
  const classNames = UNIQUE_VALUES([
    ...secondaryClasses.map((item) => item.name),
    ...vocationalLevels.map((item) => item.name),
  ]);
  const shelfLabels = UNIQUE_VALUES(
    shelfLocations
      .filter((location) => Number(location.is_active) === 1)
      .map((location) => `${location.name} (${location.code})`)
  );
  const languageNames = UNIQUE_VALUES(
    languages
      .filter((language) => Number(language.is_active) === 1)
      .map((language) => language.name)
  );

  const categoryRange = fillListColumn(lists, 1, 'Categories', categoryNames);
  const subjectRange = fillListColumn(lists, 2, 'Subjects', subjectNames);
  const educationalRange = fillListColumn(lists, 3, 'Educational Categories', educationalNames);
  const classRange = fillListColumn(lists, 4, 'Classes and Levels', classNames);
  const shelfRange = fillListColumn(lists, 5, 'Shelf Locations', shelfLabels);
  const languageRange = fillListColumn(lists, 6, 'Languages', languageNames);

  const books = workbook.addWorksheet(BOOK_IMPORT_SHEET_NAME);
  books.views = [{ state: 'frozen', ySplit: 1 }];
  BOOK_IMPORT_COLUMNS.forEach((column, index) => {
    const col = books.getColumn(index + 1);
    col.width = column.width;
    col.key = column.key;
    if (['title', 'author', 'category', 'subject', 'language', 'publisher', 'description', 'educational_category', 'class_level', 'shelf_location', 'isbn'].includes(column.key)) {
      col.numFmt = '@';
    }
  });
  books.getColumn(13).numFmt = '"$"#,##0.00';

  const headerRow = books.getRow(1);
  headerRow.height = 22;
  BOOK_IMPORT_COLUMNS.forEach((column, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = column.header;
    cell.font = HEADER_FONT;
    cell.fill = column.required ? REQUIRED_FILL : HEADER_FILL;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF3F6115' } },
      bottom: { style: 'thin', color: { argb: 'FF3F6115' } },
      left: { style: 'thin', color: { argb: 'FFDCE9C8' } },
      right: { style: 'thin', color: { argb: 'FFDCE9C8' } },
    };
  });

  const lastDataRow = 201;
  addListValidation(books, `C2:C${lastDataRow}`, categoryRange, { allowBlank: false, error: 'Category must match a configured library category.' });
  addListValidation(books, `D2:D${lastDataRow}`, subjectRange, { error: 'Subject must belong to the selected Category.' });
  addListValidation(books, `E2:E${lastDataRow}`, languageRange, { allowBlank: false, error: 'Language must match an active language registered in Categories & Subjects.' });
  addListValidation(books, `H2:H${lastDataRow}`, educationalRange, { error: 'Educational Category must match a configured option.' });
  addListValidation(books, `I2:I${lastDataRow}`, classRange, { error: 'Class / Level must belong to the selected Educational Category.' });
  addListValidation(books, `J2:J${lastDataRow}`, shelfRange, { error: 'Shelf Location must match an existing location, or be left blank.' });
  books.dataValidations.add(`K2:K${lastDataRow}`, {
    type: 'whole',
    operator: 'between',
    formulae: [1000, 2099],
    allowBlank: true,
    showErrorMessage: true,
    errorTitle: 'Invalid year',
    error: 'Publication Year must be a four-digit year, or left blank.',
  });
  books.dataValidations.add(`M2:M${lastDataRow}`, {
    type: 'decimal',
    operator: 'between',
    formulae: [0, 99999999.99],
    allowBlank: true,
    showErrorMessage: true,
    errorTitle: 'Invalid price',
    error: 'Book Price (USD) must be between 0 and 99,999,999.99, or left blank.',
  });
  books.dataValidations.add(`N2:N${lastDataRow}`, {
    type: 'whole',
    operator: 'greaterThan',
    formulae: [0],
    allowBlank: false,
    showErrorMessage: true,
    errorTitle: 'Invalid copies',
    error: 'Number of Copies must be a positive whole number.',
  });

  const exampleCategory = categoryNames[0] || '';
  const exampleSubject = (subjectsByCategory[exampleCategory] || [])[0] || '';
  const exampleEdu = eduCategories[0];
  const exampleClass = exampleEdu
    ? (
      secondaryClasses.find((item) => String(item.educational_category_id) === String(exampleEdu.id))
      || vocationalLevels.find((item) => String(item.educational_category_id) === String(exampleEdu.id))
    )
    : null;
  const exampleShelf = shelfLabels[0] || '';
  const exampleIsbn = '9780132350884';

  // A live example on the data sheet, so the librarian sees the exact format
  // expected in every column. The Title starts with [EXAMPLE] and the importer
  // ignores any row whose Title has that marker, so this row can never become
  // a real book. Typing over the title (removing the marker) makes the row a
  // normal, importable row.
  const exampleValues = {
    title: '[EXAMPLE] Introduction to Mathematics',
    author: 'John Doe',
    category: exampleCategory,
    subject: exampleSubject,
    language: languageNames[0] || '',
    publisher: 'Hope Haven Press',
    description: 'Example row. Replace the values with a real book, or delete the row before importing.',
    educational_category: exampleEdu?.name || '',
    class_level: exampleClass?.name || '',
    shelf_location: exampleShelf,
    publish_year: 2023,
    isbn: exampleIsbn,
    price: 12.5,
    copies: 1,
  };
  const exampleRow = books.getRow(2);
  exampleRow.height = 20;
  BOOK_IMPORT_COLUMNS.forEach((column, index) => {
    const cell = exampleRow.getCell(index + 1);
    cell.value = exampleValues[column.key] ?? '';
    cell.font = { italic: true, color: { argb: 'FF8A6D1A' }, name: 'Calibri', size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF7DA' } };
    cell.alignment = { vertical: 'middle', wrapText: index === 5 };
  });
  exampleRow.getCell(1).note = 'Example only. Rows whose Title starts with [EXAMPLE] are skipped during import. Type over the title to turn this row into a real book.';
  books.getCell('A2').border = {
    top: { style: 'thin', color: { argb: 'FFE0C96A' } },
    bottom: { style: 'thin', color: { argb: 'FFE0C96A' } },
    left: { style: 'thin', color: { argb: 'FFE0C96A' } },
    right: { style: 'thin', color: { argb: 'FFE0C96A' } },
  };

  const instructions = workbook.addWorksheet('Instructions');
  instructions.getColumn(1).width = 26;
  instructions.getColumn(2).width = 12;
  instructions.getColumn(3).width = 24;
  instructions.getColumn(4).width = 62;
  instructions.getColumn(5).width = 30;
  instructions.mergeCells('A1:E1');
  instructions.getCell('A1').value = `${BRAND.name} — Books Import`;
  instructions.getCell('A1').font = TITLE_FONT;

  const intro = [
    'Use the Books Import sheet to add physical books. Each row creates one bibliographic record and the requested number of physical copies.',
    'Required columns are Title, Category, Language, and Number of Copies. Their headers are dark green.',
    'Every column maps to a field on the Add New Book form. The "Add New Book Field" column below shows the exact destination of each value.',
    'Language must be one of the active languages registered in Categories & Subjects → Languages. Matching ignores case and leading/trailing spaces; unknown or inactive languages are rejected by row.',
    'Category, Subject, Language, Educational Category, Class / Level, and Shelf Location dropdowns use values currently configured in the system. Do not invent new options.',
    'Subject must belong to the selected Category. Class / Level must belong to the selected Educational Category (Secondary S1–S6 or Vocational Level 3–Level 5, as configured).',
    'Shelf Location is optional. Leave it blank to import without a shelf. An unmatched value is rejected; the system will not create a new shelf.',
    'Book Cover is not an Excel column. After import, open the book in Manage Books to upload a cover image (maximum 5 MB). Do not type a file name in Excel.',
    'Barcodes are generated automatically for every physical copy. Do not add a barcode column.',
    'Compensation is calculated in USD from Book Price (USD): Damaged = 50%, Severely Damaged = 100%, Lost = 100%. Do not add separate compensation columns.',
    'Older import files with a Book Price (RWF) header are kept explicitly as RWF; no exchange-rate conversion is applied.',
    'Row 2 is an example marked [EXAMPLE]. Rows whose Title starts with [EXAMPLE] are ignored during import. Type over the example title or delete the row before uploading.',
  ];
  intro.forEach((line, index) => {
    instructions.mergeCells(`A${index + 3}:E${index + 3}`);
    instructions.getCell(`A${index + 3}`).value = line;
    instructions.getCell(`A${index + 3}`).alignment = { wrapText: true, vertical: 'top' };
    instructions.getRow(index + 3).height = 32;
  });

  const tableStart = intro.length + 5;
  ['Excel Column', 'Required?', 'Add New Book Field', 'What to enter', 'Example'].forEach((heading, index) => {
    const cell = instructions.getCell(tableStart, index + 1);
    cell.value = heading;
    cell.font = HEADER_FONT;
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: 'middle', wrapText: true };
  });

  const rows = [
    ['Title', 'Yes', 'Title', 'Official book title.', '[EXAMPLE] Introduction to Mathematics'],
    ['Author', 'No', 'Author', 'Author name, stored exactly as entered.', 'John Doe'],
    ['Category', 'Yes', 'Category', 'Must match a configured catalog category.', exampleCategory || 'CCB'],
    ['Subject', 'No', 'Subject', 'Must belong to the selected Category.', exampleSubject || 'Maths'],
    ['Language', 'Yes', 'Language', 'Must match an active language registered in Categories & Subjects → Languages. Case and extra spaces are ignored.', languageNames[0] || 'English'],
    ['Publisher', 'No', 'Publisher', 'Publisher name, stored exactly as entered.', 'Hope Haven Press'],
    ['Description', 'No', 'Description', 'Optional description text.', 'Student textbook for secondary mathematics.'],
    ['Educational Category', 'No', 'Educational Category', 'Must match a configured educational category.', exampleEdu?.name || 'Secondary Education'],
    ['Class / Level', 'No', 'Class / Level', 'Must belong to the selected Educational Category.', exampleClass?.name || 'S1'],
    ['Shelf Location', 'No', 'Shelf Location', 'Must match an existing shelf, or leave blank.', exampleShelf || 'Shelf A1 (A1)'],
    ['Publication Year', 'No', 'Publication Year', 'Four-digit year, for example 2023.', '2023'],
    ['ISBN', 'No', 'ISBN', 'Official ISBN-10 or ISBN-13. Leave blank if unknown.', exampleIsbn],
    ['Book Price (USD)', 'No', 'Book Price (USD)', 'Official USD replacement value. Compensation uses this amount.', '$12.50'],
    ['Number of Copies', 'Yes', 'Number of physical copies', 'Positive whole number of physical copies to create. Each copy receives a unique barcode.', '3'],
  ];
  rows.forEach((row, index) => {
    row.forEach((value, cellIndex) => {
      const cell = instructions.getCell(tableStart + 1 + index, cellIndex + 1);
      cell.value = value;
      cell.alignment = { wrapText: true, vertical: 'top' };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
    });
    instructions.getRow(tableStart + 1 + index).height = 28;
  });

  const compensationStart = tableStart + rows.length + 3;
  instructions.mergeCells(`A${compensationStart}:E${compensationStart}`);
  instructions.getCell(`A${compensationStart}`).value = 'Compensation from Book Price (example $12.50 USD)';
  instructions.getCell(`A${compensationStart}`).font = { bold: true, color: { argb: 'FF2D430E' } };
  [
    ['Damaged', '50% of official book value', '$6.25 USD'],
    ['Severely Damaged', '100% of official book value', '$12.50 USD'],
    ['Lost', '100% of official book value', '$12.50 USD'],
  ].forEach((row, index) => {
    row.forEach((value, cellIndex) => {
      instructions.getCell(compensationStart + 1 + index, cellIndex + 1).value = value;
    });
  });

  // Open on the Books Import sheet (Lists is index 0 and stays veryHidden).
  workbook.views = [{ activeTab: 1 }];

  return workbook;
}

export async function downloadBookImportTemplate(options = {}) {
  const workbook = await buildBookImportWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Hope-Haven-Bulk-Book-Import-Template.xlsx';
  link.click();
  URL.revokeObjectURL(url);
}
