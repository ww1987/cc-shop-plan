# P1 · S4 代码审计报告（运营闭环）

- 审计日期：2026-12-17
- 审计基线：`test/p1-s4` @ `810e126`（分支头 `13aeb74` 仅追加 `test-report/`，无代码变化）
- 审计范围：003 迁移、站内通知、运费、日报、低库存、售后 closed、店员账号、文档入库
- 审计依据：`docs/contracts/api-contract-v3-s4.html`、`docs/requirements/next-stage-requirements.html`、`README.md`、`test-report/p1-s4-report.md`
- 审计方式：迁移逐句核对、状态机与金额链路推演、越权路径复查、测试有效性阅读、文档哈希比对
- 边界说明：未重跑 31/31、8/8、86/86、44/44 与构建（测试工程师负责）；沙箱无浏览器，前端仅做代码核对。

## 1. 结论摘要

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 未发现越权、注入、部署不可用或不可恢复的数据损坏 |
| 重要 | 1 | 售后 closed 后重开未扣减历史退款，同一订单行可累计退超实付 |
| 一般 | 6 | 通知事务内吞锁错误、003 幂等/CHECK 口径、退货退款状态机与契约图偏差、包邮+偏远文案、按重量模板零重量免运费 |

**放行建议：S4 功能可放行联调与内部验收；对外演示/验收退款流程前必须修复 S4-A1，其余一般项随首发补丁处理。** 详见第 6 节。

## 2. 逐项核验

### 2.1 003 迁移

