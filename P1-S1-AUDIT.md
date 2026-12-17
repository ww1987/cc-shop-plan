# P1 · S1 代码审计报告（MySQL 8 迁移 + 金额整数分）

- 审计日期：2026-12-16
- 审计对象：P1 切片 1（MySQL 8 迁移、契约 v2 金额整数分）
- 审计基线：`test/p1-s1` @ `98bdae8`（后端 `p1/s1-mysql-cents` @ `1289d2c`、前端 `p1/s1-cents-fe` @ `b5b1db6`；基线 `05fb0a6`）
- 审计依据：`api-contract-v2.html`（金额整数分与 MySQL 迁移基线）、`next-stage-requirements.html`、`README.md`、`test-report/p1-s1-report.md`
- 审计方式：DDL 逐表核对、方言替换全量检索、事务连接归属静态验证、金额链路与快照一致性推演、CI 配置核验
- 边界说明：本轮未重跑 `npm test` / 前端构建 / 联调脚本（测试工程师负责）；测试报告的 30/30、32/32、9/9 结论未独立复跑，仅作为参考，不替代代码审查。

## 1. 结论摘要

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 未发现数据损坏、越权、金额错算或不可启动问题 |
| 重要 | 1 | 迁移脚本 `--verify` 只解析不使用，且与 `--force` 组合会清表（S1-D1） |
| 一般 | 13 | 12 项自查（M-01~M-12）+ S1-D3；S1-D2 已并入 M-12 |

**放行建议：功能联调与演示环境可放行；正式生产数据迁移前需先修 S1-D1（或摘除 `--verify` 文档），并补齐迁移失败恢复与对账增强项。** 详见第 9 节。

## 2. 结构迁移审计（16 表 DDL）

核验结果（[001_init.sql](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql)）：

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 表数量 | 16 张（业务 15 + `seed_meta`），另由执行器建 `schema_migrations` | 全文 `CREATE TABLE` 共 16 处 |
| 主键/外键类型一致 | 均为 `BIGINT UNSIGNED`，外键 25 个，级联语义与旧 SQLite 行为对齐（ cages/bookings 侧 `SET NULL`、子表 `CASCADE`） | 例：[001_init.sql:247-251](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L247-L251) |
| CHECK 约束 | 14 条，覆盖角色/状态/物种/性别/库存关系/入住晚数；MySQL 8.0.16+ 真实生效 | [001_init.sql:171-173](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L171-L173)、[:252](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L252) |
| 生成列替代部分唯一索引 | `active_item_flag` 用 `CASE WHEN status IN ('applied','approved','refunded') THEN 1 ELSE NULL` + `UNIQUE(order_item_id, active_item_flag)`，利用 MySQL 唯一索引对 NULL 不去重的特性等价实现“同一订单行仅一条活跃售后” | [001_init.sql:311-316](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L311-L316) |
| 逐晚笼位唯一 | `UNIQUE(cage_id, stay_date)`，BR-11 的数据库兜底在 MySQL 下仍然成立 | [001_init.sql:281](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L281) |
| 大小写敏感标识 | `username`/`email`/`slug`/各类单号使用 `utf8mb4_0900_as_cs`，与旧库唯一性语义一致 | [001_init.sql:26-27](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L26-L27) |
| 时间口径 | 统一 `DATETIME` + `DEFAULT (UTC_TIMESTAMP())`，会话时区固定 `+00:00` | [db.js:8-11](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L8-L11) |

存在的类型/约束问题：

- `order_items.unit_price_cents BIGINT NOT NULL` 有符号，其余 13 个金额列均为 `BIGINT UNSIGNED`（S1-D2）。同时缺少 `unit_price_cents >= 0`、`quantity > 0` 的 CHECK；`products.stock` 也无数值下界约束。接口层已校验非负，当前无功能影响，但数据库层不再具备“负金额不可能”的硬保证。[001_init.sql:102-103](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L102-L103)
- `after_sales.active_item_flag` 是 STORED 生成列，`SELECT *` 会带出该列；所有对外序列化均已剥离（[afterSale.js:44-56](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L44-L56)），未发现泄漏。

