const bcrypt = require('bcryptjs');
const db = require('./db');
const { addDays, shanghaiToday } = require('./services/boarding');

const CALENDAR_DAYS = 60;

const seedUsers = [
  { username: 'admin', email: 'admin@shop.local', password: 'admin123', role: 'admin' },
  { username: 'demo', email: 'demo@shop.local', password: 'demo123', role: 'user' },
  { username: 'staff', email: 'staff@shop.local', password: 'staff123', role: 'staff' },
];

const seedCategories = [
  ['犬主粮', 'dog-food'],
  ['犬零食', 'dog-treats'],
  ['犬玩具', 'dog-toys'],
  ['犬清洁', 'dog-cleaning'],
  ['犬牵引', 'dog-leash'],
  ['犬保健', 'dog-health'],
  ['猫主粮', 'cat-food'],
  ['猫零食', 'cat-treats'],
  ['猫玩具', 'cat-toys'],
  ['猫清洁', 'cat-cleaning'],
  ['猫牵引', 'cat-leash'],
  ['猫保健', 'cat-health'],
];

const seedProducts = [
  { name: '皇家小型犬成犬粮 2kg', desc: '小型犬成犬全价粮，呵护肠胃与毛发', price: 189, stock: 60, cat: 'dog-food', species: 'dog', stage: 'adult', brand: '皇家', shelfLife: 540 },
  { name: '冠能幼犬奶糕 1.5kg', desc: '幼犬离乳期过渡粮，添加益生元', price: 129, stock: 40, cat: 'dog-food', species: 'dog', stage: 'puppy', brand: '冠能', shelfLife: 540 },
  { name: '鸡肉干磨牙零食 200g', desc: '纯鸡胸肉低温烘焙，耐嚼洁齿', price: 39.9, stock: 120, cat: 'dog-treats', species: 'dog', stage: 'adult', brand: '麦富迪', shelfLife: 365 },
  { name: '幼犬奶酪粒训练零食 100g', desc: '小颗粒低盐，训练奖励适用', price: 25.5, stock: 80, cat: 'dog-treats', species: 'dog', stage: 'puppy', brand: '麦富迪', shelfLife: 270 },
  { name: '耐咬橡胶发声球', desc: '天然橡胶耐咬，内置发声器', price: 29, stock: 90, cat: 'dog-toys', species: 'dog', stage: 'all', brand: '憨憨乐园', shelfLife: null },
  { name: '漏食慢食益智盘', desc: '减缓进食速度，缓解分离焦虑', price: 59, stock: 50, cat: 'dog-toys', species: 'dog', stage: 'all', brand: '憨憨乐园', shelfLife: null },
  { name: '宠物专用温和香波 500ml', desc: '低敏配方，犬猫通用', price: 45, stock: 70, cat: 'dog-cleaning', species: 'dog', stage: 'all', brand: '小宠', shelfLife: 730 },
  { name: '犬用洁耳液 120ml', desc: '温和清洁耳道，减少异味', price: 36, stock: 60, cat: 'dog-cleaning', species: 'dog', stage: 'all', brand: '小宠', shelfLife: 730 },
  { name: '尼龙反光牵引绳', desc: '夜间反光，握感舒适', price: 49, stock: 100, cat: 'dog-leash', species: 'dog', stage: 'all', brand: '拓派', shelfLife: null },
  { name: '胸背式防爆冲牵引套装', desc: '受力分散，减少拉扯', price: 89, stock: 45, cat: 'dog-leash', species: 'dog', stage: 'all', brand: '拓派', shelfLife: null },
  { name: '犬用关节营养片 90 片', desc: '添加软骨素，适合老年犬', price: 79, stock: 55, cat: 'dog-health', species: 'dog', stage: 'senior', brand: '卫仕', shelfLife: 730 },
  { name: '犬用复合维生素 60 片', desc: '补充日常所需维生素与微量元素', price: 69, stock: 65, cat: 'dog-health', species: 'dog', stage: 'adult', brand: '卫仕', shelfLife: 730 },
  { name: '渴望六种鱼猫粮 1.8kg', desc: '高蛋白无谷配方，六种深海鱼', price: 289, stock: 30, cat: 'cat-food', species: 'cat', stage: 'adult', brand: '渴望', shelfLife: 540 },
  { name: '皇家幼猫奶糕 1kg', desc: '幼猫离乳期营养粮，易消化', price: 139, stock: 35, cat: 'cat-food', species: 'cat', stage: 'puppy', brand: '皇家', shelfLife: 540 },
  { name: '猫条 30 支装', desc: '金枪鱼口味，补水互动零食', price: 45, stock: 150, cat: 'cat-treats', species: 'cat', stage: 'adult', brand: '希宝', shelfLife: 365 },
  { name: '冻干鸡肉粒 150g', desc: '整块鸡胸冻干，高蛋白低脂肪', price: 55, stock: 90, cat: 'cat-treats', species: 'cat', stage: 'all', brand: '麦富迪', shelfLife: 540 },
  { name: '逗猫棒羽毛套装', desc: '可替换头，激发捕猎天性', price: 19.9, stock: 200, cat: 'cat-toys', species: 'cat', stage: 'all', brand: '憨憨乐园', shelfLife: null },
  { name: '猫抓板瓦楞纸窝', desc: '耐磨瓦楞纸，可躺可抓', price: 39, stock: 80, cat: 'cat-toys', species: 'cat', stage: 'all', brand: '憨憨乐园', shelfLife: null },
  { name: '豆腐猫砂 6L', desc: '植物豆腐砂，可冲厕低粉尘', price: 32, stock: 180, cat: 'cat-cleaning', species: 'cat', stage: 'all', brand: '洁客', shelfLife: 730 },
  { name: '猫用免洗香波 200ml', desc: '免水洗，适合怕水猫咪', price: 42, stock: 70, cat: 'cat-cleaning', species: 'cat', stage: 'all', brand: '小宠', shelfLife: 730 },
  { name: '猫用胸背牵引绳', desc: '轻量胸背，防挣脱设计', price: 45, stock: 60, cat: 'cat-leash', species: 'cat', stage: 'all', brand: '拓派', shelfLife: null },
  { name: '便携猫包外出背包', desc: '透气大空间，可上飞机客舱', price: 129, stock: 35, cat: 'cat-leash', species: 'cat', stage: 'all', brand: '拓派', shelfLife: null },
  { name: '猫用化毛膏 120g', desc: '帮助排出毛球，改善食欲', price: 49, stock: 75, cat: 'cat-health', species: 'cat', stage: 'adult', brand: '卫仕', shelfLife: 540 },
  { name: '猫用赖氨酸营养膏 100g', desc: '补充赖氨酸，呵护呼吸道', price: 59, stock: 50, cat: 'cat-health', species: 'cat', stage: 'all', brand: '卫仕', shelfLife: 540 },
];

