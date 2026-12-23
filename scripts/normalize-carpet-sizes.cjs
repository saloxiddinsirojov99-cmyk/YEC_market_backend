#!/usr/bin/env node
/**
 * Normalize READY carpet size strings to canonical metres ("2.5x6").
 *
 * Usage (dry-run is the DEFAULT - nothing is written):
 *   node scripts/normalize-carpet-sizes.cjs            # preview only
 *   node scripts/normalize-carpet-sizes.cjs --dry-run  # preview only
 *   node scripts/normalize-carpet-sizes.cjs --apply    # write (asks for care)
 *
 * Safety:
 *  - Updates ONLY the `size` string columns of `carpets` and `inventory_items`.
 *  - Never touches widthMm/lengthMm, price, images or any other column.
 *  - Idempotent: canonical sizes ("2.5x6") are not detected as centimetres,
 *    so a second run reports 0 changes.
 *  - Rollback: the dry-run table prints `id: old -> new`; to restore, run the
 *    same UPDATEs with the old values (or restore from a DB backup).
 *    Take a backup before using --apply, e.g.:
 *      pg_dump "$DATABASE_URL" -Fc -f yec-before-size-normalize.dump
 *
 * DATABASE_URL is read from the environment or from d:/YEC_SOLD/backend/.env.
 * The connection string is never printed.
 */
const { Pool } = require('pg');

const DEFAULT_ENV_PATH = 'd:/YEC_SOLD/backend/.env';

const trimNumber = (value) => {
  if (!Number.isFinite(value)) return '';
  return String(Number(value.toFixed(2)));
};

const extractNumbers = (value) => {
  if (value === null || value === undefined) return [];
  const raw = String(value).replace(/,/g, '.');
  const matches = raw.match(/\d+(?:\.\d+)?/g);
  if (!matches) return [];
  return matches
    .map((part) => Number(part))
    .filter((n) => Number.isFinite(n) && n > 0);
};

/** Same rule as src/common/utils/carpet-size.util.ts */
const formatDimension = (value) => {
  if (value === null || value === undefined) return '';
  const numbers = extractNumbers(value);
  if (numbers.length === 0) return String(value).trim();
  return numbers.map((n) => trimNumber(n >= 50 ? n / 100 : n)).join('x');
};

/**
 * True when a size string looks like centimetres: a >= 50 number with an
 * sm/cm suffix, or two dimensions that are both >= 50.
 */
const looksLikeCm = (size) => {
  if (size === null || size === undefined) return false;
  const raw = String(size).toLowerCase();
  if (!raw.trim()) return false;
  if (/roll|metraj|рулон/.test(raw)) return false;
  const numbers = extractNumbers(raw);
  if (numbers.length === 0) return false;
  const hasUnitSuffix = /(sm|cm|см|сm)/.test(raw);
  if (hasUnitSuffix) return numbers.some((n) => n >= 50);
  return numbers.length >= 2 && numbers.every((n) => n >= 50);
};

/** Returns the canonical size, or null when no change is needed. */
const normalizeSize = (size) => {
  if (!looksLikeCm(size)) return null;
  const next = formatDimension(size);
  if (!next || next === String(size).trim()) return null;
  return next;
};

