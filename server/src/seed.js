const bcrypt = require('bcryptjs');
const db = require('./db');

const seedProducts = [
  { name: '无线降噪耳机', desc: '主动降噪，40 小时续航', price: 699, stock: 50, cat: 'digital' },
  { name: '机械键盘 87 键', desc: '热插拔轴体，RGB 背光', price: 399, stock: 30, cat: 'digital' },
  { name: '27 英寸 4K 显示器', desc: 'IPS 面板，Type-C 65W 供电', price: 1899, stock: 20, cat: 'digital' },
  { name: '便携充电宝 20000mAh', desc: '双向快充，支持笔记本供电', price: 199, stock: 100, cat: 'digital' },
  { name: '纯棉基础款 T 恤', desc: '260g 重磅纯棉，多色可选', price: 99, stock: 200, cat: 'clothing' },
  { name: '休闲直筒牛仔裤', desc: '弹力面料，舒适耐穿', price: 259, stock: 80, cat: 'clothing' },
  { name: '轻薄羽绒服', desc: '90% 白鸭绒，可收纳设计', price: 599, stock: 40, cat: 'clothing' },
  { name: '全自动咖啡机', desc: '一键浓缩，奶泡系统', price: 2999, stock: 10, cat: 'home' },
  { name: '记忆棉人体工学椅', desc: '四向调节，久坐不累', price: 1299, stock: 15, cat: 'home' },
  { name: '北欧简约落地灯', desc: '暖光三档调节', price: 329, stock: 25, cat: 'home' },
  { name: '《深入理解计算机系统》', desc: '经典计算机系统教材', price: 139, stock: 60, cat: 'books' },
  { name: '《设计模式》', desc: 'GoF 经典著作', price: 89, stock: 45, cat: 'books' },
];

function seed() {
  const hasUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;
  if (!hasUsers) {
    const hash = (pwd) => bcrypt.hashSync(pwd, 10);
    db.prepare('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
      'admin',
      'admin@shop.local',
      hash('admin123'),
      'admin'
    );
    db.prepare('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
      'demo',
      'demo@shop.local',
      hash('demo123'),
      'user'
    );
    console.log('Seeded users: admin/admin123, demo/demo123');
  }

  const hasCategories = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n > 0;
  if (!hasCategories) {
    const insertCat = db.prepare('INSERT INTO categories (name, slug) VALUES (?, ?)');
    const categories = [
      ['数码电子', 'digital'],
      ['服饰鞋包', 'clothing'],
      ['家居生活', 'home'],
      ['图书文具', 'books'],
    ];
    const catIds = {};
    for (const [name, slug] of categories) {
      const info = insertCat.run(name, slug);
      catIds[slug] = info.lastInsertRowid;
    }
    const insertProduct = db.prepare(
      'INSERT INTO products (name, description, price, stock, image_url, category_id) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const p of seedProducts) {
      insertProduct.run(
        p.name,
        p.desc,
        p.price,
        p.stock,
        `https://picsum.photos/seed/shop${encodeURIComponent(p.cat)}${encodeURIComponent(p.name)}/600/400`,
        catIds[p.cat]
      );
    }
    console.log(`Seeded ${categories.length} categories and ${seedProducts.length} products`);
  }
}

module.exports = seed;
