# P1-S4 审计修复定向复验报告（v2）

- 被测版本：`test/p1-s4` @ `f33205d`（后端修复 `12d373f`、前端修复 `4d8f151`，契约 `docs/contracts/api-contract-v3-s4.html`）
- 测试日期：2026-12-17
- 测试环境：MySQL 8.0.43（127.0.0.1:3306，库 `cc_shop` 已 `db:reset` 重置并播种 4 个迁移）；后端 `node src/index.js`（3000）；前端 `vite`（5173）
- 测试方式：API 黑盒用例 + MySQL 数据一致性核对 + 旧库迁移演练 + 浏览器页面验证

## 一、结论

| 验收项 | 结果 |
| --- | --- |
| 基线：后端单测 | 91/91 通过（27.4s） |
| 基线：前端单测 | 47/47 通过（9 个文件） |
| 基线：前端构建 | 通过（8.59s，仅 chunk >500KB 警告） |
| 1) S4-A1 累计退款 | **8/8 通过** |
| 2) 通知死锁 | **通过**（单测 2/2，代码路径确认） |
| 3) 004 迁移 | **6/6 通过** |
| 4) 前端 G-5 / G-6 | **通过**（单测 + 浏览器页面验证），发现 1 个前端低风险缺陷、1 个跨端中风险缺陷 |
| 5) 冒烟主链路 | **2/2 通过** |

**审计修复项本身全部按预期生效，S4 可继续推进。** 复验过程中新发现 2 个缺陷（1 中 1 低）和 1 条遗留风险，建议本轮或下一轮修复；其中 `D-2` 会导致按重量模板的运费在购物车/结算被低估为 0，建议优先处理。

## 二、逐项复验结果

### 1) S4-A1 累计退款（8/8）

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| A1-1 | 订单行实付 100 元，部分退款 60 元 → 售后 `closed`；DB 累计退款 6000；详情 `refunded_cents=6000`、`refundable_cents=4000` | PASS |
| A1-2 | `closed` 后在 7 天内重开 → 200，状态 `applied` | PASS |
| A1-3 | 重开后审批 50 元 > 剩余可退 40 元 → 400，提示含「剩余可退 ¥40.00」 | PASS |
| A1-4 | 按剩余 40 元审批 → 200 `closed`，累计退款 10000，`refundable_cents=0` | PASS |
| A1-5 | 全额退完再重开 → 400「该商品行已全额退款，不能重复申请」 | PASS |
| A1-6 | 同一售后单两笔并发审批 40 元：仅 1 笔 200，累计 10000，未超实付 | PASS |
| A1-7 | 同一售后单两笔并发审批 100 元：只退 1 次（累计 10000） | PASS |
| A1-8 | 用户售后列表每项均返回 `refunded_cents` / `refundable_cents` | PASS |

实现要点（已核对）：`afterSales.js` 创建时、`admin.js` 审批时都先 `SELECT ... FOR UPDATE` 锁订单行，再按 `sumRefundedCents`（状态 `refunded`/`closed`）计算剩余可退；`serializeAfterSale` 统一补出 `refunded_cents`、`refundable_cents`。并发用例证明行锁 + 状态守卫使重复审批只成功一次。

### 2) 通知死锁

- 单测 `server/test/notification-deadlock.test.js`：**2/2 通过**。
- 代码核对：`notify()` 遇 `1213/1205`（`ER_LOCK_DEADLOCK` / `ER_LOCK_WAIT_TIMEOUT`）会向上抛出，交由 `withTransaction`（`retries=2`）重试；其他通知写入异常仍 `console.error` 后返回 `null`，不阻断主业务。
- 运行态未强行构造死锁（按要求由单测覆盖），冒烟主链路中通知写入均正常（SM-1/SM-2 期间通知落库，未影响支付/退款/入住/离店）。

### 3) 004 迁移（6/6）

构造旧库 `cc_mig_legacy`：手工应用 `001~003` 并写入 `schema_migrations(001~003)`，再执行 `DB_NAME=cc_mig_legacy npm run db:migrate`。

