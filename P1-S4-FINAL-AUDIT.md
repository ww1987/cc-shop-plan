# P1 · S4 终审报告（第 2 轮）

- 终审日期：2026-12-17
- 终审基线：`test/p1-s4` @ `10982a5`（分支头 `db6452f` 仅追加测试报告与截图；上一轮审计基线 `810e126`）
- 终审范围：S4-A1 累计退款、通知死锁、004 迁移、G-5/G-6、D-1、D-2、CI 冒烟断言，以及回归与合入条件
- 审计依据：`docs/contracts/api-contract-v2.html`、`api-contract-v3-s4.html`、`test-report/p1-s4-report-v2.md`、`origin/main` 差异
- 审计方式：修复 diff 逐项对照、累计退款并发/快照推演、004 老库兼容性核对、购物车重量与下单链路一致性核对、CI 与 main 对比
- 边界说明：未重跑 93/93、50/50、构建与容器冒烟；沙箱无浏览器与 Docker，前端与部署为代码/配置级核对。

## 1. 终审结论

**可以合入 main。** 上轮 1 个重要项与 6 个一般项均已修复，复验新发现的 D-1、D-2 也已闭环；本轮未发现新的阻断或重要问题，`test/p1-s4` 与 `main` 的 CI 配置完全一致、合并无冲突。

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 阻断 | 0 | 无 |
| 重要 | 0 | S4-A1 已闭环 |
| 低风险观察 | 5 | 性能、快照读、模板命名耦合、契约图注、极端上限，均不影响合入 |

## 2. 修复闭环核验