const getConnectionString = () => {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL.trim().replace(/^["']|["']$/g, '');
  }
  require('dotenv').config({ path: DEFAULT_ENV_PATH });
  const url = (process.env.DATABASE_URL || '').trim().replace(/^["']|["']$/g, '');
  if (!url) {
    throw new Error(
      'DATABASE_URL topilmadi (environment yoki d:/YEC_SOLD/backend/.env).',
    );
  }
  return url;
};

const buildPool = (connectionString) => {
  const isCloud = /aivencloud\.com|neon\.tech|render\.com|supabase\.co/.test(
    connectionString,
  );
  return new Pool({
    connectionString,
    ssl: isCloud ? { rejectUnauthorized: false } : undefined,
  });
};

const columnExists = async (client, table, column) => {
  const res = await client.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2 LIMIT 1`,
    [table, column],
  );
  return (res.rowCount || 0) > 0;
};

const collectChanges = async (client) => {
  const changes = [];

  // Some deployments keep Carpet.size, others only InventoryItem.size.
  if (await columnExists(client, 'carpets', 'size')) {
    const carpets = await client.query(
      `SELECT id, size, type FROM "carpets" WHERE size IS NOT NULL AND size <> '' ORDER BY id`,
    );
    for (const row of carpets.rows) {
      if (row.type !== 'READY' && row.type !== 'RETURN_READY') continue;
      const next = normalizeSize(row.size);
      if (next) {
        changes.push({ table: 'carpets', id: row.id, oldSize: row.size, newSize: next });
      }
    }
  }

  const items = await client.query(
    `SELECT i.id, i.size
       FROM "inventory_items" i
       JOIN "carpets" c ON c.id = i."carpetId"
      WHERE i.size IS NOT NULL AND i.size <> ''
        AND c.type IN ('READY', 'RETURN_READY')
      ORDER BY i.id`,
  );
  for (const row of items.rows) {
    const next = normalizeSize(row.size);
    if (next) {
      changes.push({ table: 'inventory_items', id: row.id, oldSize: row.size, newSize: next });
    }
  }

  return changes;
};

const printPreview = (changes, maxRows = 50) => {
  console.log('\nid                                   | table           | old size          -> new size');
  console.log('-------------------------------------+-----------------+---------------------------');
  for (const change of changes.slice(0, maxRows)) {
    console.log(
      `${change.id.padEnd(36)} | ${change.table.padEnd(15)} | ${String(
        change.oldSize,
      ).padEnd(17)} -> ${change.newSize}`,
    );
  }
  if (changes.length > maxRows) {
    console.log(`... yana ${changes.length - maxRows} ta yozuv (jami ${changes.length})`);
  }
};

const applyChanges = async (client, changes, batchSize = 50) => {
  let updated = 0;
  for (let i = 0; i < changes.length; i += batchSize) {
    const batch = changes.slice(i, i + batchSize);
    await client.query('BEGIN');
    try {
      for (const change of batch) {
        const res = await client.query(
          `UPDATE "${change.table}" SET size = $1 WHERE id = $2 AND size = $3`,
          [change.newSize, change.id, change.oldSize],
        );
        updated += res.rowCount || 0;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    console.log(
      `  batch ${Math.floor(i / batchSize) + 1}: ${Math.min(
        i + batchSize,
        changes.length,
      )}/${changes.length} ko'rib chiqildi, ${updated} ta yangilandi`,
    );
  }
  return updated;
};

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const dryRun = !apply;

  const connectionString = getConnectionString();
  const pool = buildPool(connectionString);
  const client = await pool.connect();

  try {
    const changes = await collectChanges(client);
    const carpetCount = changes.filter((c) => c.table === 'carpets').length;
    const itemCount = changes.filter((c) => c.table === 'inventory_items').length;

    console.log(
      `\nRejim: ${dryRun ? 'DRY-RUN (hech narsa yozilmaydi)' : 'APPLY (yoziladi)'}`,
    );
    console.log(
      `O'zgartirish kerak: ${changes.length} ta (carpets: ${carpetCount}, inventory_items: ${itemCount})`,
    );

    if (changes.length === 0) {
      console.log('\nHammasi allaqachon kanonik holatda (idempotent).');
      return;
    }

    printPreview(changes);

    if (dryRun) {
      console.log(
        '\nDRY-RUN yakunlandi. Yozish uchun: node scripts/normalize-carpet-sizes.cjs --apply',
      );
      console.log(
        'Eslatma: --apply dan oldin DB backup oling. Qaytarish uchun yuqoridagi id: old -> new jadvalidan foydalaning.',
      );
      return;
    }

    console.log('\nYozilmoqda (faqat size ustunlari, 50 talik batchlarda)...');
    const updated = await applyChanges(client, changes);
    console.log(`\nYakunlandi: ${updated} ta yozuv yangilandi.`);

    const remaining = await collectChanges(client);
    console.log(
      `Tekshiruv: qolgan o'zgartirishlar soni = ${remaining.length} (0 bo'lishi kerak).`,
    );
    console.log(
      'Rollback: dry-run jadvalidagi old size qiymatlari bilan qayta UPDATE qiling yoki backupdan tiklang.',
    );
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`XATOLIK: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  formatDimension,
  looksLikeCm,
  normalizeSize,
  collectChanges,
  applyChanges,
};