```
[migrate] 发现 4 个迁移，已记录 3 个，待应用 1 个
[migrate] 应用迁移 004_s4_integrity
[migrate] 数据库结构已是最新：001_init, 002_money_unsigned_checks, 003_s4_operations, 004_s4_integrity
```

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| M-1 | 版本表保留 001~003 并新增 004 | PASS |
| M-2 | `products` 登记 `chk_products_weight_g`、`chk_products_low_stock_threshold` 两条 CHECK | PASS |
| M-3 | `weight_g = -1` → `ER_CHECK_CONSTRAINT_VIOLATED` | PASS |
| M-4 | `low_stock_threshold = -1` → `ER_CHECK_CONSTRAINT_VIOLATED` | PASS |
| M-5 | `weight_g = 0`、`low_stock_threshold = NULL` 合法 | PASS |
| M-6 | 重复 `db:migrate` 幂等（待应用 0 个） | PASS |

`cc_shop` 主库在 `db:reset` 后同样显示 4 个迁移全部记录，业务库与旧库升级路径一致。

### 4) 前端 G-5 / G-6

单测（vitest）已新增并通过：

- G-5：包邮达成 + 偏远加价时 `freeShippingGapText` 返回空，`remoteSurchargeText` 返回「偏远地区加价 ¥8.00（运费仅含偏远加价）」；非偏远达成门槛时才显示「已满足包邮条件」。
- G-6：`weightMissingText` 在按重量模板且未带重量时返回「未填写重量，运费按 0 计；补全商品重量后按模板重新计算」，带 1500g 时为空。

浏览器页面验证：

| 场景 | 数据准备 | 期望 | 结果 |
| --- | --- | --- | --- |
| G-5 | 默认 `free_over` 模板（满 100 元包邮，新疆加收 800 分），购物车商品 120 元，省份=新疆 | 只显示「偏远地区加价 ¥8.00（运费仅含偏远加价）」，不出现「已满足包邮条件」 | PASS（`test-report/cart_xinjiang.jpg`） |
| G-6 | 默认 `by_weight` 模板（首重 10 元/续重 5 元），购物车商品未带重量 | 显示「未填写重量，运费按 0 计…」 | PASS（`test-report/cart_freight.jpg`） |

![G-5 新疆包邮+偏远](cart_xinjiang.jpg)
![G-6 按重量缺重量提示](cart_freight.jpg)

页面同时暴露 2 个新问题，见第四节 D-1、D-2。

### 5) 冒烟主链路（2/2）

| 用例 | 链路 | 结果 |
| --- | --- | --- |
| SM-1 | 下单（商品 88 元 + 运费）→ 支付 `paid` → 申请仅退款 → 审批全额 88 元 → 售后 `closed`、`refund_cents=8800`、`refundable_cents=0`；`total=goods+freight` | PASS |
| SM-2 | 创建房型/宠物 → 预约 → 支付定金 `confirmed` → 入住 `checked_in` → 当日离店 `checked_out` → 结清尾款（`balance_paid=balance`）→ 完成 `completed` | PASS |

## 三、变更核对

| 修复点 | 实现核对 | 结论 |
| --- | --- | --- |
| 累计退款上限 | 创建/审批均锁订单行后计算历史累计；`closed` 计入已退；重开与全额拦截生效 | 符合 |
| 通知死锁 | 死锁/锁等待错误上抛交给事务重试，其他错误仍降级不影响主流程 | 符合 |
| 004 迁移 | 新增两条 CHECK，版本记录 004，旧库增量升级成功、可重复执行 | 符合 |
| G-5 文案口径 | 包邮达成且偏远加价时抑制包邮文案，只留偏远加价金额说明 | 符合 |
| G-6 缺重量提示 | 按重量模板且无重量时给出「按 0 计」提示 | 符合（提示正确，底层重量数据缺失见 D-2） |

## 四、缺陷与归属

