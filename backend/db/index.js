'use strict';

const { createDatabase: createSqliteDatabase } = require('./sqlite');
const { createPostgresDatabase } = require('./postgres');

/**
 * Factory tunggal untuk lapisan database.
 * - Menggunakan PostgreSQL persisten (Neon/Supabase/Vercel Postgres) bila `DATABASE_URL` tersedia.
 * - Otomatis memakai SQLite lokal (`node:sqlite`) untuk pengembangan lokal dan automated testing.
 */
function createDatabase(config) {
  if (config.DB_DRIVER === 'postgres' && config.DATABASE_URL) {
    return createPostgresDatabase(config);
  }
  return createSqliteDatabase(config);
}

module.exports = { createDatabase };