| 检查项 | 结论 |
| --- | --- |
| 可重复执行 | **否**：6 张 `CREATE TABLE` 无 `IF NOT EXISTS`、8 处 `ADD COLUMN` / `ADD CONSTRAINT` 无存在性判断，MySQL DDL 自动提交；但由 `schema_migrations` 保证只执行一次，正常流程不会重跑（[003_s4_operations.sql:1-139](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/003_s4_operations.sql#L1-L139)） |
| 对旧库安全 | **是**：全部为新增表/列，`services_total_cents`、`freight_cents`、`province`、`status`、`weight_g`、`low_stock_threshold` 均有默认值或可空，无回填需求；`chk_users_status` 对历史行（默认 `active`）恒成立。升级用例从“只记录 001 的历史库”跑通 001→002→003 并校验版本表（[migration-verify.test.js:161-216](file:///workspace/cc-shop-plan-cubog4ex/server/test/migration-verify.test.js#L161-L216)） |
| 金额列类型 | **一致**：`price_cents`、`unit_price_cents`、`amount_cents`、`services_total_cents`、`freight_cents`、`surcharge_cents`、`free_over_cents` 全部 `BIGINT UNSIGNED`；`first_unit`/`additional_step` 是数量型 `DECIMAL(8,2)`，语义正确（[:67-135](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/003_s4_operations.sql#L67-L135)） |
| CHECK 口径 | **基本一致**：数量 `>=1`、计价类型、服务物种、模板类型/状态、`first_unit>0`、`additional_step>0`、日报四个枚举均落库；缺口见 G-3（`weight_g`/`low_stock_threshold` 无非负约束） |
| 唯一键/索引 | 通知 `UNIQUE(user_id, dedupe_key)` + `(user_id, read_at, id)`；日报 `UNIQUE(booking_id, report_date)` + 门店索引；运费区域 `UNIQUE(template_id, province)`；附加服务名唯一 ✓ |
| 售后 closed 兼容 | 001 的 `active_item_flag` 表达式为 `status IN ('applied','approved','refunded')`，`closed` 不占用唯一键，与 AC-AS-14 一致；001 未对 `status` 建 CHECK，新增 `closed` 无约束冲突 ✓ |

### 2.2 站内通知

- **幂等**：`UNIQUE(user_id, dedupe_key)` + `ON DUPLICATE KEY UPDATE id = id`，以 `affectedRows === 1` 判定“首次写入”（[notification.js:28-35](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/notification.js#L28-L35)）；疫苗提醒以“宠物+疫苗到期日+阈值”为键，改期后生成新键、旧提醒保留，与 AC-N-06/07 一致。
- **同一事务**：预约支付/入住/离店/取消/拒单、售后审批/拒绝/退款/确认收货、低库存汇总均在同一 `tx` 内写入；低库存汇总按设计走独立连接。
- **失败不阻断**：`notify` 全量 try/catch 并记日志（[:36-40](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/notification.js#L36-L40)），MySQL 对语句级错误不中止事务，正文/标题超长等不会回滚主流程。锁类错误的边界见 G-1。
- **用户隔离**：列表/未读数/详情/单条已读/全部已读全部带 `user_id = req.user.id`，跨用户一律 404（[notifications.js:21-92](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/notifications.js#L21-L92)）；AC-N-04/N-09 有正反用例。
- **正文无越权数据**：逐条核对 8 类通知模板，内容仅含收件人自己的预约号、门店名、日期、金额、宠物名或审核原因；`serializeNotification` 不返回 `user_id`（[notification.js:43-54](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/notification.js#L43-L54)）。

### 2.3 运费

- **报价与下单同源**：两侧都走 `F.getActiveTemplate()` + `F.computeFreightCents()`，模板与区域来自数据库而非前端（[freight.js:20-51](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/freight.js#L20-L51)、[orders.js:79-91](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L79-L91)）；差别只在报价用客户端金额/件数/重量，下单用购物车实时值，属契约设计。
- **事务内一致**：`goodsCents` 与 `freightCents` 在同一事务内求和后一次写入 `orders.total_cents` / `freight_cents`，读接口以 `total - freight` 反算 `goods_cents`，不存在中间态（[orders.js:91-96](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L91-L96)、[:124-137](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L124-L137)）。
- **偏远加价/包邮/按件/按重量**：`by_piece` 首件+续件、`by_weight` 首重+续重向上取整、`free_over` 门槛均按分计算；区域命中后叠加 `surcharge_cents`，与契约 §8 一致。
- **退款排除运费**：审批上限仍为 `item_amount_cents`（订单行实付，不含运费），通知文案明确“不退运费”（[admin.js:1160-1166](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1160-L1166)）；AC-AS-12 有用例。
- 口径确认（非缺陷）：`province` 可空、空则不计偏远加价，契约 §9 明确；按重量模板下 `weight_g=0` 的商品运费为 0，契约允许（见 G-6 建议）。

### 2.4 日报

- 仅 `checked_in` 可新增/修改，日期同时受“最近 3 天”和“入住区间”双重约束（[staffBoarding.js:251-260](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L251-L260)、[:292-303](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L292-L303)）；`UNIQUE(booking_id, report_date)` 撞键返回 409。
- 跨店：全部走 `loadBooking(req, tx)`，按 `req.user.store_id` 过滤；跨用户：用户侧 `WHERE id = ? AND user_id = ?`，越权 404（[boarding.js:463-471](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/boarding.js#L463-L471)）；AC-B-29/30 覆盖。
- 照片：1~3 张，`new URL` 解析 + 仅 `http:/https:` 白名单，`javascript:`/`data:` 400（[staffBoarding.js:83-102](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/staffBoarding.js#L83-L102)）；AC-B-28 覆盖。
- 出参 `photo_urls` 对 JSON 列/字符串两种形态兼容，旧行（无数组）回落空数组（[dailyReport.js:7-17](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/dailyReport.js#L7-L17)）。

### 2.5 低库存

- 阈值覆盖：`COALESCE(low_stock_threshold, 默认阈值)`，默认值来自 `LOW_STOCK_THRESHOLD` 且做整数校验，仅统计 `on_sale`（[admin.js:1597-1645](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1597-L1645)）；`stock == threshold` 计入、补货/下架移出，AC-P-10/11/12 覆盖。
- 每日汇总幂等：`dedupe_key=low_stock:digest:<上海日期>` + `UNIQUE(user_id, dedupe_key)`，同日多次进入只生成 1 条，跨日重新生成（[:1612-1629](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1612-L1629)）；AC-P-13 覆盖。
- 汇总发送对象为全部 `active` 管理员，正文仅含数量，无商品明细，不泄露给非管理员。

### 2.6 售后 closed / 重开 / 退货物流 / 仅退款

- 状态机：`applied --refund_only approve--> closed`（同时写 `refunded_at`/`closed_at`，重复审批因 `WHERE status='applied'` 返回 409/400，不重复退款）；`applied --return_refund approve--> approved --确认收货--> closed`；`applied --reject--> rejected`；`refunded --close--> closed`（[admin.js:1153-1315](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1153-L1315)）。
- 退货物流：仅 `return_refund` + `approved` 可填，物流单号 6~32 位字母数字，用户维度校验（[afterSales.js:188-209](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L188-L209)）；未填单号确认收货 400（AC-AS-10）。
- 凭证：1~3 张、仅 http/https，兼容旧 `evidenceUrl`（[afterSales.js:47-59](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L47-L59)）。
- 金额上限：**单次**审批 `refundCents <= item_amount_cents`（不含运费）✓；**跨次累计**无校验，见 S4-A1。
- 重开：`closed` 不占用唯一键，可再次申请且历史单保留（AC-AS-14 用例 [after-sale-s4.test.js:219-254](file:///workspace/cc-shop-plan-cubog4ex/server/test/after-sale-s4.test.js#L219-L254)）。

### 2.7 店员账号

- 停用立即失效：JWT 校验后**每次请求回查数据库**，用库内 `role/store_id/status` 覆盖 token 声明，`status != active` 直接 401（[auth.js:35-70](file:///workspace/cc-shop-plan-cubog4ex/server/src/middleware/auth.js#L35-L70)）；登录侧同样拒绝停用账号并给出“账号已停用”文案（[auth.js:80-83](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/auth.js#L80-L83)）；AC-AUTH-07 覆盖。
- 边界：`/api/admin` 整组 `authRequired + adminRequired`（[admin.js:12](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L12)），`/api/staff*` 为 `staffRequired`（admin 亦可），店员调管理接口 403（AC-AUTH-08）；账号管理仅操作 `role='staff'`，无法借接口改管理员。
- 门店隔离：店员全部预约读写按 `store_id` 过滤（AC-AUTH-06）；重置密码后旧密码失效（AC-AUTH-09）。

### 2.8 文档入库

`docs/contracts` 与 `docs/requirements` 下 5 份文件与共享目录 **逐字节一致**（`cmp` 全 SAME）；`README` 已建立需求/契约/部署索引（[README.md:45-49](file:///workspace/cc-shop-plan-cubog4ex/README.md#L45-L49)），`docs/deployment.md` 与 S2/S3 口径一致。

## 3. 重要问题

### S4-A1 售后 closed 后重开未扣减历史退款，同一订单行可累计退超实付

- 级别：重要（资金上限，AC-AS-12 与 AC-AS-14 交叉口）
- 位置：
  - 创建：[afterSales.js:100-104](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L100-L104) 只校验“是否存在活跃售后”，`closed` 不算活跃
  - 审批：[admin.js:1160-1166](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1160-L1166) 上限对比的是 `item_amount_cents`（该行实付），未减历史已退
  - 用例：[after-sale-s4.test.js:219-254](file:///workspace/cc-shop-plan-cubog4ex/server/test/after-sale-s4.test.js#L219-L254) 只验证“可重开”，未验证累计金额
- 复现（无需绕过任何防护）：
  1. 订单行实付 ¥100，申请“仅退款”，管理员按上限退 ¥100 → 自动 `closed`；
  2. 7 天窗口内对同一订单行再次申请（AC-AS-14 允许）；
  3. 管理员再次按上限退 ¥100 → 该行累计退款 ¥200。
- 影响：单行累计退款可成倍超过实付，AC-AS-12“退款上限为该订单行实付”在跨单口径下不成立；后台审批页也看不到历史已退金额，管理员无法自行发现。
- 修复建议：
  1. 创建时计算 `已退 = SUM(refund_cents) WHERE order_item_id=? AND status IN ('refunded','closed')`，若已退 ≥ 实付则 400“该商品已全额退款”；
  2. 审批上限改为 `refundCents <= item_amount_cents - 已退`，并按剩余额度生成提示；
  3. 售后详情/列表返回 `refunded_cents` 与 `refundable_cents`，前端审批弹窗默认值与上限改用剩余额度；
  4. 契约 AC-AS-12 补一句“同一订单行累计退款不超过实付”；补“两次售后累计等于实付、第三次被拒”的用例。

## 4. 一般问题

| 编号 | 位置 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| G-1 | [notification.js:36-40](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/notification.js#L36-L40) | `notify` 在事务内吞掉**所有**异常，包括死锁 1213（InnoDB 会回滚整个事务） | 极端并发下可能出现“事务已回滚但接口返回成功”的静默丢写 | 只吞数据类错误（超长/重复），1213/1205 原样抛出交给 `withTransaction` 重试 |
| G-2 | [003_s4_operations.sql:1-3](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/003_s4_operations.sql#L1-L3) | 003 非幂等且文件头未提示半失败恢复路径 | 中途失败后重跑会在首个已存在对象处报错，需按 README 走 `db:reset` | 在 003 头部补“失败后按 README 迁移半失败恢复”一句，与 001/002 口径统一 |
| G-3 | [003_s4_operations.sql:120-122](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/003_s4_operations.sql#L120-L122) | `products.weight_g`、`low_stock_threshold` 无非负 CHECK | 应用层已校验，但脚本/直连可写入负数，与 002 给 `stock` 加 CHECK 的口径不一致 | 补 `CHECK (weight_g >= 0)`、`CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0)` |
| G-4 | [admin.js:1260-1288](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1260-L1288) | 确认收货一步置 `closed`，而契约状态图为 `approved → refunded → closed` | `refunded` 对退货单仅在人工 `/refund` 时出现，读状态历史与文档不一致 | 二选一：改契约图合并为一步，或确认收货时先置 `refunded` 再随事务置 `closed` |
| G-5 | [freight.js:57-79](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/freight.js#L57-L79)、[freight.js（前端）:67-79](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/freight.js#L67-L79) | 满额包邮订单命中偏远区域时，`free_over_cents` 有值且差额为 0，但 `freight_cents` 仍含偏远加价 | 结算页会显示“已满足包邮条件”同时收 ¥8，文案自相矛盾 | 报价补 `free_over_qualified`，差额为 0 且运费 >0 时提示“已包邮，偏远地区加收 ¥x” |
| G-6 | [freight.js:69-71](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/freight.js#L69-L71) | 启用按重量模板后，`weight_g=0` 的商品（含全部种子商品）计 0 运费 | 运费静默少收，后台无任何提示 | 商品列表标“重量未配置”，或在启用 by_weight 时给出提醒；契约同步说明 |

## 5. 验证局限

- 未重跑后端 86/86、前端 44/44、31 项功能验收与 8 项整体回归；上述数字来自测试报告。
- 沙箱无浏览器与 Docker，前端仅做静态核对，容器/浏览器行为未验证。
- 迁移仅做静态与既有升级用例核对，未在全新 MySQL 实例上重放 003。

## 6. 放行建议

- **阻断 0**：003 对旧库安全、通知隔离与幂等、运费同源、日报越权与照片白名单、低库存幂等、店员停用即时失效、文档一致，均满足契约。
- **S4 可放行联调与内部验收**；S4-A1 属资金上限缺口，**对外演示/验收退款流程前必须修复**（一处聚合查询 + 一处上限判断 + 前端默认值，改动小）。
- 首发补丁建议顺序：S4-A1 → G-1（锁错误重抛）→ G-5（包邮/偏远文案）→ G-2/G-3（迁移注释与 CHECK）→ G-4/G-6（契约与提示）。
- 测试报告“未发现一般缺陷”的口径偏乐观：至少 S4-A1 与 G-5 属可复现的行为偏差，建议报告补登记后复审。

本轮仅审计，未修改任何业务代码、迁移、测试或文档。
