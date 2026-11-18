const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

const schemaPath = path.resolve(__dirname, '../../database/schema.sql');
const applyChanges = process.argv.includes('--apply');

function splitDefinitions(source) {
  const definitions = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === quote) {
        if (source[index + 1] === quote) index += 1;
        else quote = null;
      }
    } else if (character === '`' || character === '\'' || character === '"') {
      quote = character;
    } else if (character === '(') {
      depth += 1;
    } else if (character === ')') {
      depth -= 1;
    } else if (character === ',' && depth === 0) {
      definitions.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }

  const last = source.slice(start).trim();
  if (last) definitions.push(last);
  return definitions;
}

function stripSqlLineComments(source) {
  let result = '';
  let quote = null;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      result += character;
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === quote) {
        if (source[index + 1] === quote) {
          result += source[index + 1];
          index += 1;
        } else {
          quote = null;
        }
      }
    } else if (character === '`' || character === '\'' || character === '"') {
      quote = character;
      result += character;
    } else if (
      character === '-'
      && source[index + 1] === '-'
      && /\s/.test(source[index + 2] || ' ')
    ) {
      while (index < source.length && source[index] !== '\n') index += 1;
      if (index < source.length) result += '\n';
    } else {
      result += character;
    }
  }

  return result;
}

function parseSchema(source) {
  const tables = [];
  const schemaWithoutLineComments = stripSqlLineComments(source);
  const tablePattern = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?`?(\w+)`?\s*\(([\s\S]*?)\)\s*ENGINE\s*=\s*([^;]+);/gi;

  for (const match of schemaWithoutLineComments.matchAll(tablePattern)) {
    const definitions = splitDefinitions(match[2]);
    tables.push({
      name: match[1],
      createSql: match[0],
      columns: definitions.filter(definition => !/^(?:PRIMARY KEY|UNIQUE KEY|KEY|INDEX|CONSTRAINT|FOREIGN KEY)\b/i.test(definition)),
      indexes: definitions.filter(definition => /^(?:PRIMARY KEY|UNIQUE KEY|KEY|INDEX)\b/i.test(definition)),
      foreignKeys: definitions.filter(definition => /^(?:CONSTRAINT|FOREIGN KEY)\b/i.test(definition))
    });
  }

  if (!tables.length) throw new Error(`No table definitions found in ${schemaPath}`);
  return tables;
}

function quoteIdentifier(identifier) {
  return `\`${String(identifier).replace(/`/g, '``')}\``;
}

function parseColumnName(definition) {
  const match = definition.match(/^`?(\w+)`?\s+/);
  if (!match) throw new Error(`Could not parse column definition: ${definition}`);
  return match[1];
}

function parseIndex(definition) {
  if (/^PRIMARY KEY\b/i.test(definition)) {
    const match = definition.match(/^PRIMARY KEY\s*\(([\s\S]+)\)$/i);
    if (!match) throw new Error(`Could not parse index definition: ${definition}`);
    return { name: 'PRIMARY', unique: true, columns: parseIndexColumns(match[1]) };
  }

  const match = definition.match(/^(UNIQUE\s+)?(?:KEY|INDEX)\s+`?(\w+)`?\s*\(([\s\S]+)\)$/i);
  if (!match) throw new Error(`Could not parse index definition: ${definition}`);
  return {
    name: match[2],
    unique: Boolean(match[1]),
    columns: parseIndexColumns(match[3])
  };
}

function parseIndexColumns(source) {
  return splitDefinitions(source).map(part => {
    const match = part.trim().match(/^`?(\w+)`?/);
    if (!match) throw new Error(`Could not parse index column: ${part}`);
    return match[1].toLowerCase();
  });
}

function parseForeignKey(table, definition) {
  const match = definition.match(
    /^(?:CONSTRAINT\s+`?(\w+)`?\s+)?FOREIGN KEY\s*\(([^)]+)\)\s+REFERENCES\s+`?(\w+)`?\s*\(([^)]+)\)([\s\S]*)$/i
  );
  if (!match) throw new Error(`Could not parse foreign key definition: ${definition}`);
  const rule = (text, action) => {
    const found = text.match(new RegExp(`ON ${action} (CASCADE|SET NULL|RESTRICT|NO ACTION)`, 'i'));
    return found ? found[1].toUpperCase() : 'RESTRICT';
  };
  const columns = parseIndexColumns(match[2]);
  return {
    name: match[1] || `${table}_${columns.join('_')}_fk`.slice(0, 64),
    table,
    columns,
    referencedTable: match[3],
    referencedColumns: parseIndexColumns(match[4]),
    onDelete: rule(match[5], 'DELETE'),
    onUpdate: rule(match[5], 'UPDATE')
  };
}

