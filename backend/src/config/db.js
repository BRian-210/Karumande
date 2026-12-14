const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const connectionString =
  process.env.DATABASE_URL ||
  process.env.SUPABASE_DB_URL ||
  process.env.POSTGRES_URL;

if (!connectionString) {
  console.error(
    'DATABASE_URL, SUPABASE_DB_URL, or POSTGRES_URL is missing'
  );
  process.exit(1);
}

console.log('PostgreSQL connection string loaded successfully');

const configuredPoolMax = Number.parseInt(
  process.env.DB_POOL_MAX || '12',
  10
);

const poolMax =
  Number.isInteger(configuredPoolMax) && configuredPoolMax > 0
    ? configuredPoolMax
    : 12;

let pool = null;

async function connectDB() {
  if (pool) return pool;

  console.log(`Connecting to database pool (max ${poolMax})...`);

  const newPool = new Pool({
    connectionString,
    max: poolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ssl: {
    ca: fs.readFileSync(path.join(__dirname, '../../certs/supabase-ca.crt')).toString(),
    rejectUnauthorized: true,
    },
    family: 4,
    application_name: 'karumande-school',
  });

  pool = newPool;

  try {
    await pool.query('SELECT 1');
    await testConnection();

    console.log('Database pool connected successfully');
    return pool;
  } catch (error) {
    pool = null;
    await newPool.end().catch(() => {});
    throw enhanceConnectionError(error);
  }
}

function enhanceConnectionError(error) {
  if (
    error &&
    /tenant\/user .* not found/i.test(error.message || '')
  ) {
    error.message +=
      '. Check the active Supabase project, database password, ' +
      'pooler host, and port in Supabase Database settings.';
  }

  return error;
}

async function disconnectDB() {
  if (pool) {
    const currentPool = pool;
    pool = null;
    await currentPool.end();
    console.log('Database pool closed');
  }
}

function getDB() {
  if (!pool) {
    throw new Error(
      'Database pool not initialized. Call connectDB() first.'
    );
  }

  return pool;
}

async function testConnection() {
  const result = await getDB().query(
    'SELECT current_database() AS db'
  );

  console.log(
    `Connected to Supabase Database: ${result.rows[0].db}`
  );
}

module.exports = {
  connectDB,
  disconnectDB,
  getDB
};