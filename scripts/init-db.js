'use strict';
const {initializeDatabase} = require('../db/initialize');
const {createPool} = require('../config');
async function init() {
  const db = createPool();
  try {
    await initializeDatabase(db);
    console.log('Banco do Caderno atualizado.');
  } finally {
    await db.end();
  }
}
init().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
