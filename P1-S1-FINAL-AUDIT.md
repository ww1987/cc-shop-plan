# P1 · S1 终审报告（审计修复闭环核验）

- 终审日期：2026-12-16
- 终审基线：`test/p1-s1` @ `8fd72f1`（后端 `p1/s1-mysql-cents` @ `3c2e4e3`，前端 `p1/s1-cents-fe` @ `56ab4bf`；上一轮审计基线 `98bdae8`）
- 审计范围：仅核验上一轮「重要 1 项 + 推荐批次 7 项 + 迁移加固 3 项」是否闭环；不重复全量架构审计
- 审计方式：修复 diff 逐项对照、调用链复核、测试用例有效性阅读、CI 配置核验
- 边界说明：未重跑 `npm test` / 前端构建 / 浏览器联调（测试工程师负责）；测试报告结论仅作参考。

## 1. 结论摘要

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 无 |
| 重要 | 0 | 上一轮重要项已闭环 |
| 一般 | 4 | 均为低风险观察项，不阻塞放行 |

**放行结论：P1 · S1 可以放行。** 上一轮列出的 10 项（重要 1 + 推荐 7 + 加固 3 中合并计数）全部关闭，且均有代码或自动化用例支撑；新增 4 项低风险观察项建议排入后续迭代。

## 2. 逐项闭环核验

