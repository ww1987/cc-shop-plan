#!/usr/bin/env node
/**
 * SQLite → MySQL 一次性数据迁移 + 只读对账（BE-35 / MIG §3.5 / M-02）
 *
 * 用法：
 *   node scripts/migrate-sqlite-to-mysql.js --sqlite ../shop.db --dry-run
 *   node scripts/migrate-sqlite-to-mysql.js --sqlite ../shop.db
 *   node scripts/migrate-sqlite-to-mysql.js --sqlite ../shop.db --verify
 *
 * 模式：
 *   --dry-run  只读预检：输出源表行数与转换告警，不连目标库、不写数据；
 *   --verify   只读对账：对「已迁移」的目标库做 16 表行数 + 关键金额逐行 + 孤儿/负值校验，
 *              不建库、不写库、不要求目标库为空；可与 import 分开单独执行；
 *   --force    仅用于导入：确认覆盖非空目标库（会先清空 16 张表）；
 *   --verify 不允许与 --force / --dry-run 组合（S1-D1）。
 *
 * 退出码：校验失败返回 1，CI 可直接使用。
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { baseConfig, databaseName, ensureDatabase } = require('../src/db-config');
const { runMigrations } = require('../src/migrate');

const BATCH_SIZE = 500;
const MAX_DETAILS = 10;

function parseArgs(argv) {
  const options = {
    sqlite: path.join(__dirname, '..', 'shop.db'),
    dryRun: false,
    verify: false,
    force: false,
  };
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
    map: (row, w) => {
      // E-02：存量空地址置为「待补全」并告警，不阻断迁移与启动
      let address = row.address === null || row.address === undefined ? '' : String(row.address).trim();
      if (!address) {
        address = '待补全';
        w.push(`stores.address#${row.id} 地址为空，已置为「待补全」`);
      }
      return [
        row.id, row.name, address, row.phone ?? '', row.business_hours ?? '',
        row.description ?? '', row.image_url ?? '', row.status ?? 'active',
        toDatetime(row.created_at, 'stores.created_at', row.id, w),
      ];
    },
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

// 逐行金额对账规则：yuan=true 表示源字段是「元」需 ×100，否则源字段已是分
const MONEY_RULES = [
  { table: 'products', key: ['id'], fields: [{ column: 'price_cents', source: 'price', yuan: true }] },
  { table: 'orders', key: ['id'], fields: [{ column: 'total_cents', source: 'total_amount', yuan: true }] },
  { table: 'order_items', key: ['id'], fields: [{ column: 'unit_price_cents', source: 'price', yuan: true }] },
  {
    table: 'boarding_room_types',
    key: ['id'],
    fields: [{ column: 'daily_price_cents', source: 'daily_price_cents' }],
  },
  {
    table: 'boarding_inventory',
    key: ['room_type_id', 'stay_date'],
    fields: [{ column: 'price_cents', source: 'price_cents' }],
  },
  {
    table: 'after_sales',
    key: ['id'],
    fields: [
      { column: 'item_amount_cents', source: 'item_amount_cents' },
      { column: 'refund_cents', source: 'refund_cents' },
    ],
  },
  {
    table: 'boarding_bookings',
    key: ['id'],
    fields: [
      { column: 'room_total_cents', source: 'room_total_cents' },
      { column: 'deposit_cents', source: 'deposit_cents' },
      { column: 'paid_cents', source: 'paid_cents' },
      { column: 'refund_cents', source: 'refund_cents' },
      { column: 'surcharge_cents', source: 'surcharge_cents' },
      { column: 'balance_cents', source: 'balance_cents' },
      { column: 'balance_paid_cents', source: 'balance_paid_cents' },
    ],
  },
];

// 孤儿外键检查（MySQL 外键理论上不允许，但对账仍显式校验）
const ORPHAN_CHECKS = [
  ['users.store_id', 'SELECT COUNT(*) AS n FROM users u LEFT JOIN stores s ON s.id = u.store_id WHERE u.store_id IS NOT NULL AND s.id IS NULL'],
  ['products.category_id', 'SELECT COUNT(*) AS n FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.category_id IS NOT NULL AND c.id IS NULL'],
  ['cart_items.user_id', 'SELECT COUNT(*) AS n FROM cart_items c LEFT JOIN users u ON u.id = c.user_id WHERE u.id IS NULL'],
  ['cart_items.product_id', 'SELECT COUNT(*) AS n FROM cart_items c LEFT JOIN products p ON p.id = c.product_id WHERE p.id IS NULL'],
  ['orders.user_id', 'SELECT COUNT(*) AS n FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE u.id IS NULL'],
  ['order_items.order_id', 'SELECT COUNT(*) AS n FROM order_items i LEFT JOIN orders o ON o.id = i.order_id WHERE o.id IS NULL'],
  ['order_items.product_id', 'SELECT COUNT(*) AS n FROM order_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.product_id IS NOT NULL AND p.id IS NULL'],
  ['pets.user_id', 'SELECT COUNT(*) AS n FROM pets p LEFT JOIN users u ON u.id = p.user_id WHERE u.id IS NULL'],
  ['boarding_room_types.store_id', 'SELECT COUNT(*) AS n FROM boarding_room_types rt LEFT JOIN stores s ON s.id = rt.store_id WHERE s.id IS NULL'],
  ['boarding_inventory.room_type_id', 'SELECT COUNT(*) AS n FROM boarding_inventory i LEFT JOIN boarding_room_types rt ON rt.id = i.room_type_id WHERE rt.id IS NULL'],
  ['boarding_cages.room_type_id', 'SELECT COUNT(*) AS n FROM boarding_cages c LEFT JOIN boarding_room_types rt ON rt.id = c.room_type_id WHERE rt.id IS NULL'],
  ['boarding_bookings.user_id', 'SELECT COUNT(*) AS n FROM boarding_bookings b LEFT JOIN users u ON u.id = b.user_id WHERE u.id IS NULL'],
  ['boarding_bookings.pet_id', 'SELECT COUNT(*) AS n FROM boarding_bookings b LEFT JOIN pets p ON p.id = b.pet_id WHERE b.pet_id IS NOT NULL AND p.id IS NULL'],
  ['boarding_bookings.store_id', 'SELECT COUNT(*) AS n FROM boarding_bookings b LEFT JOIN stores s ON s.id = b.store_id WHERE s.id IS NULL'],
  ['boarding_bookings.room_type_id', 'SELECT COUNT(*) AS n FROM boarding_bookings b LEFT JOIN boarding_room_types rt ON rt.id = b.room_type_id WHERE rt.id IS NULL'],
  ['boarding_cage_assignments.booking_id', 'SELECT COUNT(*) AS n FROM boarding_cage_assignments a LEFT JOIN boarding_bookings b ON b.id = a.booking_id WHERE b.id IS NULL'],
  ['boarding_cage_assignments.cage_id', 'SELECT COUNT(*) AS n FROM boarding_cage_assignments a LEFT JOIN boarding_cages c ON c.id = a.cage_id WHERE c.id IS NULL'],
  ['boarding_cage_occupancy.booking_id', 'SELECT COUNT(*) AS n FROM boarding_cage_occupancy o LEFT JOIN boarding_bookings b ON b.id = o.booking_id WHERE b.id IS NULL'],
  ['boarding_cage_occupancy.assignment_id', 'SELECT COUNT(*) AS n FROM boarding_cage_occupancy o LEFT JOIN boarding_cage_assignments a ON a.id = o.assignment_id WHERE a.id IS NULL'],
  ['boarding_cage_occupancy.cage_id', 'SELECT COUNT(*) AS n FROM boarding_cage_occupancy o LEFT JOIN boarding_cages c ON c.id = o.cage_id WHERE c.id IS NULL'],
  ['after_sales.order_id', 'SELECT COUNT(*) AS n FROM after_sales a LEFT JOIN orders o ON o.id = a.order_id WHERE o.id IS NULL'],
  ['after_sales.order_item_id', 'SELECT COUNT(*) AS n FROM after_sales a LEFT JOIN order_items i ON i.id = a.order_item_id WHERE i.id IS NULL'],
  ['after_sales.user_id', 'SELECT COUNT(*) AS n FROM after_sales a LEFT JOIN users u ON u.id = a.user_id WHERE u.id IS NULL'],
  ['after_sales.product_id', 'SELECT COUNT(*) AS n FROM after_sales a LEFT JOIN products p ON p.id = a.product_id WHERE a.product_id IS NOT NULL AND p.id IS NULL'],
];

// 负值检查（期望全部为 0 行）
const NON_NEGATIVE_CHECKS = [
  ['products.stock', 'SELECT COUNT(*) AS n FROM products WHERE stock < 0'],
  ['cart_items.quantity', 'SELECT COUNT(*) AS n FROM cart_items WHERE quantity <= 0'],
  ['orders.total_cents', 'SELECT COUNT(*) AS n FROM orders WHERE total_cents < 0'],
  ['order_items.quantity', 'SELECT COUNT(*) AS n FROM order_items WHERE quantity <= 0'],
  ['order_items.unit_price_cents', 'SELECT COUNT(*) AS n FROM order_items WHERE unit_price_cents < 0'],
  ['after_sales.item_amount_cents', 'SELECT COUNT(*) AS n FROM after_sales WHERE item_amount_cents < 0'],
  ['after_sales.refund_cents', 'SELECT COUNT(*) AS n FROM after_sales WHERE refund_cents < 0'],
  ['boarding_inventory.price_cents', 'SELECT COUNT(*) AS n FROM boarding_inventory WHERE price_cents < 0'],
];

function readSource(sqlitePath) {
  const warnings = [];
  const sqlite = openSqlite(sqlitePath);
  try {
    const source = new Map();
    for (const table of TABLES) {
      source.set(table.name, readTable(sqlite, table.name, warnings));
    }
    return { source, warnings };
  } finally {
    if (typeof sqlite.close === 'function') sqlite.close();
  }
}

function quote(identifier) {
  return `\`${identifier}\``;
}

function keyOf(row, keyColumns) {
  return keyColumns.map((column) => String(row[column])).join('|');
}

function reportSource(source, logger) {
  logger.log(`[migrate:sqlite] 源表行数：`);
  for (const table of TABLES) {
    logger.log(`  ${table.name.padEnd(28)} ${source.get(table.name).length}`);
  }
}

async function verifyData(connection, source, warnings, logger = console) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

  const [tableRows] = await connection.query(
    'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
    [databaseName]
  );
  const existingTables = new Set(tableRows.map((row) => row.TABLE_NAME));

  for (const table of TABLES) {
    const expected = source.get(table.name)?.length ?? 0;
    if (!existingTables.has(table.name)) {
      add(`${table.name} 行数`, false, '目标表不存在');
      continue;
    }
    const [rows] = await connection.query(`SELECT COUNT(*) AS n FROM ${quote(table.name)}`);
    add(`${table.name} 行数`, rows[0].n === expected, `源=${expected} 目标=${rows[0].n}`);
  }

  // 关键金额逐行对账
  for (const rule of MONEY_RULES) {
    const sourceRows = source.get(rule.table) || [];
    if (!existingTables.has(rule.table)) {
      add(`${rule.table} 逐行金额`, false, '目标表不存在');
      continue;
    }
    const columns = [...rule.key, ...rule.fields.map((field) => field.column)];
    const [targetRows] = await connection.query(
      `SELECT ${columns.map(quote).join(', ')} FROM ${quote(rule.table)}`
    );
    const targetByKey = new Map(targetRows.map((row) => [keyOf(row, rule.key), row]));

    const details = [];
    for (const row of sourceRows) {
      const key = keyOf(row, rule.key);
      const target = targetByKey.get(key);
      if (!target) {
        if (details.length < MAX_DETAILS) details.push(`${rule.table} 缺少目标行 ${key}`);
        continue;
      }
      for (const field of rule.fields) {
        const expected = field.yuan
          ? moneyToCents(row[field.source], `${rule.table}.${field.source}`, key, warnings)
          : row[field.source] === null || row[field.source] === undefined
            ? null
            : Number(row[field.source]);
        const actual = target[field.column] === null || target[field.column] === undefined
          ? null
          : Number(target[field.column]);
        if (expected !== actual) {
          if (details.length < MAX_DETAILS) {
            details.push(`${rule.table}.${field.column} ${key} 源=${expected} 目标=${actual}`);
          }
        }
      }
    }
    add(`${rule.table} 逐行金额`, details.length === 0, details.join('；'));
  }

  // order_items.quantity 逐行一致（避免金额对但数量错）
  if (existingTables.has('order_items')) {
    const sourceRows = source.get('order_items') || [];
    const [targetRows] = await connection.query('SELECT id, quantity FROM order_items');
    const byId = new Map(targetRows.map((row) => [String(row.id), row]));
    const details = [];
    for (const row of sourceRows) {
      const target = byId.get(String(row.id));
      if (!target || Number(target.quantity) !== Number(row.quantity)) {
        if (details.length < MAX_DETAILS) {
          details.push(`order_items.id=${row.id} 源=${row.quantity} 目标=${target ? target.quantity : '缺失'}`);
        }
      }
    }
    add('order_items.quantity 逐行一致', details.length === 0, details.join('；'));
  }

  // 合计对账（逐行之外的兜底，便于快速定位）
  const totals = [
    ['orders.total_cents', 'SELECT COALESCE(SUM(total_cents), 0) AS total FROM orders',
      (source.get('orders') || []).reduce((sum, row) => sum + Math.round(Number(row.total_amount || 0) * 100), 0)],
    ['after_sales.item_amount_cents', 'SELECT COALESCE(SUM(item_amount_cents), 0) AS total FROM after_sales',
      (source.get('after_sales') || []).reduce((sum, row) => sum + Number(row.item_amount_cents || 0), 0)],
    ['boarding_bookings.room_total_cents', 'SELECT COALESCE(SUM(room_total_cents), 0) AS total FROM boarding_bookings',
      (source.get('boarding_bookings') || []).reduce((sum, row) => sum + Number(row.room_total_cents || 0), 0)],
  ];
  for (const [name, sql, expected] of totals) {
    const table = name.split('.')[0];
    if (!existingTables.has(table)) {
      add(`${name} 合计`, false, '目标表不存在');
      continue;
    }
    const [rows] = await connection.query(sql);
    add(`${name} 合计`, Number(rows[0].total) === expected, `源=${expected} 目标=${Number(rows[0].total)}`);
  }

  for (const [name, sql] of ORPHAN_CHECKS) {
    const table = name.split('.')[0];
    if (!existingTables.has(table)) continue;
    const [rows] = await connection.query(sql);
    add(`孤儿 ${name}`, rows[0].n === 0, `孤儿行=${rows[0].n}`);
  }

  for (const [name, sql] of NON_NEGATIVE_CHECKS) {
    const table = name.split('.')[0];
    if (!existingTables.has(table)) continue;
    const [rows] = await connection.query(sql);
    add(`非负 ${name}`, rows[0].n === 0, `违规行=${rows[0].n}`);
  }

  const ok = checks.every((check) => check.ok);
  logger.log(`\n[migrate:sqlite] 对账项：${checks.length}，通过：${checks.filter((c) => c.ok).length}，失败：${checks.filter((c) => !c.ok).length}`);
  for (const check of checks) {
    logger.log(`  ${check.ok ? 'OK  ' : 'FAIL'} ${check.name}${check.ok || !check.detail ? '' : ` | ${check.detail}`}`);
  }
  return { ok, checks };
}

async function connectTarget() {
  try {
    return await mysql.createConnection({
      ...baseConfig,
      database: databaseName,
      charset: 'utf8mb4',
      timezone: process.env.DB_TIMEZONE || '+00:00',
      dateStrings: true,
    });
  } catch (e) {
    if (e.code === 'ER_BAD_DB_ERROR') {
      throw new Error(`目标数据库 ${databaseName} 不存在，请先执行 npm run db:migrate`);
    }
    throw e;
  }
}

async function verifyMigration({ sqlite, logger = console } = {}) {
  const { source, warnings } = readSource(sqlite);
  reportSource(source, logger);
  logger.log(`[migrate:sqlite] 只读对账目标库：${databaseName}`);
  const connection = await connectTarget();
  try {
    const result = await verifyData(connection, source, warnings, logger);
    if (warnings.length) printWarnings(warnings, logger);
    return result;
  } finally {
    await connection.end();
  }
}

async function migrateFromSqlite({ sqlite, force = false, dryRun = false, logger = console } = {}) {
  const { source, warnings } = readSource(sqlite);
  reportSource(source, logger);

  if (dryRun) {
    for (const table of TABLES) {
      for (const row of source.get(table.name)) table.map(row, warnings);
    }
    printWarnings(warnings, logger);
    logger.log('[migrate:sqlite] --dry-run 完成：未连接目标库、未写入任何数据');
    return { dryRun: true, ok: true, warnings };
  }

  await ensureDatabase();
  await runMigrations({ logger: { log: () => {} } });

  const connection = await mysql.createConnection({
    ...baseConfig,
    database: databaseName,
    charset: 'utf8mb4',
    timezone: process.env.DB_TIMEZONE || '+00:00',
    dateStrings: true,
  });

  try {
    await connection.query('SET FOREIGN_KEY_CHECKS = 0');

    const occupied = [];
    for (const table of TABLES) {
      const [rows] = await connection.query(`SELECT COUNT(*) AS n FROM ${quote(table.name)}`);
      if (rows[0].n > 0) occupied.push(`${table.name}(${rows[0].n})`);
    }
    if (occupied.length && !force) {
      throw new Error(
        `目标库 ${databaseName} 非空：${occupied.join('、')}。` +
          '请先执行 npm run db:reset -- --yes 清空，或确认覆盖后使用 --force。'
      );
    }
    if (occupied.length && force) {
      logger.log(`[migrate:sqlite] --force 覆盖：清空 ${occupied.length} 张非空表`);
      for (const table of [...TABLES].reverse()) {
        await connection.query(`DELETE FROM ${quote(table.name)}`);
      }
    }

    const report = [];
    for (const table of TABLES) {
      const rows = source.get(table.name).map((row) => table.map(row, warnings));
      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const chunk = rows.slice(offset, offset + BATCH_SIZE);
        if (!chunk.length) continue;
        const columns = table.columns.map(quote).join(', ');
        await connection.query(`INSERT INTO ${quote(table.name)} (${columns}) VALUES ?`, [chunk]);
      }
      if (rows.length) {
        const maxId = table.columns.includes('id')
          ? Math.max(...rows.map((row) => Number(row[0]) || 0))
          : 0;
        if (maxId > 0) {
          await connection.query(`ALTER TABLE ${quote(table.name)} AUTO_INCREMENT = ${maxId + 1}`);
        }
      }
      report.push({ table: table.name, source: rows.length });
    }

    await connection.query('SET FOREIGN_KEY_CHECKS = 1');

    const result = await verifyData(connection, source, warnings, logger);
    if (warnings.length) printWarnings(warnings, logger);
    if (!result.ok) {
      throw new Error('迁移对账未通过，请按 FAIL 项人工处理后重新迁移');
    }
    logger.log('[migrate:sqlite] 迁移完成');
    return { dryRun: false, ok: true, report, checks: result.checks, warnings };
  } finally {
    await connection.end();
  }
}

function printWarnings(warnings, logger = console) {
  // 导入映射与对账会各算一次金额，去重后输出，避免同一条告警刷两遍
  const unique = [...new Set(warnings)];
  if (!unique.length) {
    logger.log('[migrate:sqlite] 无转换告警');
    return;
  }
  logger.log(`\n[migrate:sqlite] 转换告警（${unique.length} 条，需业务确认）：`);
  for (const warning of unique) logger.log(`  - ${warning}`);
}

function validateOptions(options) {
  if (options.verify && (options.force || options.dryRun)) {
    throw new Error('--verify 是只读对账，不能与 --force / --dry-run 组合');
  }
  return options;
}

async function main() {
  const options = validateOptions(parseArgs(process.argv.slice(2)));

  if (options.verify) {
    const result = await verifyMigration({ sqlite: options.sqlite });
    return result.ok ? 0 : 1;
  }

  await migrateFromSqlite({ sqlite: options.sqlite, force: options.force, dryRun: options.dryRun });
  return 0;
}

module.exports = {
  parseArgs,
  validateOptions,
  readSource,
  verifyData,
  verifyMigration,
  migrateFromSqlite,
  TABLES,
  MONEY_RULES,
};

if (require.main === module) {
  main()
    .then((code) => process.exit(code || 0))
    .catch((error) => {
      console.error(`[migrate:sqlite] 失败：${error.message || error}`);
      process.exit(1);
    });
}