## 3. 事务与连接归属审计

- 封装：[db.js:63-80](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L63-L80) `withTransaction` 固定 `getConnection → beginTransaction → fn(tx) → commit/rollback → release`，`tx` 是绑定该连接的执行器；池级 `all/get/run` 仅供事务外使用。
- 静态全量核验：`src/` 下 **28 处** `withTransaction`，逐一做括号区间扫描，**没有**在事务体内直接调用 `db.get/db.all/db.run`（会换连接、破坏原子性）的情况。
- 服务层以 `tx = db` 默认参数贯通，路由在事务内显式传入 `tx`：`insertCageAssignment`、`extendCageAssignment`、`releaseCageAssignments`、`syncInventoryForCageDelta`、`expirePendingBookings(tx)`、`findActiveAfterSale(item.id, tx)`、`getAfterSaleOr404(id, tx)`、`findOrder/restoreStock` 等均正确传递（[staffBoarding.js:335-345](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L335-L345)、[boarding.js:231-266](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L231-L266)）。
- 事务内没有调用会读池的序列化函数；`serializeBooking` / `serializeDetail` 等均在提交后调用，避免读到未提交快照。
- 并发正确性不再依赖“单进程同步驱动”，而是依赖数据库原语 + 条件更新，方向正确：
  - 房态：`UPDATE ... SET available_count = available_count - 1 WHERE ... AND available_count >= 1` + `affectedRows` 判定（[boarding.js:250-260](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L250-L260)）；
  - 库存：`WHERE stock >= ?`；
  - 状态机：`UPDATE ... WHERE id = ? AND status = ?`，`affectedRows = 0` 统一 409（[staffBoarding.js:63-70](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L63-L70)）；
  - 笼位：逐晚唯一索引兜底，冲突映射 409。
- 异常归一：[db.js:17-25](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L17-L25) 把 `ER_DUP_ENTRY` 归一为 `DB_DUPLICATE` 并保留索引名，`isDuplicate` 之后按索引名区分“单号重试”与“活跃售后冲突”，逻辑正确（MySQL 8.0.19+ 的 `for key 'table.index'` 前缀不影响 `includes` 判断）。

## 4. 金额整数分审计

- **出参**：接口响应中的金额全部来自 `*_cents` 列，未发现序列化层再做元/分换算；`toYuan` 仅用于错误文案（[boarding.js:76](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L76)）。14 个金额列均为整数类型。
- **入参**：与契约 v2 §2「请求中的金额保持元、最多两位小数」一致：商品价格、房型日价、房态价格走 `normalizePriceCents`（[admin.js:30-46](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L30-L46)），售后审批 `refundAmount` 为元（[admin.js:1061-1068](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1061-L1068)），尾款 `amount` 为元。
- **四舍五入**：`Math.round(price * 100)` 且先做两位小数校验，避免“静默舍入”（1.001 → 400，而不是 100 分）；定金 `Math.round(roomTotalCents * 0.3)`、退款 `Math.round(depositCents * rate)`、周末价 `Math.round(daily_price_cents * 1.2)` 均为整数分运算，无浮点残差传播。
- **快照一致性**：
  - 下单：一次读取 `p.price_cents`，同一值同时写入 `orders.total_cents` 与 `order_items.unit_price_cents`，事务内不会被改价打断（[orders.js:65-90](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L65-L90)）。
  - 寄养：逐晚价格写入 `nightly_price_snapshot` 并汇总 `room_total_cents`，超期单价优先取快照末晚价（[boarding.js:380-389](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L380-L389)）。
  - 售后：`item_amount_cents = unit_price_cents × quantity` 取自订单行快照，不读当前商品价（[afterSales.js:88-105](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L88-L105)），审批上限也用该快照，退款不会超过实付。
- **展示**：前端统一 `formatCents`（108 处），手工换算仅出现在“元输入框 ↔ 分展示”的双向边界，且均带 `toFixed(2)`/`Math.round`；未发现把分当元直接渲染的残留。

