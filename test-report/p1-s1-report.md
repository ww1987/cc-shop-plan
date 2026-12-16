# P1 · S1 联调与回归报告（MySQL 8 + 契约 v2 金额整数分）

- 日期：2026-12-16
- 集成分支：`test/p1-s1`（基于 `main@05fb0a6`）
- 合并提交：后端 `p1/s1-mysql-cents@1289d2c`（fast-forward）、前端 `p1/s1-cents-fe@b5b1db6`（merge `7294c0c`）
- 运行环境：MySQL **8.0.43**（官方 glibc2.28 tarball，本机 127.0.0.1:3306，UTC）、Node v22.23.4
- 结论：**自动化测试与联调全部通过**；发现 3 个非阻塞缺陷（1 个 P2、2 个 P3）

## 1. 测试结果

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test`（MySQL，每文件独立 schema） | **30/30 通过**（8.2s） |
| S1 API 联调（32 项，实测 HTTP） | **32/32 通过** |
| MySQL 结构核对（金额列/表/外键/迁移版本） | **8/8 通过** |
| SQLite → MySQL 迁移对账 | **9/9 通过**（16 张表行数一致 + 金额逐行一致） |
| 前端 `npm run build` | 成功（8.29s，仅既存 chunk 体积告警） |
| 浏览器主链路（购物 + 寄养 + 门店办理） | 全部通过 |

### 1.1 金额字段（v2）核对

- `products.price_cents`、`orders.total_cents`、`order_items.unit_price_cents`、`after_sales.item_amount_cents/refund_cents`、`boarding_room_types.daily_price_cents`、`boarding_inventory.price_cents`、`boarding_bookings.*_cents`（room_total/deposit/paid/refund/surcharge/balance/balance_paid）共 **14 个金额列全部为整数**，无 float/double。
- 比例列 `deposit_rate`、`refund_rate` 为 `DECIMAL(5,4)`。
- 15 张业务表 + `seed_meta` + `schema_migrations`，外键 25 个。

### 1.2 元转分精度

| 场景 | 结果 |
| --- | --- |
| 33.33 元 × 3 → `total_cents` | 9999（无浮点漂移） |
| 0.01 元 × 3 | 3 分 |
| 19.9 元迁移 → `price_cents` | 1990 |
| 123.45 元后台改价 → `price_cents` | 12345 |
| 1.001 元 / 负数价格 | 400 拒绝 |
| 审批 `refundAmount: 33.331` | 400 拒绝 |

### 1.3 迁移对账（旧 SQLite 样本 → MySQL `cc_shop_mig`）

- 源库：`main@05fb0a6` 旧版服务生成（26 商品、2 订单、2 订单行、1 售后、2 预约、360 房态）
- `--dry-run`：无转换告警
- 正式迁移：16 张表行数全部一致，`orders.total_cents` 源/目标均为 6000 分
- 独立对账：商品、订单行、订单合计、售后金额、寄养全部 `*_cents`、房态价格逐行一致；用户名 `utf8mb4_0900_as_cs`；日期/时间格式正确

### 1.4 并发不超卖

MySQL 连接池 + 行锁下，库存 1 时 4 个用户并发下单：**1 成功 / 3 失败（400）**，库存归零不为负。

### 1.5 浏览器主链路

- 购物：`demo` 登录 → 商品详情「加入购物车」→ 购物车「去结算」→ 填写地址「提交订单」→ 订单 22（¥189.00）→「模拟支付」成功；管理端发货/完成；订单详情「申请售后」提交成功（售后 #4）。
- **「同意售后」抓包**：管理端售后管理 →「同意」→ 弹窗标题「同意售后」、字段「退款金额（元）」，点击「确认同意」实际请求：
  ```
  POST /api/admin/after-sales/4/approve
  {"refundAmount":189}
  ```
  数据库落库 `refund_cents=18900`、`item_amount_cents=18900`、状态 `approved` —— **请求体确为元，落库为分，符合 v2 契约**。
- 寄养（用户侧）：房型日期选择 → 确认预约 → 支付定金（预约 #3「已确认」，2 晚，犬用标准间）。
- 寄养（门店侧）：预约 #4 →「办理入住」（接口仅返回本房型空闲笼位并默认选中 01）→「办理离店」`{"actualCheckOutDate":"2026-12-16"}` →「结清尾款」`{"amount":179.2}`（元）→「完成预约」，最终状态 `completed`。
- 数据不变量：`products.stock`、`boarding_inventory.available_count`、寄养金额均无负数。

## 2. 缺陷清单

| 编号 | 级别 | 现象 | 位置 | 建议 |
| --- | --- | --- | --- | --- |
| S1-D1 | P2 | 迁移脚本文档声明 `--verify` 可单独校验，但代码只解析不使用；对已有数据的目标库执行 `--verify` 会以「目标表 stores 非空；请先 reset 或加 --force」失败，校验实际只在迁移结束时自动执行 | `server/scripts/migrate-sqlite-to-mysql.js` | 要么实现只读校验分支（不写入、不要求空库），要么从用法说明中移除该参数 |
| S1-D2 | P3 | `order_items.unit_price_cents` 为有符号 `BIGINT`，其余 13 个金额列均为 `BIGINT UNSIGNED`，类型不一致 | `server/migrations/001_init.sql:102` | 统一为 `BIGINT UNSIGNED`（当前接口层已校验非负，暂无功能影响） |
| S1-D3 | P3 | 前端页脚仍显示「Vue 3 · Express · SQLite 构建的宠物用品演示商店」，S1 已迁移 MySQL | `client/src/App.vue`（页脚文案） | 更新为 MySQL 8 表述，避免对外演示口径不一致 |

## 3. 备注

- 本机无 Docker，MySQL 采用官方 8.0.43 minimal 等价方式（完整 tarball + 本地 libaio 解包）运行，未修改仓库配置。
- 测试会为每个测试文件创建独立 schema 并在结束后删除，未污染 `cc_shop`。
- 旧版 SQLite 服务仅用于生成迁移样本，运行于 3100 端口，已停止；临时 worktree 已清理。

## 4. 审计修复回归（2026-12-16 第二轮）

- 合并：后端 `p1/s1-mysql-cents@1972249`（merge `25918f6`）、前端 `p1/s1-cents-fe@56ab4bf`（merge `696b580`）
- 环境：MySQL 8.0.43（重新初始化后 `cc_shop` 重新迁移 + 播种），Node v22.23.4

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **36/36 通过**（新增迁移只读对账、5 路并发加购合并 1 行等 6 例） |
| `--verify` 只读对账 | **exit 0**，连续执行 2 次仍 exit 0（可反复复核） |
| `--verify --force` | **exit 1**（参数组合非法，符合预期） |
| 旧库夹具迁移 | 成功：39.999 元 → 4000 分并输出 4 条转换告警，16 表行数一致 |
| `db:reset` 无 `--yes` | **exit 1** 拒绝执行，`products/stores` 数据完好 |
| 库名白名单 | `DB_NAME='cc_shop;DROP TABLE users'` → **exit 1** |
| 尾款三位小数 | `settle-balance {amount:1.234}` → **400**「最多两位小数」；超付 400；正确金额 200 → 完成 |
| 下单死锁重试 | `withTransaction`：可重试错误 1 次后成功（attempts=2）、持续死锁重试耗尽（attempts=3）、非重试错误不重试（attempts=1） |
| 前端 build | 成功（7.43s） |
| 页脚文案 | 浏览器实测含「MySQL」 |
| 购物主链路（浏览器） | PASS：demo 登录 → 加购 → 结算 → 订单 #1「待支付」 |
| 售后退款（API 实测） | 实付 5900 分 → 审批 `refundAmount:59.001` 400 → `59` 通过 `refund_cents=5900` → 退款 `refunded` |
| 寄养入住离店（浏览器，staff） | PASS：预约 #2 入住（笼位 01）→ 离店（¥179.20）→ 结清 → 完成 |

### 遗留缺陷

| 编号 | 级别 | 说明 |
| --- | --- | --- |
| S1-D2 | P3 | `order_items.unit_price_cents` 仍为有符号 `BIGINT`（本轮未改） |
| S1-D4 | P3 | 尾款/退款金额校验提示复用「价格最多两位小数且不能为负」，字段语义应为「金额」，提示文案易混淆（`server/src/services/*` 共用校验） |
| S1-D5 | P3 | 死锁重试目前仅有实现与手工确定性验证，没有常驻自动化用例，建议补 `withTransaction` 重试单测 |

S1-D1（`--verify` 无效）、S1-D3（页脚 SQLite 文案）已修复并复验通过。

## 5. 002 迁移核对与 3c2e4e3 回归（2026-12-16 第三轮）

- 合并：后端 `p1/s1-mysql-cents@3c2e4e3` → merge **`241ced1`**（前端无新提交，保持 `56ab4bf`）

### 002 迁移与结构

| 项目 | 结果 |
| --- | --- |
| `DB_NAME=cc_shop npm run db:migrate` | 「数据库结构已是最新」；本环境 `cc_shop` 已记录 `001_init` + `002_money_unsigned_checks`（均在 09:01:09 应用） |
| `SHOW CREATE TABLE order_items` | `unit_price_cents bigint unsigned NOT NULL`；`chk_order_items_price (unit_price_cents >= 0)`、`chk_order_items_quantity (quantity > 0)` 两个 CHECK 均存在 |
| 仅记录 001 的旧库回归 | `server/test/migration-verify.test.js`「已有库仅记录 001 时补应用 002 并改为无符号」覆盖并通过 |

### 结果

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **38/38 通过**（新增 `db-retry.test.js`、迁移发现/组合校验等 2 例） |
| 只读对账（新夹具库 `cc_shop_fixture2`） | 迁移 exit 0；`--verify` 连续两次 exit 0（不写库）；`--verify --force` exit 1 |
| `db:reset` 无 `--yes` | exit 1，提示「确认后执行：npm run db:reset -- --yes」，数据完好 |
| 尾款/退款文案 | `settle 1.234` → 400「金额最多两位小数且不能为负」；`approve 10.001` → 400 同文案 |
| 并发加购 5 路 | 5×200，无 500，购物车合并为 1 行、数量 5 |
| 下单死锁重试 | `db-retry.test.js` 通过（有限重试、耗尽抛错、非重试错误不重试） |
| 前端 build | 成功（6.95s）；页脚含「Vue 3 · Express · MySQL 构建…」 |
| 购物主链路 | 订单 `total_cents=5000`，支付/发货/完成 → 售后 `item_amount_cents=1000`，审批 10 元 → `refund_cents=1000` |
| 寄养主链路 | 预约支付 → 入住 → 离店 `balance_cents=17920` → 结清 → 完成 |

### 遗留

- 无阻塞缺陷。历史 S1-D2（有符号）、S1-D4（文案）、S1-D5（死锁用例）均已修复并复验。
- 观察：合并环境与本沙箱的 `cc_shop` 迁移记录存在差异（本环境已含 002），002 的幂等/补齐能力已由自动化用例保证，不影响结论。
