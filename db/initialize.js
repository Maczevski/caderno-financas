'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

async function initializeDatabase(db) {
  const sql = await fs.readFile(path.join(__dirname,'schema.sql'),'utf8');
  const [tables] = await db.query('SHOW TABLES');
  const existing = new Set(tables.map(row=>Object.values(row)[0]));
  for (const statement of sql.split(';').map(part=>part.trim()).filter(Boolean)) {
    const [,name] = /^CREATE TABLE IF NOT EXISTS (\w+)/i.exec(statement);
    if (existing.has(name)) continue;
    try {
      await db.query(statement);
    } catch (error) {
      throw new Error('Falha ao criar a tabela '+name+' ('+error.code+').');
    }
  }
  const [[account]] = await db.query("SHOW COLUMNS FROM entries LIKE 'account'");
  if (account?.Type.startsWith('enum(')) {
    try {
      await db.query('ALTER TABLE entries MODIFY account VARCHAR(64) NOT NULL');
    } catch (error) {
      throw new Error('Falha ao atualizar entries.account ('+error.code+').');
    }
  }
}

module.exports = {initializeDatabase};