| 项 | 状态 | 证据 |
| --- | --- | --- |
| **S1-D1 只读 `--verify`** | 关闭 | `--verify` 走独立分支：只读源库 + 直连目标库对账，不建库、不迁移、不写数据（[migrate-sqlite-to-mysql.js:540-552](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L540-L552)）；与 `--force/--dry-run` 组合直接拒绝（[:644-649](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L644-L649)）；失败返回退出码 1（[:651-661](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L651-L661)）。用例覆盖“连续两次只读复核不改变数据”与非法参数组合（[migration-verify.test.js:99-120](file:///workspace/cc-shop-plan-cubog4ex/server/test/migration-verify.test.js#L99-L120)）。 |
| **M-01 迁移恢复文档** | 关闭 | README 新增「迁移半失败恢复」：说明 DDL 自动提交、版本不落库、不可原地重试、空库 `db:reset -- --yes`、有数据时 DBA 清理/重放、恢复后 `--verify` 复核（[README.md:131-140](file:///workspace/cc-shop-plan-cubog4ex/README.md#L131-L140)）；`002` 文件头同时提示该恢复路径（[002_money_unsigned_checks.sql:1-3](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/002_money_unsigned_checks.sql#L1-L3)）。 |
| **M-02 对账固化** | 关闭 | 对账从“行数 + 订单合计”扩展为：16 表行数、7 组关键金额逐行（商品/订单/订单行/房型/房态/售后/寄养 7 个金额字段）、`order_items.quantity` 逐行、3 项合计兜底、全量孤儿外键（含 after_sales 四条）、8 项负值检查（[migrate-sqlite-to-mysql.js:405-521](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L405-L521)）；迁移结束自动执行，FAIL 即抛错（[:621-625](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L621-L625)）。用例覆盖“迁移后全量对账通过”与“篡改一行金额后 FAIL 被检出”（[migration-verify.test.js:73-149](file:///workspace/cc-shop-plan-cubog4ex/server/test/migration-verify.test.js#L73-L149)）。 |
| **M-03 并发加购** | 关闭 | 新增 `mergeQuantity` 条件更新 + 插入捕获 `DB_DUPLICATE` 后退化为合并，不再把 `ER_DUP_ENTRY` 抛成 500（[cart.js:34-110](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/cart.js#L34-L110)）；限购/库存不足仍分别返回 400，其余竞态返回 409。用例 5 路并发加购断言全 200 且合并为 1 行、数量 5（[orders-inventory.test.js:113-133](file:///workspace/cc-shop-plan-cubog4ex/server/test/orders-inventory.test.js#L113-L133)）。 |
| **M-04 死锁重试** | 关闭 | `withTransaction` 对 `ER_LOCK_DEADLOCK` / `ER_LOCK_WAIT_TIMEOUT` 做有限退避重试（默认 3 次尝试），其余错误立即抛出（[db.js:64-110](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L64-L110)）；下单读购物车补充 `ORDER BY ci.product_id` 固定加锁顺序（[orders.js:66-72](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L66-L72)）。 |
| **S1-D2 金额列无符号 + CHECK** | 关闭 | 新增 `002_money_unsigned_checks`：`unit_price_cents` 改 `BIGINT UNSIGNED`，并补 `quantity>0`、`unit_price_cents>=0`、`stock>=0`、`total_cents>=0`、售后金额非负共 7 条约束（[002_money_unsigned_checks.sql:5-20](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/002_money_unsigned_checks.sql#L5-L20)）；用例模拟“只记录 001 的历史库”，断言升级后版本记录、`bigint unsigned`、两条 CHECK 均到位（[migration-verify.test.js:151-215](file:///workspace/cc-shop-plan-cubog4ex/server/test/migration-verify.test.js#L151-L215)）。 |
| **S1-D3 页脚** | 关闭 | 页脚改为“Vue 3 · Express · MySQL 构建的宠物用品演示商店”（[App.vue:115](file:///workspace/cc-shop-plan-cubog4ex/client/src/App.vue#L115)）。 |
| **S1-D4 文案** | 关闭 | `normalizePriceCents` 增加 `field` 参数，退款审批传“金额”，商品/房型/房态仍传“价格”（[admin.js:29-48](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L29-L48)、[:1064](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1064)）；尾款新增 `normalizeYuanCents`，三位小数返回“金额最多两位小数且不能为负”（[staffBoarding.js:39-52](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L39-L52)、[:379-385](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L379-L385)）。两处均有断言文案的用例（[after-sale.test.js:183-190](file:///workspace/cc-shop-plan-cubog4ex/server/test/after-sale.test.js#L183-L190)、[boarding-inventory.test.js:274-281](file:///workspace/cc-shop-plan-cubog4ex/server/test/boarding-inventory.test.js#L274-L281)）。 |
| **S1-D5 死锁用例** | 关闭 | 新增 `db-retry.test.js`：死锁重试一次成功、锁等待重试耗尽抛错（attempts=3）、非重试错误不重试、“连续两次 1213 第 3 次成功”默认参数路径（[db-retry.test.js:12-62](file:///workspace/cc-shop-plan-cubog4ex/server/test/db-retry.test.js#L12-L62)）。 |
| **迁移加固① 文件名校验** | 关闭 | `listMigrations` 强制 `^\d{3}_[a-z0-9_]+\.sql$` 并检测版本前缀重复，异常直接失败（[migrate.js:7-38](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L7-L38)）。 |
| **迁移加固② `GET_LOCK`** | 关闭 | 迁移前以 `cc_shop_migrate_<db>` 获取 30s 命名锁，超时即失败，`finally` 释放；连接断开也会自动释放（[migrate.js:45-62](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L45-L62)、[:94-102](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L94-L102)）。 |
| **迁移加固③ 执行后回查** | 关闭 | 执行完 pending 后重新读取 `schema_migrations`，文件存在但未记录即报错并提示恢复步骤，不再打印“已是最新”（[migrate.js:84-96](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L84-L96)）。 |

附带闭环（上一轮一般项中一并处理）：

- `db:reset` 增加 `--yes` 显式确认并打印目标库（[db-cli.js:17-31](file:///workspace/cc-shop-plan-cubog4ex/server/src/db-cli.js#L17-L31)），README 同步；
- `DB_NAME` 白名单校验 + `DB_TIMEZONE` 格式校验，驱动与会话共用同一个 `timezone`（[db-config.js:7-22](file:///workspace/cc-shop-plan-cubog4ex/server/src/db-config.js#L7-L22)、[db.js:8-11](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L8-L11)）；
- `npm test` 前置条件、常见错误、`002` 需对已有库执行 `db:migrate` 均已写入 README（[README.md:80-94](file:///workspace/cc-shop-plan-cubog4ex/README.md#L80-L94)）；
- CI 后端切换到 Node 22（内置 `node:sqlite`，迁移对账用例可直接跑），前端仍 Node 20（[ci.yml:37-40](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L37-L40)）；
- 测试从 30 个增至 38 个（`migration-verify` 6、`db-retry` 1、并发加购 1），与测试报告 38/38 口径一致。

## 3. 一般（低风险观察项，不阻塞）

| 编号 | 位置 | 观察 | 建议 |
| --- | --- | --- | --- |
| F-1 | [migrate-sqlite-to-mysql.js:405-521](file:///workspace/cc-shop-plan-cubog4ex/server/scripts/migrate-sqlite-to-mysql.js#L405-L521) | `--verify` 只校验数据，不校验结构版本：若目标库数据一致但仍停留在 001（例如漏跑 `002`），对账会 PASS，无法发现 `unit_price_cents` 仍有符号 | `--verify` 增加“`schema_migrations` 是否覆盖本地迁移文件 + 关键列类型/约束抽查”，作为数据对账之外的结构对账 |
| F-2 | [migrate.js:15-38](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L15-L38)、[:45-62](file:///workspace/cc-shop-plan-cubog4ex/server/src/migrate.js#L45-L62) | 文件名校验、重复前缀、`GET_LOCK` 均无自动化用例；另外 `db:reset` 的删库不参与迁移锁，并发“重置 + 迁移”仍可能互相干扰 | 为 `listMigrations` 补 3 条纯函数用例（非法名/重复前缀/正常排序）；`db:reset` 复用同一把命名锁 |
| F-3 | [db.js:83-110](file:///workspace/cc-shop-plan-cubog4ex/server/src/db.js#L83-L110) | `ER_LOCK_WAIT_TIMEOUT` 与死锁同等重试，默认单次等锁最长 50s，最坏累计约 150s 才返回错误 | 对 1205 只重试 1 次或缩短 `innodb_lock_wait_timeout`，避免长尾请求堆积 |
| F-4 | [package.json:17-19](file:///workspace/cc-shop-plan-cubog4ex/server/package.json#L17-L19)、[ci.yml:39](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L39) | `engines >=18` 与“迁移脚本/迁移用例需 Node 22.5+、CI 已升 Node 22”不一致；Node 18/20 下 `migration-verify` 会整体 skip | 将 `engines` 提为 `>=22.5`，或在 README 明示“测试在 Node 20 会跳过迁移对账 6 例” |

上一轮未列入本轮范围的遗留项（M-09 种子非事务、M-10 单号时区口径、M-11 读接口触发写事务）本轮未改动，仍建议排入后续迭代；不影响本次放行。

## 4. 有效性说明

- **测试用例质量**：迁移对账用例读取真实 SQLite 夹具 → 真实 MySQL schema，断言行数/金额/列类型/CHECK 名称；`--verify` 用“前后行数快照相等”证明只读；篡改一行金额能触发 FAIL，具备防回归能力。
- **死锁用例为策略级单测**：通过构造 `ER_LOCK_DEADLOCK`/`ER_LOCK_WAIT_TIMEOUT` 验证重试次数与抛出行为，不产生真实 InnoDB 死锁；真实死锁场景仍依赖联调中的“库存 1 并发下单”用例兜底，属可接受取舍。
- **并发加购用例为进程内并发**：5 个请求共享同一连接池，能覆盖“先查再插”的重复键竞态（退化为合并），但不构成多实例压测。
- **测试报告口径**：早期小节保留 36/36 历史数据，末节 38/38 为当前结果，属版本演进记录，非冲突。

## 5. 放行结论

- 上一轮重要项（S1-D1）与推荐批次（M-01~M-04、S1-D2~S1-D5）全部关闭，迁移三项加固（文件名校验、`GET_LOCK`、执行后回查）均已落地。
- 未发现新的阻断或重要问题；4 项一般观察项均为“能力增强/边界收紧”，不影响 S1 验收。
- **结论：可放行。** 建议将 F-1（`--verify` 结构对账）与 F-2（迁移纯函数用例）排入下一迭代首批，F-3/F-4 随文档与配置更新一并处理。

本轮仅审计，未修改任何业务代码、DDL、测试或 CI 配置。