| 项 | 结论 | 证据 |
| --- | --- | --- |
| **S4-A1 累计退款** | 关闭 | 新增 `sumRefundedCents`（仅统计 `refunded/closed`，[afterSale.js:48-56](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L48-L56)）；创建时先 `SELECT ... FROM order_items WHERE id=? FOR UPDATE` 再求和，已全额退款直接 400（[afterSales.js:104-111](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L104-L111)）；审批同样锁订单行，上限改为“行实付 − 已退”，错误文案含“已退/剩余可退”（[admin.js:1160-1176](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L1160-L1176)）；出参新增 `refunded_cents`/`refundable_cents`（[afterSale.js:58-90](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L58-L90)） |
| **S4-A1 用例** | 充分 | 覆盖全额退款后重开 400、部分退款后按剩余可退审批、超 1 分被拒、同一售后并发双审只成功一次、详情累计字段（[after-sale-s4.test.js](file:///workspace/cc-shop-plan-cubog4ex/server/test/after-sale-s4.test.js)）；原 AC-AS-11/14 的期望已同步 |
| **G-1 通知死锁** | 关闭 | 1213/1205（errno 或 code）原样抛出交给 `withTransaction` 重试，其余错误仍只记日志返回 null（[notification.js:36-44](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/notification.js#L36-L44)）；新增单测分别验证“锁错误抛出”“普通错误吞掉并记录”（[notification-deadlock.test.js](file:///workspace/cc-shop-plan-cubog4ex/server/test/notification-deadlock.test.js)） |
| **G-2 迁移半失败提示** | 关闭 | 003 头部补“DDL 隐式提交、手工补齐或 DROP DATABASE 重建、不要只删版本记录”说明（[003_s4_operations.sql:1-9](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/003_s4_operations.sql#L1-L9)） |
| **G-3 非负约束** | 关闭 | 新增 `004_s4_integrity.sql`：`weight_g >= 0`、`low_stock_threshold IS NULL OR >= 0`（[004_s4_integrity.sql:7-9](file:///workspace/cc-shop-plan-cubog4ex/server/migrations/004_s4_integrity.sql#L7-L9)）；升级用例的版本序列已加 `004_s4_integrity`（[migration-verify.test.js:198-202](file:///workspace/cc-shop-plan-cubog4ex/server/test/migration-verify.test.js#L198-L202)） |
| **G-5 包邮+偏远文案** | 关闭 | 新增 `isFreeOverMet`/`isTemplateFreeShipping` 区分口径；包邮达成且偏远加价时不再显示“已满足包邮条件”，改显示“偏远地区加价 ¥x（运费仅含偏远加价）”（[freight.js:70-116](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/freight.js#L70-L116)）；Cart/Checkout 的“免运费”判定改为 `freightCents === 0`（[Cart.vue:205-210](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/Cart.vue#L205-L210)） |
| **G-6 缺重量提示** | 关闭 | 新增 `weightMissingText`，按重量模板且总重量为 0 时提示“按 0 计，补全重量后重新计算”（[freight.js:116-120](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/freight.js#L116-L120)），Cart/Checkout 均展示 |
| **D-1 模板包邮冲突** | 关闭 | 模板本身包邮（无门槛）不再显示“已满足包邮条件”，差额函数对无门槛返回 null（[freight.js:80-102](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/freight.js#L80-L102)）；前端用例覆盖 D-1 两种场景 |
| **D-2 购物车 weight_g** | 关闭 | `/api/cart` 查询补 `p.weight_g`（[cart.js:11-14](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/cart.js#L11-L14)），GET/POST/PUT/DELETE 均复用 `getCart` 返回；Cart/Checkout 汇总重量并作为 `weightGram` 传入报价，watch 也加入重量（[Cart.vue:35-68](file:///workspace/cc-shop-plan-cubog4ex/client/src/views/Cart.vue#L35-L68)）；用例验证取商品当前值、改重后即时生效、未配置为 0（[cart-weight.test.js](file:///workspace/cc-shop-plan-cubog4ex/server/test/cart-weight.test.js)） |
| **CI 冒烟断言** | 关闭 | 404 断言改用 `curl -sS -o` + `%{http_code}`，同时校验 HTTP 404 与 body 含 `"code":404`，避免 `-f` 在预期 404 下不输出响应体导致假失败（[ci.yml:107-116](file:///workspace/cc-shop-plan-cubog4ex/.github/workflows/ci.yml#L107-L116)）；`b3e7a19` 为 `10982a5` 祖先，且与 `origin/main` 的 `ci.yml` 逐字节一致 |

## 3. 累计退款状态机与并发复核

- 不变量：同一订单行 `SUM(refund_cents WHERE status IN ('refunded','closed')) <= 实付`，创建与审批两处都校验，审批处再以 `WHERE status='applied'` 做状态守卫。
- 锁顺序：创建/审批都先锁 `order_items` 同一行，再读累计值，最后写 `after_sales`；与订单创建（只更新 `products`、插入新 `order_items`）、售后其它流转（只更新 `after_sales`）不构成环形等待，未发现死锁路径。
- 可达性推演：`approved` 的退货单不参与累计，但 `ACTIVE_AFTER_SALE_STATUSES` 会阻塞同商品重开；同一售后并发双审时第二个因 `affectedRows=0` 返回 409；不同售后并发审批因唯一活跃键不可能同时为 `applied`。**未发现累计超退路径。**
- 无回归：全额退款后重开改 400、部分退款仍可重开且上限为剩余额度，旧 AC-AS-11/14 语义已同步更新并有用例。

## 4. 004 迁移对旧库的兼容与幂等

- **兼容**：`products.weight_g`（003 新增，默认 0）与 `low_stock_threshold`（可空）在写入侧已分别由 0~1,000,000、0~1,000,000 的整数校验约束（[admin.js:66-83](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/admin.js#L66-L83)），历史数据必然满足新 CHECK；001→002→003→004 的升级用例通过。
- **幂等**：004 与 001~003 一致，依赖 `schema_migrations` 只执行一次；重复执行会在“约束已存在”处失败，属已知口径，文件头已写明半失败恢复方式，符合上轮 G-2 处理。
- **顺序**：仅在 003 之后执行（列已存在），全新库按序应用；容器镜像复制整个 `migrations` 目录，部署侧无需额外动作。

## 5. 购物车 weight_g 与运费/下单一致性

- 数据源同源：购物车、下单事务内的购物车查询、报价接口都读 `products.weight_g`；下单 `weightGrams = Σ weight_g × quantity`，与前端 `totalWeightGram` 公式一致（[orders.js:79-90](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/orders.js#L79-L90)）。
- 展示与落库一致：前端仅在总重量 >0 时传 `weightGram`，后端缺省即为 0，两侧对“未配重量”的取值相同；`orders.freight_cents` 仍由服务端重算，报价只作展示。
- 契约：v2 购物车出参补 `weight_g`，v3 §8 说明“随 cart 各方法返回、未配置为 0”（`docs/contracts` 两处已更新，且与共享目录逐字节一致）。

## 6. 部署与 CI / 合入条件

- `origin/main` 与 `10982a5` 的 `.github/workflows/ci.yml` **完全一致**；`git merge-tree` 无冲突标记，S4 分支未改动 main 上其它文件。
- deploy job：compose 配置校验 → 构建 → 三容器 healthy → 冒烟 → JSON 404 → 空/占位 JWT 拒绝启动，链路完整；本次修复的 404 断言逻辑正确。
- 镜像仍复制 `migrations/` 并在启动前跑迁移，004 会随镜像自动应用；仅 web 对外、非 root、密钥必填等 S2/S3 结论未被本轮改动破坏。

## 7. 契约与实现一致性

- 累计退款：契约 §10.1 新增“已累计退款/剩余可退/并发控制”三条，出参补 `refunded_cents/refundable_cents`（契约 507、527 行），与实现一致。
- 状态机：契约图已改为“确认收货即退款并关闭”，并注明 `confirm-receipt` 不经过可观察的 `refunded` 中间态，与实现一致。
- 购物车 `weight_g`：v2、v3 契约均已补字段与取值说明，与实现一致。
- 文档入库：5 份需求/契约与共享目录逐字节一致；测试报告 v2 已登记本轮修复与新发现的 D-1/D-2。

## 8. 低风险观察（不阻塞合入）

1. [afterSale.js:79](file:///workspace/cc-shop-plan-cubog4ex/server/src/services/afterSale.js#L79)：`serializeAfterSale` 每行执行一次累计求和，管理端列表 20~100 行会产生同等数量附加查询；数据量小可接受，建议后续改为一次 `GROUP BY order_item_id` 批量注入。
2. [afterSales.js:106-107](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/afterSales.js#L106-L107)：累计求和是快照读而非锁定读；当前靠“唯一活跃售后 + 状态守卫 + 订单行 X 锁”保证不超退，但极端交错下可能创建出一张“审批时必被拒”的重开单。建议 SUM 使用锁定读，或该事务用 READ COMMITTED。
3. [freight.js:66-68](file:///workspace/cc-shop-plan-cubog4ex/client/src/utils/freight.js#L66-L68)：是否“按重量模板”依赖模板名正则（`重量|weight`），模板改名会丢失缺重量提示；建议报价出参直接返回 `calc_type`。
4. 契约 refund_only 状态图仍写作 `refunded → closed` 两步，实现为同一事务一步 `closed`；行为不可观察，建议在图注补一句“同事务合并”。
5. [freight.js:7-17](file:///workspace/cc-shop-plan-cubog4ex/server/src/routes/freight.js#L7-L17)：报价入参上限 1e9，极端大购物车（多件百万克商品）报价会 400 而下单仍可成功；建议放宽上限或给出可解释文案。

## 9. 合入结论

- 上轮 1 重要 + 6 一般全部闭环，复验新增的 D-1、D-2 已修复并有前后端用例，未发现回归或新的阻断/重要问题。
- `test/p1-s4` @ `10982a5` **建议合入 main**；合并后按常规跑一次 CI（含 deploy job）即可，无需额外数据迁移步骤（004 随启动自动应用）。
- 上述 5 条低风险观察可排入后续迭代，其中第 2 条（锁定读）建议与下一次售后相关改动一并处理。

本轮仅审计，未修改任何业务代码、迁移、测试、契约或 CI。
