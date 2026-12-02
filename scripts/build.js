'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.join(__dirname, '..');
for (const name of ['server.js','app.js','auth.js','config.js','finance.js','public/app.js','public/auth.js','public/finance.js']) {
  execFileSync(process.execPath, ['--check', path.join(root, name)], {stdio:'inherit'});
}
for (const name of ['public/index.html','public/auth.html','public/style.css','db/schema.sql']) {
  if (!fs.statSync(path.join(root, name)).size) throw new Error('Arquivo vazio ' + name);
}
console.log('Frontend estático e backend verificados. O Express serve o frontend sem compilação adicional.');