function parseSeedStatements(source) {
  const marker = '-- REFERENCE DATA (safe to re-run)';
  const start = source.indexOf(marker);
  if (start < 0) return [];

  const seedSql = source.slice(start + marker.length)
    .replace(/^\s*--.*$/gm, '')
    .replace(/^\s*SELECT\s+'Rebuilt schema and reference data loaded successfully\.'\s+AS result\s*;\s*$/i, '');
  const statements = [];
  let startIndex = 0;
  let quote = null;
  let escaped = false;

  for (let index = 0; index < seedSql.length; index += 1) {
    const character = seedSql[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) {
        if (seedSql[index + 1] === quote) index += 1;
        else quote = null;
      }
    } else if (character === '\'' || character === '"' || character === '`') {
      quote = character;
    } else if (character === ';') {
      const statement = seedSql.slice(startIndex, index).trim();
      if (statement) statements.push(statement);
      startIndex = index + 1;
    }
  }

  const remaining = seedSql.slice(startIndex).trim();
  if (remaining) statements.push(remaining);
  return statements;
}

async function getIndexes(database, table) {
  const [rows] = await pool.query(
    `SELECT index_name, non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_list
     FROM information_schema.statistics
     WHERE table_schema = ? AND table_name = ?
     GROUP BY index_name, non_unique`,
    [database, table]
  );
  return rows.map(row => ({
    name: row.index_name,
    unique: row.non_unique === 0,
    columns: (row.columns_list || '').split(',').filter(Boolean).map(column => column.toLowerCase())
  }));
}

async function getForeignKeys(database, table) {
  const [rows] = await pool.query(
    `SELECT kcu.constraint_name,
            GROUP_CONCAT(kcu.column_name ORDER BY kcu.ordinal_position) AS columns_list,
            kcu.referenced_table_name,
            GROUP_CONCAT(kcu.referenced_column_name ORDER BY kcu.position_in_unique_constraint) AS referenced_columns,
            rc.delete_rule, rc.update_rule
     FROM information_schema.key_column_usage kcu
     JOIN information_schema.referential_constraints rc
       ON rc.constraint_schema = kcu.constraint_schema
      AND rc.constraint_name = kcu.constraint_name
      AND rc.table_name = kcu.table_name
     WHERE kcu.constraint_schema = ? AND kcu.table_name = ?
       AND kcu.referenced_table_name IS NOT NULL
     GROUP BY kcu.constraint_name, kcu.referenced_table_name, rc.delete_rule, rc.update_rule`,
    [database, table]
  );
  return rows.map(row => ({
    name: row.constraint_name,
    columns: row.columns_list.split(',').map(column => column.toLowerCase()),
    referencedTable: row.referenced_table_name,
    referencedColumns: row.referenced_columns.split(',').map(column => column.toLowerCase()),
    onDelete: row.delete_rule.toUpperCase(),
    onUpdate: row.update_rule.toUpperCase()
  }));
}

function sameColumns(left, right) {
  return left.length === right.length && left.every((column, index) => column === right[index]);
}

function sameRelationship(left, right) {
  return sameColumns(left.columns, right.columns)
    && left.referencedTable.toLowerCase() === right.referencedTable.toLowerCase()
    && sameColumns(left.referencedColumns, right.referencedColumns);
}