const seedStores = [
  {
    name: '爪爪寄养·静安店',
    address: '上海市静安区南京西路 1266 号 3F',
    phone: '021-6000-1001',
    businessHours: '09:00-21:00',
    description: '商场内门店，恒温猫舍与犬舍分区，每日视频反馈。',
    imageUrl: 'https://picsum.photos/seed/petstore-jingan/800/500',
    rooms: [
      { name: '猫咪标准间', species: 'cat', capacity: 1, priceCents: 9800, rooms: 3, area: 2.5, facilities: '恒温空调,独立猫砂盆,每日铲屎,监控' },
      { name: '猫咪豪华间', species: 'cat', capacity: 1, priceCents: 16800, rooms: 2, area: 4, facilities: '落地窗,猫爬架,单独通风,监控' },
      { name: '犬用标准间', species: 'dog', capacity: 1, priceCents: 12800, rooms: 3, area: 4, facilities: '独立犬舍,每日遛弯 2 次,监控' },
    ],
  },
  {
    name: '爪爪寄养·浦东店',
    address: '上海市浦东新区世纪大道 8 号 B1',
    phone: '021-6000-1002',
    businessHours: '08:30-20:30',
    description: '近世纪公园，带户外活动场地，适合中大型犬。',
    imageUrl: 'https://picsum.photos/seed/petstore-pudong/800/500',
    rooms: [
      { name: '猫咪标准间', species: 'cat', capacity: 1, priceCents: 10800, rooms: 3, area: 2.5, facilities: '恒温空调,独立猫砂盆,每日铲屎,监控' },
      { name: '猫咪豪华间', species: 'cat', capacity: 1, priceCents: 17800, rooms: 2, area: 4, facilities: '落地窗,猫爬架,单独通风,监控' },
      { name: '犬用标准间', species: 'dog', capacity: 1, priceCents: 13800, rooms: 3, area: 4, facilities: '独立犬舍,户外活动场,每日遛弯 2 次,监控' },
    ],
  },
];

