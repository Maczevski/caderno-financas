'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createPool} = require('../config');
async function init() {
  const db = createPool();
  try {
    const sql = await fs.readFile(path.join(__dirname, '../db/schema.sql'), 'utf8');
    for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) {
      await db.query(statement);
    }
    const [[account]] = await db.query("SHOW COLUMNS FROM entries LIKE 'account'");
    if (account.Type.startsWith('enum(')) {
      await db.query('ALTER TABLE entries MODIFY account VARCHAR(64) NOT NULL');
    }
    console.log('Tabelas do Caderno criadas.');
  } finally {
    await db.end();
  }
}
init().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
