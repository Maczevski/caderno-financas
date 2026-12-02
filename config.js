'use strict';
const mysql = require('mysql2/promise');
const {readFileSync} = require('node:fs');

function createPool(env = process.env) {
  for (const key of ['DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
    if (!env[key]) throw new Error('Configure ' + key + '.');
  }
  return mysql.createPool({
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    charset: 'utf8mb4',
    serverPublicKey: env.DB_RSA_PUBLIC_KEY_FILE ? readFileSync(env.DB_RSA_PUBLIC_KEY_FILE) : undefined,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 8,
    queueLimit: 40,
    connectTimeout: 5000
  });
}

function settings(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const origin = new URL(env.APP_ORIGIN || (production ? '' : 'http://localhost:3000'));
  if (!['https:', 'http:'].includes(origin.protocol) || origin.href !== origin.origin + '/' ||
      origin.username || origin.password || (production && origin.protocol !== 'https:')) {
    throw new Error('APP_ORIGIN deve conter apenas a origem do aplicativo e usar HTTPS em produção.');
  }
  const mailKeys = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'];
  if (production || mailKeys.some(key => env[key])) {
    for (const key of mailKeys) {
      if (!env[key]) throw new Error('Configure ' + key + ' para recuperação de senha.');
    }
  }
  return {
    production, origin: origin.origin, secure: origin.protocol === 'https:',
    proxy: env.TRUST_PROXY === 'loopback' ? 'loopback' : false,
    smtp: env.SMTP_HOST ? {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      secure: Number(env.SMTP_PORT || 587) === 465,
      requireTLS: Number(env.SMTP_PORT || 587) !== 465,
      auth: {user: env.SMTP_USER, pass: env.SMTP_PASSWORD},
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    } : null,
    smtpFrom: env.SMTP_FROM,
    aiKey: env.OPENAI_API_KEY,
    aiModel: env.OPENAI_MODEL || 'gpt-4.1-mini'
  };
}

module.exports = {createPool, settings};