// 周五、周六晚按 1.2 倍计价，用于演示节假日调价
function isWeekendNight(date) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 5 || weekday === 6;
}

function seedBoarding() {
  const insertStore = db.prepare(
    'INSERT INTO stores (name, address, phone, business_hours, description, image_url) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertRoomType = db.prepare(
    `INSERT INTO boarding_room_types
       (store_id, name, description, pet_species, capacity, daily_price_cents, area_sqm, facilities, image_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let newRoomTypes = 0;
  let newCages = 0;
  const countCages = db.prepare('SELECT COUNT(*) AS n FROM boarding_cages WHERE room_type_id = ?');
  const insertCage = db.prepare(
    "INSERT INTO boarding_cages (room_type_id, code, name, status) VALUES (?, ?, ?, 'active')"
  );
  const createStores = db.transaction(() => {
    for (const store of seedStores) {
      if (db.prepare('SELECT id FROM stores WHERE name = ?').get(store.name)) continue;
      const storeId = insertStore.run(
        store.name,
        store.address,
        store.phone,
        store.businessHours,
        store.description,
        store.imageUrl
      ).lastInsertRowid;
      for (const room of store.rooms) {
        const roomTypeId = insertRoomType.run(
          storeId,
          room.name,
          `${store.name} ${room.name}，最多可住 ${room.capacity} 只宠物。`,
          room.species,
          room.capacity,
          room.priceCents,
          room.area,
          room.facilities,
          `https://picsum.photos/seed/room-${encodeURIComponent(room.name)}/600/400`
        ).lastInsertRowid;
        newRoomTypes += 1;
        // 笼位在房型创建事务内生成，保证与种子定义一致
        for (let index = 1; index <= room.rooms; index += 1) {
          const code = String(index).padStart(2, '0');
          insertCage.run(roomTypeId, code, code);
          newCages += 1;
        }
      }
    }
  });
  createStores();
  if (newRoomTypes) console.log(`Seeded 2 stores and ${newRoomTypes} pet boarding room types`);

  // 旧库一次性补笼位：仅在迁移标记不存在时补种子房型的空笼位；
  // 之后管理员把笼位删空，重启也不会再补（N-04）
  const CAGES_SEEDED_KEY = 'boarding_cages_seeded_v1';
  const cagesSeeded = db.prepare('SELECT value FROM seed_meta WHERE key = ?').get(CAGES_SEEDED_KEY);
  if (!cagesSeeded) {
    const seededCageCounts = new Map();
    for (const store of seedStores) {
      for (const room of store.rooms) seededCageCounts.set(`${store.name}|${room.name}`, room.rooms);
    }
    const backfillCages = db.transaction(() => {
      const roomTypes = db
        .prepare(
          `SELECT rt.id, rt.name, s.name AS store_name
           FROM boarding_room_types rt JOIN stores s ON s.id = rt.store_id`
        )
        .all();
      for (const roomType of roomTypes) {
        const target = seededCageCounts.get(`${roomType.store_name}|${roomType.name}`);
        if (!target) continue;
        if (countCages.get(roomType.id).n > 0) continue;
        for (let index = 1; index <= target; index += 1) {
          const code = String(index).padStart(2, '0');
          insertCage.run(roomType.id, code, code);
          newCages += 1;
        }
      }
      db.prepare("INSERT OR REPLACE INTO seed_meta (key, value) VALUES (?, 'done')").run(
        CAGES_SEEDED_KEY
      );
    });
    backfillCages();
  }
  if (newCages) console.log(`Seeded ${newCages} boarding cages`);

  // 店员归属门店（切片 3 门店数据范围），已有归属不覆盖
  const firstStore = db.prepare('SELECT id FROM stores ORDER BY id LIMIT 1').get();
  if (firstStore) {
    const info = db
      .prepare("UPDATE users SET store_id = ? WHERE role = 'staff' AND store_id IS NULL")
      .run(firstStore.id);
    if (info.changes) console.log(`Assigned ${info.changes} staff account(s) to store #${firstStore.id}`);
  }

  // 房态日历：仅对「种子创建的房型」且完全没有房态记录时开放「今天 ~ 今天 +59 天」，
  // 总数取该房型真实可用笼位数。后台新建房型（含 openDays=0）不会被重启重新打开（A-03/切片 2 §10）
  const today = shanghaiToday();
  const upsertInventory = db.prepare(
    `INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(room_type_id, stay_date) DO NOTHING`
  );
  const seededRoomKeys = new Set();
  for (const store of seedStores) {
    for (const room of store.rooms) seededRoomKeys.add(`${store.name}|${room.name}`);
  }
  const roomTypes = db
    .prepare(
      `SELECT rt.id, rt.name, rt.daily_price_cents, s.name AS store_name
       FROM boarding_room_types rt JOIN stores s ON s.id = rt.store_id`
    )
    .all();
  const countInventory = db.prepare('SELECT COUNT(*) AS n FROM boarding_inventory WHERE room_type_id = ?');
  const countActiveCages = db.prepare(
    "SELECT COUNT(*) AS n FROM boarding_cages WHERE room_type_id = ? AND status = 'active'"
  );
  let openedDays = 0;
  const openCalendar = db.transaction(() => {
    for (const roomType of roomTypes) {
      if (!seededRoomKeys.has(`${roomType.store_name}|${roomType.name}`)) continue;
      if (countInventory.get(roomType.id).n > 0) continue;
      const total = countActiveCages.get(roomType.id).n;
      if (total < 1) continue;
      for (let offset = 0; offset < CALENDAR_DAYS; offset += 1) {
        const date = addDays(today, offset);
        const priceCents = isWeekendNight(date)
          ? Math.round(roomType.daily_price_cents * 1.2)
          : roomType.daily_price_cents;
        if (upsertInventory.run(roomType.id, date, total, total, priceCents).changes) openedDays += 1;
      }
    }
  });
  openCalendar();
  if (openedDays) console.log(`Opened ${openedDays} boarding calendar days (next ${CALENDAR_DAYS} days)`);
}

