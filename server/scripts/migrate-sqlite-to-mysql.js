#!/usr/bin/env node
/**
 * SQLite → MySQL 一次性数据迁移脚本（BE-35 / MIG §3.5）
 *
 * 用法：
 *   node scripts/migrate-sqlite-to-mysql.js --sqlite ../shop.db --dry-run
 *   node scripts/migrate-sqlite-to-mysql.js --sqlite ../shop.db
 *   node scripts/migrate-sqlite-to-mysql.js --sqlite ../shop.db --verify
 *
 * 约定：
 *   - 目标库必须先建表（脚本会自动执行版本化迁移）；
 *   - 默认要求目标库为空；确认可覆盖时加 --force（会清空 16 张表）；
 *   - 金额 REAL 元 → *_cents 整数分，日期/时间归一化为 MySQL 格式；
 *   - 非法日期置 NULL、金额超两位小数等写入告警清单，不静默丢弃。
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { baseConfig, databaseName, ensureDatabase } = require('../src/db-config');
const { runMigrations } = require('../src/migrate');

const BATCH_SIZE = 500;

function parseArgs(argv) {
  const options = { sqlite: path.join(__dirname, '..', 'shop.db'), dryRun: false, verify: false, force: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--sqlite') {
      options.sqlite = path.resolve(argv[index + 1]);
      index += 1;
    } else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--verify') options.verify = true;
    else if (arg === '--force') options.force = true;
  }
  return options;
}

function openSqlite(file) {
  if (!fs.existsSync(file)) throw new Error(`SQLite 文件不存在：${file}`);
  try {
    // Node 22.5+ 内置，无需额外依赖
    const { DatabaseSync } = require('node:sqlite');
    return new DatabaseSync(file, { readOnly: true });
  } catch (e) {
    try {
      const Database = require('better-sqlite3');
      return new Database(file, { readonly: true });
    } catch (inner) {
      throw new Error('缺少 SQLite 读取能力：请使用 Node 22.5+（内置 node:sqlite），或临时安装 better-sqlite3');
    }
  }
}

function readTable(sqlite, table, warnings) {
  try {
    return sqlite.prepare(`SELECT * FROM ${table}`).all();
  } catch (e) {
    warnings.push(`源库缺少表 ${table}，已跳过（${e.message}）`);
    return [];
  }
}

function moneyToCents(value, field, rowId, warnings) {
  if (value === null || value === undefined) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    warnings.push(`${field}#${rowId} 金额非法（${value}），已置 NULL`);
    return null;
  }
  const cents = Math.round(amount * 100);
  if (Math.abs(amount * 100 - cents) > 1e-6) {
    warnings.push(`${field}#${rowId} 金额 ${amount} 超过两位小数，按四舍五入转为 ${cents} 分`);
  }
  return cents;
}

function toDate(value, field, rowId, warnings) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    warnings.push(`${field}#${rowId} 日期非法（${value}），已置 NULL`);
    return null;
  }
  return text;
}

function toDatetime(value, field, rowId, warnings) {
  if (value === null || value === undefined || value === '') return null;
  const raw = String(value).trim();
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(raw);
  if (!match) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw} 00:00:00`;
    warnings.push(`${field}#${rowId} 时间非法（${value}），已置 NULL`);
    return null;
  }
  return `${match[1]} ${match[2]}`;
}

function toNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

const TABLES = [
  {
    name: 'stores',
    columns: ['id', 'name', 'address', 'phone', 'business_hours', 'description', 'image_url', 'status', 'created_at'],
    map: (row, w) => [
      row.id, row.name, row.address ?? '', row.phone ?? '', row.business_hours ?? '',
      row.description ?? '', row.image_url ?? '', row.status ?? 'active',
      toDatetime(row.created_at, 'stores.created_at', row.id, w),
    ],
  },
  {
    name: 'users',
    columns: ['id', 'username', 'email', 'password_hash', 'role', 'store_id', 'created_at'],
    map: (row, w) => [
      row.id, row.username, row.email, row.password_hash, row.role ?? 'user',
      row.store_id ?? null, toDatetime(row.created_at, 'users.created_at', row.id, w),
    ],
  },
  {
    name: 'categories',
    columns: ['id', 'name', 'slug'],
    map: (row) => [row.id, row.name, row.slug],
  },
  {
    name: 'products',
    columns: ['id', 'name', 'description', 'price_cents', 'stock', 'image_url', 'category_id', 'species', 'stage', 'brand', 'shelf_life_days', 'status', 'created_at'],
    map: (row, w) => [
      row.id, row.name, row.description ?? '',
      moneyToCents(row.price, 'products.price', row.id, w),
      toNumber(row.stock, 0), row.image_url ?? '', row.category_id ?? null,
      row.species ?? 'all', row.stage ?? 'all', row.brand ?? '',
      row.shelf_life_days ?? null, row.status ?? 'on_sale',
      toDatetime(row.created_at, 'products.created_at', row.id, w),
    ],
  },
  {
    name: 'cart_items',
    columns: ['id', 'user_id', 'product_id', 'quantity'],
    map: (row) => [row.id, row.user_id, row.product_id, toNumber(row.quantity, 1)],
  },
  {
    name: 'orders',
    columns: ['id', 'order_no', 'user_id', 'status', 'total_cents', 'address', 'completed_at', 'created_at'],
    map: (row, w) => [
      row.id, row.order_no, row.user_id, row.status ?? 'pending',
      moneyToCents(row.total_amount, 'orders.total_amount', row.id, w),
      row.address ?? '', toDatetime(row.completed_at, 'orders.completed_at', row.id, w),
      toDatetime(row.created_at, 'orders.created_at', row.id, w),
    ],
  },
  {
    name: 'order_items',
    columns: ['id', 'order_id', 'product_id', 'product_name', 'unit_price_cents', 'quantity'],
    map: (row, w) => [
      row.id, row.order_id, row.product_id ?? null, row.product_name,
      moneyToCents(row.price, 'order_items.price', row.id, w), toNumber(row.quantity, 1),
    ],
  },
  {
    name: 'pets',
    columns: ['id', 'user_id', 'name', 'species', 'breed', 'gender', 'birthday', 'weight_kg', 'neutered', 'vaccinated_until', 'notes', 'created_at'],
    map: (row, w) => [
      row.id, row.user_id, row.name, row.species, row.breed ?? '', row.gender ?? 'unknown',
      toDate(row.birthday, 'pets.birthday', row.id, w), toNumber(row.weight_kg),
      toNumber(row.neutered, 0), toDate(row.vaccinated_until, 'pets.vaccinated_until', row.id, w),
      row.notes ?? '', toDatetime(row.created_at, 'pets.created_at', row.id, w),
    ],
  },
  {
    name: 'seed_meta',
    columns: ['key', 'value', 'created_at'],
    map: (row, w) => [row.key, row.value ?? '', toDatetime(row.created_at, 'seed_meta.created_at', row.key, w)],
  },
  {
    name: 'boarding_room_types',
    columns: ['id', 'store_id', 'name', 'description', 'pet_species', 'capacity', 'daily_price_cents', 'area_sqm', 'facilities', 'image_url', 'status', 'created_at'],
    map: (row, w) => [
      row.id, row.store_id, row.name, row.description ?? '', row.pet_species ?? 'all',
      toNumber(row.capacity, 1), toNumber(row.daily_price_cents, 0), toNumber(row.area_sqm),
      row.facilities ?? '', row.image_url ?? '', row.status ?? 'active',
      toDatetime(row.created_at, 'boarding_room_types.created_at', row.id, w),
    ],
  },
  {
    name: 'boarding_inventory',
    columns: ['id', 'room_type_id', 'stay_date', 'total_count', 'available_count', 'price_cents'],
    map: (row, w) => [
      row.id, row.room_type_id, toDate(row.stay_date, 'boarding_inventory.stay_date', row.id, w),
      toNumber(row.total_count, 0), toNumber(row.available_count, 0), toNumber(row.price_cents, 0),
    ],
  },
  {
    name: 'boarding_cages',
    columns: ['id', 'room_type_id', 'code', 'name', 'status', 'note', 'created_at'],
    map: (row, w) => [
      row.id, row.room_type_id, row.code, row.name ?? '', row.status ?? 'active', row.note ?? '',
      toDatetime(row.created_at, 'boarding_cages.created_at', row.id, w),
    ],
  },
  {
    name: 'boarding_bookings',
    columns: [
      'id', 'booking_no', 'user_id', 'pet_id', 'store_id', 'room_type_id', 'store_name', 'room_type_name',
      'pet_name', 'pet_species', 'check_in_date', 'check_out_date', 'nights', 'nightly_price_snapshot',
      'room_total_cents', 'deposit_rate', 'deposit_cents', 'paid_cents', 'refund_rate', 'refund_cents',
      'status', 'pay_deadline_at', 'paid_at', 'cancelled_at', 'cancel_reason', 'contact_name',
      'contact_phone', 'notes', 'cage_id', 'cage_code', 'store_confirmed_at', 'store_confirmed_by',
      'checkin_at', 'checkin_weight_kg', 'checkin_health', 'checkin_belongings', 'checkout_at',
      'actual_check_out_date', 'overdue_nights', 'surcharge_cents', 'balance_cents', 'balance_paid_cents',
      'settled_at', 'reject_reason', 'rejected_at', 'no_show_at', 'completed_at', 'created_at', 'updated_at',
    ],
    map: (row, w) => [
      row.id, row.booking_no, row.user_id, row.pet_id ?? null, row.store_id, row.room_type_id,
      row.store_name, row.room_type_name, row.pet_name, row.pet_species,
      toDate(row.check_in_date, 'boarding_bookings.check_in_date', row.id, w),
      toDate(row.check_out_date, 'boarding_bookings.check_out_date', row.id, w),
      toNumber(row.nights, 1), row.nightly_price_snapshot ?? '[]',
      toNumber(row.room_total_cents, 0), toNumber(row.deposit_rate, 0.3), toNumber(row.deposit_cents, 0),
      toNumber(row.paid_cents, 0), toNumber(row.refund_rate), toNumber(row.refund_cents),
      row.status ?? 'pending_payment',
      toDatetime(row.pay_deadline_at, 'boarding_bookings.pay_deadline_at', row.id, w),
      toDatetime(row.paid_at, 'boarding_bookings.paid_at', row.id, w),
      toDatetime(row.cancelled_at, 'boarding_bookings.cancelled_at', row.id, w),
      row.cancel_reason ?? null, row.contact_name ?? '', row.contact_phone ?? '', row.notes ?? '',
      row.cage_id ?? null, row.cage_code ?? null,
      toDatetime(row.store_confirmed_at, 'boarding_bookings.store_confirmed_at', row.id, w),
      row.store_confirmed_by ?? null,
      toDatetime(row.checkin_at, 'boarding_bookings.checkin_at', row.id, w),
      toNumber(row.checkin_weight_kg), row.checkin_health ?? null, row.checkin_belongings ?? null,
      toDatetime(row.checkout_at, 'boarding_bookings.checkout_at', row.id, w),
      toDate(row.actual_check_out_date, 'boarding_bookings.actual_check_out_date', row.id, w),
      toNumber(row.overdue_nights, 0), toNumber(row.surcharge_cents, 0),
      toNumber(row.balance_cents, 0), toNumber(row.balance_paid_cents, 0),
      toDatetime(row.settled_at, 'boarding_bookings.settled_at', row.id, w),
      row.reject_reason ?? null,
      toDatetime(row.rejected_at, 'boarding_bookings.rejected_at', row.id, w),
      toDatetime(row.no_show_at, 'boarding_bookings.no_show_at', row.id, w),
      toDatetime(row.completed_at, 'boarding_bookings.completed_at', row.id, w),
      toDatetime(row.created_at, 'boarding_bookings.created_at', row.id, w),
      toDatetime(row.updated_at, 'boarding_bookings.updated_at', row.id, w),
    ],
  },
  {
    name: 'boarding_cage_assignments',
    columns: ['id', 'booking_id', 'cage_id', 'room_type_id', 'check_in_date', 'check_out_date', 'status', 'assigned_at', 'released_at', 'released_reason'],
    map: (row, w) => [
      row.id, row.booking_id, row.cage_id, row.room_type_id,
      toDate(row.check_in_date, 'boarding_cage_assignments.check_in_date', row.id, w),
      toDate(row.check_out_date, 'boarding_cage_assignments.check_out_date', row.id, w),
      row.status ?? 'active',
      toDatetime(row.assigned_at, 'boarding_cage_assignments.assigned_at', row.id, w),
      toDatetime(row.released_at, 'boarding_cage_assignments.released_at', row.id, w),
      row.released_reason ?? null,
    ],
  },
  {
    name: 'boarding_cage_occupancy',
    columns: ['id', 'cage_id', 'stay_date', 'booking_id', 'assignment_id'],
    map: (row, w) => [
      row.id, row.cage_id, toDate(row.stay_date, 'boarding_cage_occupancy.stay_date', row.id, w),
      row.booking_id, row.assignment_id,
    ],
  },
  {
    name: 'after_sales',
    columns: [
      'id', 'after_sale_no', 'order_id', 'order_item_id', 'user_id', 'product_id', 'product_name',
      'quantity', 'item_amount_cents', 'type', 'reason', 'evidence_url', 'status', 'refund_cents',
      'reject_reason', 'reviewed_by', 'reviewed_at', 'refunded_at', 'cancelled_at', 'applied_at', 'updated_at',
    ],
    map: (row, w) => [
      row.id, row.after_sale_no, row.order_id, row.order_item_id, row.user_id, row.product_id ?? null,
      row.product_name, toNumber(row.quantity, 1), toNumber(row.item_amount_cents, 0), row.type,
      row.reason, row.evidence_url ?? '', row.status ?? 'applied', toNumber(row.refund_cents),
      row.reject_reason ?? null, row.reviewed_by ?? null,
      toDatetime(row.reviewed_at, 'after_sales.reviewed_at', row.id, w),
      toDatetime(row.refunded_at, 'after_sales.refunded_at', row.id, w),
      toDatetime(row.cancelled_at, 'after_sales.cancelled_at', row.id, w),
      toDatetime(row.applied_at, 'after_sales.applied_at', row.id, w),
      toDatetime(row.updated_at, 'after_sales.updated_at', row.id, w),
    ],
  },
];

function sumBy(rows, field, transform = Number) {
  return rows.reduce((sum, row) => sum + (transform(row[field]) || 0), 0);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const warnings = [];
  const sqlite = openSqlite(options.sqlite);
  const source = new Map();
  for (const table of TABLES) {
    source.set(table.name, readTable(sqlite, table.name, warnings));
  }

  console.log(`[migrate:sqlite] 源文件：${options.sqlite}`);
  for (const table of TABLES) {
    console.log(`  源表 ${table.name.padEnd(28)} ${source.get(table.name).length} 行`);
  }

  if (options.dryRun) {
    for (const table of TABLES) {
      for (const row of source.get(table.name)) table.map(row, warnings);
    }
    printWarnings(warnings);
    console.log('[migrate:sqlite] --dry-run 完成：未写入任何数据');
    return;
  }

  await ensureDatabase();
  await runMigrations({ logger: { log: () => {} } });

  const connection = await mysql.createConnection({
    ...baseConfig,
    database: databaseName,
    charset: 'utf8mb4',
    timezone: '+00:00',
    dateStrings: true,
  });

  try {
    await connection.query("SET time_zone = '+00:00'");
    await connection.query('SET FOREIGN_KEY_CHECKS = 0');

    if (!options.force) {
      for (const table of TABLES) {
        const [rows] = await connection.query(`SELECT COUNT(*) AS n FROM \`${table.name}\``);
        if (rows[0].n > 0) {
          throw new Error(`目标表 ${table.name} 非空；请先执行 npm run db:reset，或确认覆盖后加 --force`);
        }
      }
    } else {
      for (const table of [...TABLES].reverse()) {
        await connection.query(`DELETE FROM \`${table.name}\``);
      }
    }

    const report = [];
    for (const table of TABLES) {
      const rows = source.get(table.name).map((row) => table.map(row, warnings));
      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const chunk = rows.slice(offset, offset + BATCH_SIZE);
        if (!chunk.length) continue;
        const columns = table.columns.map((column) => `\`${column}\``).join(', ');
        await connection.query(`INSERT INTO \`${table.name}\` (${columns}) VALUES ?`, [chunk]);
      }
      if (rows.length) {
        const maxId = table.columns.includes('id')
          ? Math.max(...rows.map((row) => Number(row[0]) || 0))
          : 0;
        if (maxId > 0) {
          await connection.query(`ALTER TABLE \`${table.name}\` AUTO_INCREMENT = ${maxId + 1}`);
        }
      }
      report.push({ table: table.name, source: rows.length });
    }

    await connection.query('SET FOREIGN_KEY_CHECKS = 1');

    // 校验：行数 + 金额合计
    const checks = [];
    for (const item of report) {
      const [targetRows] = await connection.query(`SELECT COUNT(*) AS n FROM \`${item.table}\``);
      checks.push({ table: item.table, source: item.source, target: targetRows[0].n, ok: item.source === targetRows[0].n });
    }
    const sourceOrderTotal = sumBy(source.get('orders'), 'total_amount');
    const [targetOrderTotal] = await connection.query('SELECT COALESCE(SUM(total_cents), 0) AS total FROM orders');
    checks.push({
      table: 'orders.total_cents',
      source: Math.round(sourceOrderTotal * 100),
      target: Number(targetOrderTotal[0].total),
      ok: Math.round(sourceOrderTotal * 100) === Number(targetOrderTotal[0].total),
    });

    console.log('\n[migrate:sqlite] 校验报告：');
    for (const check of checks) {
      console.log(`  ${check.ok ? 'OK ' : 'FAIL'} ${check.table.padEnd(28)} 源=${check.source} 目标=${check.target}`);
    }

    printWarnings(warnings);

    if (checks.some((check) => !check.ok)) {
      throw new Error('迁移校验未通过，请检查告警清单并人工确认');
    }
    console.log('[migrate:sqlite] 迁移完成');
  } finally {
    await connection.end();
  }
}

function printWarnings(warnings) {
  if (!warnings.length) {
    console.log('[migrate:sqlite] 无转换告警');
    return;
  }
  console.log(`\n[migrate:sqlite] 转换告警（${warnings.length} 条，需业务确认）：`);
  for (const warning of warnings) console.log(`  - ${warning}`);
}

main().catch((error) => {
  console.error(`[migrate:sqlite] 失败：${error.message || error}`);
  process.exit(1);
});