## 5. 种子幂等审计

- 用户/类目/商品以 `COUNT(*) = 0` 守卫；门店按名称判存；笼位在“门店创建事务”内生成；旧库补笼位用 `seed_meta` 标记 `boarding_cages_seeded_v1` 且 `ON DUPLICATE KEY UPDATE`（[seed.js:137-170](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L137-L170)）；房态只在“种子房型且完全无记录”时开放 60 天，`INSERT ... ON DUPLICATE KEY UPDATE id = id` 兜底（[seed.js:190-222](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L190-L222)）。
- 与 P0 的 N-04 修复一致：管理员删空笼位后重启不会再补；后台新建房型不会被重新开放。
- 残留风险见 M-09（用户/类目/商品非事务，半失败后 `COUNT>0` 会跳过补齐）。

## 6. CI 的 MySQL service 审计

- [ci.yml:15-45](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L15-L45)：`mysql:8.0` + `mysqladmin ping` 健康检查（10 次重试）+ root/root，Node 20；先 `npm run db:migrate`、`npm run db:seed` 验证迁移与种子可执行，再 `npm test`；前端 job 跑 `npm ci && npm run build`。
- 测试隔离有效：[env.js:1-30](file:///workspace/cc-shop-plan-cubog4ex/server/test/helpers/env.js#L1-L30) 为每个测试文件派生 `cc_shop_test_<pid>_<rand>` 独立 schema，`before` 建库+迁移+种子，`after` 关闭池并删库；并行文件互不干扰，也不写 `cc_shop`。
- 与实现一致：`mysql:8.0` 满足 DDL 所需的 8.0.13+（表达式默认值）与 8.0.16+（CHECK 生效），README 声明 8.0.30+，无版本冲突。
- 缺口：CI 未覆盖 `migrate:sqlite`（需要源库与 Node 22.5+，属可接受的有意取舍）；CI 只跑构建、没有前端用例（沿用 P0 结论）。

## 7. 缺陷定级

### 7.1 测试报告 3 个缺陷的复核

| 编号 | 复核结论 | 定级 | 依据与影响 |
| --- | --- | --- | --- |
| S1-D1 `--verify` 只解析未使用 | 属实 | **重要（P2）** | [migrate-sqlite-to-mysql.js:32](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L32) 只赋值，全文无二次引用；`--dry-run` 在 [307](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L307) 提前返回，`--verify` 则继续走完整导入。单独执行会在“目标表非空”处失败（安全），但与 `--force` 组合会先 `DELETE` 16 张表再导入，与“校验”语义完全相反（[:331-342](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L331-L342)）。对账能力实际只存在于每次迁移末尾，无法对已迁移库做只读复核。 |
| S1-D2 `order_items.unit_price_cents` 有符号 | 属实 | 一般（P3） | [001_init.sql:102](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L102) 缺 `UNSIGNED`；接口层与迁移转换都保证非负，当前无功能影响，但类型口径与其余 13 列不一致，数据库层少一道防线。 |
| S1-D3 页脚仍写 SQLite | 属实 | 一般（P3） | [App.vue:115](file:///workspace/cc-shop-plan-cubog4ex/client/src/App.vue#L115) 仍为“Vue 3 · Express · SQLite”；对外演示与技术口径不一致，改动成本 1 行。 |

### 7.2 本轮自查新增

| 编号 | 级别 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- | --- |
| M-01 | 一般 | [migrate.js:31-45](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L31-L45)、[001_init.sql:9](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L9) | `001_init.sql` 的 16 条 `CREATE TABLE` 无 `IF NOT EXISTS`，而 MySQL DDL 自动提交；迁移中途失败时已建表不会回滚，版本号未记录，重跑必然在“表已存在”处再次失败 | 迁移失败后无法原地重试，只能 `db:reset` 删库重来（空库场景无数据损失，但需要运维知晓）；README 未写该恢复步骤 | README 增加“迁移半失败 → `npm run db:reset` 后重跑”的恢复条目；或把 001 改为幂等 DDL / 在版本记录前先做存在性探测 |
| M-02 | 一般 | [migrate-sqlite-to-mysql.js:366-390](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L366-L390) | 对账仅覆盖“16 表行数 + `orders.total_cents` 合计” | 订单行、售后、寄养金额、房态价格、负值/孤儿外键没有内置校验；本次靠外部脚本 9/9 补足，未固化为能力 | 把外部逐行金额对账、`after_sales`/`boarding_*` 合计、孤儿行检查并入脚本，输出 FAIL 即非零退出 |
| M-03 | 一般 | [cart.js:69-76](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/cart.js#L69-L76) | 加购走“先查再插”，新商品并发插入触发 `ER_DUP_ENTRY` 时未捕获 | MySQL 多连接后这是新增的可达路径（双击/多标签），用户看到 500；重试可恢复，无数据损坏 | 捕获 `db.isDuplicate` 后转为 `UPDATE quantity = quantity + ?`，或直接 `INSERT ... ON DUPLICATE KEY UPDATE` |
| M-04 | 一般 | [orders.js:65-90](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L65-L90)、[db.js:63-80](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L63-L80) | 购物车读取无 `ORDER BY`；`withTransaction` 不重试 `ER_LOCK_DEADLOCK` | 多商品订单按不同顺序加锁时可能死锁，返回 500（SQLite 串行化下不存在） | 查询加 `ORDER BY p.id` 固定加锁顺序；`withTransaction` 对 1213/1205 做有限次退避重试 |
| M-05 | 一般 | [db-config.js:46-62](file:///workspace/cc-shop-plan-cubog4ex/server/src/db-config.js#L46-L62)、[db-cli.js:14-18](file:///workspace/cc-shop-plan-cubog4ex/server/src/db-cli.js#L14-L18) | `db:reset` 无确认直接 `DROP DATABASE`；库名以模板字符串直接拼接 | `DB_NAME` 配错（如指向生产库）即误删；库名来自环境变量，注入面有限但无转义 | 删除前打印目标库并要求 `--yes`；库名校验 `^[A-Za-z0-9_]+$` |
| M-06 | 一般 | [db.js:8-11](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L8-L11)、[db-config.js:28](file:///workspace/cc-shop-plan-cubog4ex/server/src/db-config.js#L28) | `DB_TIMEZONE` 可配置，但连接事件里硬编码 `SET time_zone = '+00:00'` | 配置成非 UTC 时，驱动侧与会话侧口径不一致，排障困难 | 二者取同一来源，或删除该配置项并在文档固定 UTC |
| M-07 | 一般 | [README.md:78](file:///workspace/cc-shop-plan-cubog4ex/README.md#L78) | `npm test` 未写明“需先有可用 MySQL（`npm run db:up`）及建库权限” | 新环境直接 `npm test` 报 `ECONNREFUSED`/`Access denied`，容易误判为测试失败 | 在测试小节补前置条件与常见错误说明 |
| M-08 | 一般 | [staffBoarding.js:365-371](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L365-L371) | 尾款入参 `amount`（元）用 `Math.round(x*100)`，未校验两位小数 | 179.205 会被静默舍入为 17921 分，与商品价格/退款金额“超过两位小数即 400”的口径不一致（前端有 `precision=2`，接口直调仍可触发） | 复用 `normalizePriceCents` 的小数位校验 |
| M-09 | 一般 | [seed.js:225-277](file:///workspace/cc-shop-plan-cubog4ex/server/src/seed.js#L225-L277) | 用户/类目/商品的播种不在事务内，且以 `COUNT(*)=0` 判空 | 中途失败会留下半套数据，下次启动因 `COUNT>0` 跳过，缺失项永久不再补（与 P0 行为一致，但 MySQL 连接中断概率更高） | 三类播种各包一层 `withTransaction` |
| M-10 | 一般 | [orders.js:27-39](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L27-L39)、[afterSale.js:94-105](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L94-L105) | `order_no` 用服务器本地时间生成，`after_sale_no` 用固定 +8 时区 | 同一系统内单号时间口径不一致；仅影响单号可读性，不影响数据 | 统一按 Asia/Shanghai 或统一 UTC 生成 |
| M-11 | 一般 | [boarding.js:416-424](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/boarding.js#L416-L424) 等读路径 | 列表/详情/支付等读接口每次调用 `expirePendingBookings()`，会开启写事务 | 高并发读会额外占用连接并产生行锁竞争（池上限 10） | 加轻量前置判断（先 `SELECT 1 ... LIMIT 1`）或改为定时任务 |
| M-12 | 一般 | [001_init.sql:102-103](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L102-L103)、[001_init.sql:54](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/001_init.sql#L54) | `quantity`、`unit_price_cents`、`stock` 缺少非负/正整数 CHECK | 仅靠接口校验，脚本/迁移/直连写库时数据库不再拦截 | 统一 `BIGINT UNSIGNED` 并补 `CHECK (quantity > 0)`、`CHECK (stock >= 0)` |

## 8. 既有功能回归风险

按“迁移引入的真实差异”排列，均已代码核对：

1. **并发语义从“进程内串行”变为“真并发”**：新增可达路径为 M-03（加购 500）与 M-04（潜在死锁 500）；业务不变量本身由条件更新与唯一索引守住，测试报告的“库存 1 并发 4 单 → 1 成功”与代码一致。
2. **严格模式**：MySQL 会拒绝超长/越界值。已核对 `weight_kg`（0.1–200）、`area_sqm`（≤1000）、`shelf_life_days`、各 `VARCHAR` 长度与接口上限一致，未发现“旧库能存、新库 500”的可达输入。
3. **排序规则**：`utf8mb4_0900_ai_ci` 让商品搜索变为大小写不敏感（与 SQLite `LIKE` 行为接近）；账号/单号用 `as_cs` 保持大小写敏感，唯一性与登录行为未变。
4. **时区**：全库 UTC + `dateStrings`，前端 `parseUtc` 明确按 UTC 解析后转本地（[datetime.js:5-23](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/datetime.js#L5-L23)），寄养“今天”仍按 Asia/Shanghai 计算，未发现 8 小时偏移。
5. **接口契约**：金额字段整体改名 `*_cents`，旧 v1 前端对接会放大 100 倍；契约 v2 已声明必须与 FE-01 同批上线，部署需成对发布。
6. **测试/开发门槛**：`npm test` 与本地启动都需要 MySQL（M-07）；`migrate:sqlite` 需 Node 22.5+ 或临时安装 `better-sqlite3`（README 已写明）。
7. **DDL 默认值**依赖 MySQL 8.0.13+、CHECK 生效依赖 8.0.16+；README/.env 声明 8.0.30+，CI `mysql:8.0` 满足。

## 9. 放行建议

- **可放行**：S1 的 MySQL 迁移、金额整数分、种子幂等、CI MySQL service 均按契约落地，未发现阻断项；事务连接归属、并发不变量、快照一致性三项核心要求通过审查。
- **正式生产数据迁移前必须处理**：
  1. S1-D1：实现只读 `--verify`（校验行数 + 金额合计 + 孤儿外键，不写库、不要求空库），或从脚本用法说明中删除该参数，并明确 `--force` 仅用于“确认覆盖”。
  2. M-01：在 README 补充“迁移半失败 → `npm run db:reset` 重来”的恢复步骤。
  3. M-02：把本次外部 9/9 对账固化为脚本内置检查，避免下次迁移只靠人工。
- **建议同批修复（成本低、影响面明确）**：M-03（加购并发 500）、M-04（固定加锁顺序 + 死锁重试）、S1-D2 + M-12（金额/数量列约束）、S1-D3（页脚）。
- **可排入后续**：M-05/M-06（运维安全与环境配置）、M-07/M-08/M-09/M-10/M-11（文档与体验）。

本轮仅审计，未修改任何业务代码、DDL、测试或 CI 配置。