| 编号 | 级别 | 归属 | 描述 | 复现步骤 | 期望 / 实际 | 影响 |
| --- | --- | --- | --- | --- | --- | --- |
| D-2 | **中** | 后端（`server/src/routes/cart.js`），前端已按新字段消费 | `GET /api/cart` 未返回 `weight_g`，前端 `Cart.vue` / `Checkout.vue` 的 `totalWeightGram` 恒为 0，导致：① 按重量模板时**始终按 0 计运费**（即使商品已配置重量）；② G-6 提示「未填写重量」对已配置重量的商品也误报 | 1. 管理员创建商品 `weight_g=500`；2. 加入 demo 购物车；3. `GET /api/cart` → 商品项字段为 `{id,product_id,quantity,name,price_cents,stock,image_url}`，**无 `weight_g`**；4. 报价 `GET /api/freight/quote?goodsCents=12000&count=1`（不传重量）→ `freight_cents=0`；传 `weightGram=500` → `freight_cents=1000`；5. 购物车页面显示「运费 免运费」+「未填写重量」 | 应返回重量并按 500g 计 10 元运费且不显示缺重量提示 / 实际 0 元且提示缺重量 | 按重量模板订单运费少收；提示误导。属于「前端修复依赖后端未提供字段」的跨端契约缺口 |
| D-1 | 低 | 前端（`client/src/utils/freight.js`） | 非满额包邮模板（如 `by_weight`）运费为 0 时，`freeShippingGap()` 在 `freeShipping=true` 时直接返回 0，页面同时出现「已满足包邮条件」与「未填写重量，运费按 0 计」 | 使用 `by_weight` 默认模板，购物车商品无重量 → 运费 0 → 页面文案区同时出现「已满足包邮条件」与缺重量提示（见 `cart_freight.jpg`） | 仅在有包邮门槛的模板下显示「已满足包邮条件」/ 实际按重量模板也显示 | 文案口径混淆，非金额问题 |
| D-3 | 低（遗留风险） | 后端/契约 | 前端通过 `rule_name` 是否含「重量/weight」判断按重量模板，模板命名变化即失效；报价出参无 `calc_type` | 将按重量模板命名为「默认运费A」→ 缺重量提示不再出现 | 建议报价出参增加 `calc_type`，前端按类型判断 / 当前依赖名称 | 模板改名后 G-6 提示失效 |

缺陷均非本轮审计修复引入的回归：D-2 为既有数据缺口（本次前端修复消费了该字段才显性化），D-1 为 G-5/G-6 文案逻辑的边界遗漏。

## 五、遗留与建议

1. **D-2（中）优先修**：`/api/cart` 查询补 `p.weight_g`，并在前端按商品重量汇总传 `weightGram`；补一条购物车重量字段的接口测试。
2. **D-1（低）**：`freeShippingGap()` 仅在 `quote.freeOverCents` 存在时返回 0；无门槛模板返回 `null`。
3. **D-3（低）**：报价接口返回 `calc_type`，前端不用模板名做类型推断；或统一模板命名规范。
4. 上一版报告的低风险观察项仍有效：商品订单无站内通知（契约未定义）、商品状态枚举未入契约、疫苗提醒为惰性扫描、前端 chunk >500KB、缺少 `GET /admin/stores/:id`。
5. 临时验收脚本未入库：`/tmp/s4a1.cjs`、`/tmp/s4-mig.cjs`、`/tmp/s4-smoke.cjs`；如需长期回归，建议迁入 `server/test`（独立 schema）并补充购物车重量字段用例。

## 六、附：关键环境命令

```bash
# 数据库/迁移
cd server && npm run db:reset -- --yes
DB_NAME=cc_mig_legacy npm run db:migrate     # 旧库增量升级演练
# 服务
cd server && node src/index.js                # 3000
cd client && npm run dev -- --host 0.0.0.0    # 5173
# 测试
cd server && npm test                         # 91/91
cd client && npm test && npm run build        # 47/47 + build
```