function seed() {
  const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (userCount === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)'
    );
    for (const user of seedUsers) {
      insertUser.run(user.username, user.email, bcrypt.hashSync(user.password, 10), user.role);
    }
    console.log('Seeded users: admin/admin123, demo/demo123, staff/staff123');
  }

  const categoryCount = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (categoryCount === 0) {
    const insertCategory = db.prepare('INSERT INTO categories (name, slug) VALUES (?, ?)');
    for (const [name, slug] of seedCategories) {
      insertCategory.run(name, slug);
    }
    console.log(`Seeded ${seedCategories.length} pet categories`);
  }

  const productCount = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  if (productCount === 0) {
    const categoryIds = {};
    for (const row of db.prepare('SELECT id, slug FROM categories').all()) {
      categoryIds[row.slug] = row.id;
    }
    const insertProduct = db.prepare(
      `INSERT INTO products
         (name, description, price, stock, image_url, category_id, species, stage, brand, shelf_life_days, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'on_sale')`
    );
    let inserted = 0;
    for (const product of seedProducts) {
      const categoryId = categoryIds[product.cat];
      if (!categoryId) continue;
      insertProduct.run(
        product.name,
        product.desc,
        product.price,
        product.stock,
        `https://picsum.photos/seed/shop${product.cat}${encodeURIComponent(product.name)}/600/400`,
        categoryId,
        product.species,
        product.stage,
        product.brand,
        product.shelfLife
      );
      inserted += 1;
    }
    console.log(`Seeded ${inserted} pet products`);
  }

  seedBoarding();
}

module.exports = seed;