async function assertNoOrphans(foreignKey) {
  const child = quoteIdentifier(foreignKey.table);
  const parent = quoteIdentifier(foreignKey.referencedTable);
  const join = foreignKey.columns.map((column, index) =>
    `c.${quoteIdentifier(column)} = p.${quoteIdentifier(foreignKey.referencedColumns[index])}`
  ).join(' AND ');
  const populated = foreignKey.columns.map(column => `c.${quoteIdentifier(column)} IS NOT NULL`).join(' AND ');
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS orphan_count FROM ${child} c
     LEFT JOIN ${parent} p ON ${join}
     WHERE ${populated} AND p.${quoteIdentifier(foreignKey.referencedColumns[0])} IS NULL`
  );
  if (Number(rows[0].orphan_count) > 0) {
    throw new Error(
      `Cannot add ${foreignKey.table}.${foreignKey.name}: ${rows[0].orphan_count} existing row(s) have no referenced record.`
    );
  }
}

async function assertUniqueValues(table, index) {
  const columns = index.columns.map(quoteIdentifier);
  const where = columns.map(column => `${column} IS NOT NULL`).join(' AND ');
  const group = columns.join(', ');
  const [rows] = await pool.query(
    `SELECT ${group}, COUNT(*) AS duplicate_count
     FROM ${quoteIdentifier(table)}
     WHERE ${where}
     GROUP BY ${group}
     HAVING COUNT(*) > 1
     LIMIT 1`
  );
  if (rows.length) {
    throw new Error(`Cannot add unique index ${table}.${index.name}: existing duplicate values must be reviewed.`);
  }
}

async function run() {
  const [databaseRows] = await pool.query('SELECT DATABASE() AS database_name');
  const database = databaseRows[0].database_name;
  if (database !== 'hope_haven_library') {
    throw new Error(`Refusing to reconcile unexpected database "${database}". Expected "hope_haven_library".`);
  }

  const source = fs.readFileSync(schemaPath, 'utf8');
  const tables = parseSchema(source);
  const seeds = parseSeedStatements(source);
  const [existingRows] = await pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = ?',
    [database]
  );
  const existingTables = new Set(existingRows.map(row => row.table_name.toLowerCase()));
  const planned = [];

  for (const table of tables) {
    if (!existingTables.has(table.name.toLowerCase())) {
      planned.push({ sql: table.createSql, description: `Create missing table ${table.name}` });
    }
  }

  for (const table of tables) {
    if (!existingTables.has(table.name.toLowerCase())) continue;
    const [existingColumns] = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?`,
      [database, table.name]
    );
    const columnNames = new Set(existingColumns.map(row => row.column_name.toLowerCase()));

    for (const definition of table.columns) {
      const column = parseColumnName(definition);
      if (!columnNames.has(column.toLowerCase())) {
        planned.push({
          sql: `ALTER TABLE ${quoteIdentifier(table.name)} ADD COLUMN ${definition}`,
          description: `Add missing column ${table.name}.${column}`
        });
        columnNames.add(column.toLowerCase());
      }
    }
  }

  for (const table of tables) {
    if (!existingTables.has(table.name.toLowerCase())) continue;
    const currentIndexes = await getIndexes(database, table.name);
    for (const definition of table.indexes) {
      const expected = parseIndex(definition);
      const sameName = currentIndexes.find(index => index.name.toLowerCase() === expected.name.toLowerCase());
      if (sameName && (!sameColumns(sameName.columns, expected.columns) || sameName.unique !== expected.unique)) {
        throw new Error(`Index name conflict at ${table.name}.${expected.name}; refusing to replace an existing index.`);
      }
      if (currentIndexes.some(index => index.unique === expected.unique && sameColumns(index.columns, expected.columns))) continue;
      if (expected.name === 'PRIMARY') {
        throw new Error(`Primary-key mismatch on ${table.name}; review manually before migration.`);
      }
      const kind = expected.unique ? 'UNIQUE KEY' : 'KEY';
      planned.push({
        sql: `ALTER TABLE ${quoteIdentifier(table.name)} ADD ${kind} ${quoteIdentifier(expected.name)} (${expected.columns.map(quoteIdentifier).join(', ')})`,
        description: `Add ${expected.unique ? 'unique ' : ''}index ${table.name}.${expected.name}`,
        validate: expected.unique ? () => assertUniqueValues(table.name, expected) : null
      });
    }
  }

  for (const table of tables) {
    if (!existingTables.has(table.name.toLowerCase())) continue;
    const currentForeignKeys = await getForeignKeys(database, table.name);
    for (const definition of table.foreignKeys) {
      const expected = parseForeignKey(table.name, definition);
      const same = currentForeignKeys.find(foreignKey => sameRelationship(foreignKey, expected));
      if (same && same.onDelete === expected.onDelete && same.onUpdate === expected.onUpdate) continue;

      if (same) {
        await assertNoOrphans(expected);
        planned.push({
          sql: `ALTER TABLE ${quoteIdentifier(table.name)} DROP FOREIGN KEY ${quoteIdentifier(same.name)}`,
          description: `Replace foreign-key actions for ${table.name}.${expected.name}`
        });
      }

      const nameConflict = currentForeignKeys.find(foreignKey =>
        foreignKey.name.toLowerCase() === expected.name.toLowerCase() && foreignKey !== same
      );
      if (nameConflict) throw new Error(`Foreign-key name conflict at ${table.name}.${expected.name}.`);
      const rules = ` ON DELETE ${expected.onDelete} ON UPDATE ${expected.onUpdate}`;
      planned.push({
        sql: `ALTER TABLE ${quoteIdentifier(table.name)} ADD CONSTRAINT ${quoteIdentifier(expected.name)}
          FOREIGN KEY (${expected.columns.map(quoteIdentifier).join(', ')})
          REFERENCES ${quoteIdentifier(expected.referencedTable)} (${expected.referencedColumns.map(quoteIdentifier).join(', ')})${rules}`,
        description: `Add foreign key ${table.name}.${expected.name}`,
        validate: () => assertNoOrphans(expected)
      });
    }
  }

  for (const statement of seeds) {
    planned.push({ sql: statement, description: 'Ensure canonical reference data exists' });
  }

  console.log(`Database: ${database}`);
  console.log(`Planned additive schema/data statements: ${planned.length}`);
  for (const [index, item] of planned.entries()) {
    console.log(`${index + 1}. ${item.description}`);
  }
  if (!applyChanges) {
    console.log('Dry run only. Review this plan, back up the database, then rerun with --apply.');
    return;
  }

  for (const item of planned) {
    console.log(item.description);
    if (item.validate) await item.validate();
    await pool.query(item.sql);
  }
  console.log('Schema reconciliation and reference-data setup completed.');
}

run()
  .catch(error => {
    console.error('Schema reconciliation failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
