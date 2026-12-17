# P1-S4 验收与整体回归报告

- 被测版本：`test/p1-s4` @ `810e126`（后端 S4 `aa7139a` + 前端 S4，契约 `docs/contracts/api-contract-v3-s4.html`）
- 测试日期：2026-12-17
- 测试环境：MySQL 8.0.43（127.0.0.1:3306，库 `cc_shop`，已 `npm run db:reset` 重置并播种）；后端 `node src/index.js`（3000）；前端 `vite`（5173）
- 测试方式：API 黑盒用例 + MySQL 数据一致性核对 + 前端浏览器冒烟

## 一、结论摘要

| 项目 | 结果 |
| --- | --- |
| 功能验收（通知/日报/疫苗/运费/低库存/售后/店员） | **31/31 通过** |
| 第 8 项整体回归（超卖/房态/停用并发/越权/金额与状态机） | **8/8 通过** |
| 后端自动化测试 `npm test`（node --test） | **86/86 通过**（25.0s） |
| 前端自动化测试 `npm test`（vitest） | **44/44 通过**（9 个测试文件） |
| 前端构建 `npm run build` | **通过**（7.24s，仅 chunk >500KB 警告） |
| 前端通知中心浏览器冒烟 | **PASS**（列表、未读标记、全部已读均正常） |

**本轮未发现阻断/严重/一般缺陷，S4 可验收。** 共记录 5 条低风险观察项（见第五节），均不影响功能与契约一致性，其中 2 条建议补契约、1 条为前端性能提示、1 条为运维提示、1 条为后端接口便利性。

## 二、基线与启动确认

| 检查 | 结果 |
| --- | --- |
| `/api/health` | 200 |
| `http://localhost:5173/` | 200（Vite v4.5.14） |
| 后端单测 | 86 pass / 0 fail |
| 前端单测 | 44 pass / 0 fail |
| 构建 | `✓ built in 7.24s` |

数据重置方式：`cd server && npm run db:reset -- --yes`（删除并重建 `cc_shop`，重新播种门店/房型/笼位/商品/演示账号），重置后需重启后端以清理连接池。

## 三、逐项验收结果

### 1) 站内通知（下单/支付、入住、离店、取消、拒单、售后进展、低库存、疫苗）

口径说明：契约 §4 定义的通知类型为 `booking_confirmed / booking_checked_in / booking_checked_out / booking_cancelled / booking_rejected / vaccine_expiring / after_sale_update / low_stock_digest`，**不含商品订单创建/支付通知**；本项“下单、支付”按**寄养预约支付（`booking_confirmed`）**口径验证，商品订单侧无通知属契约设计（见观察项 O-1）。

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| N-1 | 预约支付/入住/离店/取消/拒单/售后通知各 ≥1 条 | PASS |
| N-2 | 重复支付返回 400；同一预约每条事件（confirmed/checked_in/checked_out/cancelled/rejected）与售后单 `after_sale_update` 均**恰好 1 条**（幂等） | PASS |
| LS-2 | 低库存每日汇总同一 `dedupeKey` 重复访问只 1 条 | PASS |
| V-1 | 30/7/0/过期四类疫苗提醒每只宠物**各 1 条**，重复 `GET /pets` 不新增 | PASS |
| N-3 | 单条已读幂等（两次均 200），未读数只减 1 | PASS |
| N-4 | 全部已读后未读=0，`?unread=1` 列表 total=0 | PASS |
| N-5 | 跨用户读通知 404 | PASS |

证据：`GET /api/notifications?page=1&pageSize=50` 返回 `list/total/unread_count`；`GET /api/notifications/unread-count`；`POST /api/notifications/:id/read`、`POST /api/notifications/read-all`。

### 2) 寄养日报

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| R-1 | 门店（staff）写入成功，返回 `photo_urls` 1 张 | PASS |
| R-2 | 同日重复提交 409 | PASS |
| R-3 | 补写窗口 `[今天-3, 今天]`：`今天-3` 200，`今天-4` 400 | PASS |
| R-4 | 非法协议 `javascript:alert(1)` 400（契约允许 http/https，`http://` 200 符合 §6 描述） | PASS |
| R-5 | 用户可读（≥2 条）；跨用户 404；跨店 staff 404 | PASS |
| 补测 | 照片 0 张 / 4 张均 400（限 1~3 张）；未来日期 400；当天重复 409 | PASS |

### 3) 疫苗提醒与出参

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| V-1 | 剩余 30/7/0/已过期各触发 1 条 `vaccine_expiring`，重复访问幂等 | PASS |
| V-2 | 宠物列表 `vaccine_status`：30 天=`valid`、7 天=`expiring`、0 天=`expiring`、过期=`expired`，并含 `vaccine_days_left` | PASS |

### 4) 运费

| 用例 | 场景 | 结果 |
| --- | --- | --- |
| F-1 | 无模板 → `freight_cents=0`、`total=goods`、`free_shipping=true` | PASS |
| F-2 | 按件：首件 8 + 续件 3×2 = 1400 分，`total=11400` | PASS |
| F-3 | 按重：2.5kg → 首重 10 + 续 2×5 = 2000 分，`total=12000` | PASS |
| F-4 | 满额包邮临界：9999 分收 1200；10000 分免邮且 `free_shipping_gap_cents=0` | PASS |
| F-5 | 偏远（新疆）加收 800 分：按件 8+8=1600，`remote=true` | PASS |
| F-6 | 下单落库 `freight_cents=1900`，`total_cents=goods_cents+freight_cents` | PASS |
| F-7 | 仅退款审批自动 `closed`，退款 20000 分**不含运费** | PASS |

说明：模板字段为 `remoteRegions:[{province, surchargeCents}]`；`GET /admin/freight-templates` 的 `data` 直接是数组。

### 5) 低库存

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| LS-1 | 全局阈值 10：stock=10 命中；单品 `low_stock_threshold=3`、stock=3 命中；stock=11 不命中；已下架（`off_shelf`、stock=1）不命中 | PASS |
| LS-2 | 每日汇总通知幂等（连续两次访问仅 1 条 `low_stock_digest`） | PASS |
| LS-3 | `/admin/stock-alerts/summary` 的 `count` 与列表 `total` 一致，`threshold_default=10` | PASS |

### 6) 售后

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| AS-1 | 退货退款：审批后 `approved`；运单号 `12` → 400，`SF1234567890` → 200 且回写 | PASS |
| AS-2 | 确认收货直接 `closed`（终态）；对已 closed 单调用 `/close` → 400 | PASS |
| AS-3 | `closed` 不占唯一键，可对同一订单行重新申请（200） | PASS |
| F-7 | 仅退款审批自动 `closed` 且写 `refunded_at`，退款金额不含运费 | PASS |

### 7) 店员账号

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| ST-1 | 新增店员可登录，`store_id=1` | PASS |
| ST-2 | staff 调用 `/admin/*` → 403 | PASS |
| ST-3 | 修改门店归属为 2 生效 | PASS |
| ST-4 | 停用后旧 token 访问 `/staff/*` → 立即 401 | PASS |
| ST-5 | 列表反映 `status=disabled` 与 `store_id=2` | PASS |

### 8) 整体回归

| 用例 | 验证点 | 结果 |
| --- | --- | --- |
| G-1 | 库存 3，两用户并发各下单 2 件：仅 1 单成功，最终库存 1，无负库存 | PASS |
| G-2 | 房型 1 笼位，两用户并发预约同一晚：仅 1 单成功，当日 `available_count=0`，有效预约数 1 | PASS |
| G-3 | 门店停用与新预约并发：停用成功则新预约 400（含停用后再预约）；预约先行则停用被 409 拦截，二者互斥一致 | PASS |
| G-4 | 越权访问他人订单详情/支付/取消、购物车项删除、预约详情、对他人订单行申请售后 → 全部 404 | PASS |
| G-5 | `total=goods+freight`；`pending→completed` 400；重复支付 400；已支付订单取消 400；已支付订单可正常申请售后 | PASS |
| G-6 | staff 访问 `/admin/stores` → 403 | PASS |
| G-7 | DB 全表无 `stock<0`、无 `available_count<0` | PASS |

前端 UI 冒烟（5173）：demo 登录成功 → `/notifications` 显示 15 条通知（售后进度、已入住、预约已确认、疫苗提醒、已拒单、已取消、已离店等类型标签与未读标记）→ 点击“全部已读”后提示“已全部标记为已读”，未读计数清零、按钮置灰。

![全部已读前](s4-notifications-before.jpg)
![全部已读后](s4-notifications-after.jpg)

## 四、缺陷与风险清单（按归属）

**本轮无缺陷需要开发修复。** 以下为观察项/建议，均不影响验收：

| 编号 | 级别 | 归属 | 描述 | 影响 | 建议 |
| --- | --- | --- | --- | --- | --- |
| O-1 | 提示 | 契约/产品 | 契约 §4 通知类型不含商品订单创建/支付；本报告“下单/支付”按寄养预约支付口径验证 | 若业务期望商品订单也有站内通知，当前会缺失 | 明确商品订单是否需要通知，需要则补契约与前后端 |
| O-2 | 低 | 契约文档 | 商品状态枚举实际为 `on_sale / off_shelf`，契约未列出枚举，易被误用为 `off_sale`（返回 400） | 联调成本 | 在契约商品接口处补状态枚举 |
| O-3 | 低 | 后端/运维 | 疫苗提醒为惰性扫描，仅在用户访问 `GET /pets` 时生成；无访问不产生提醒 | 提醒时效依赖访问 | 契约已说明；如需准时提醒应加定时任务 |
| O-4 | 低 | 前端 | 构建存在单 chunk >500KB 警告 | 首屏体积 | 后续可用动态 import/manualChunks 优化 |
| O-5 | 低 | 后端 | 无 `GET /admin/stores/:id`，门店详情需从 `GET /admin/stores` 列表查找 | 接口便利性 | 需要时补充详情接口；当前前端未依赖 |

另有口径确认（非缺陷）：寄养日报照片协议按契约允许 `http/https` 绝对链接，`javascript:`/相对路径返回 400；`GET /boarding/bookings` 与日报列表均返回 `{ list }` 结构。

## 五、复现与证据

### 运行方式

```bash
# 后端（需 MySQL 8，库 cc_shop）
cd server && npm run db:reset -- --yes && node src/index.js
# 前端
cd client && npm run dev
# 单测/构建
cd server && npm test          # 86/86
cd client && npm test          # 44/44
cd client && npm run build     # 通过
```

### 关键复现用例（curl 形态）

- 通知未读：`GET /api/notifications/unread-count`；`POST /api/notifications/:id/read` 连续两次均 200，未读数只减 1；跨用户 `GET /api/notifications/:id` → 404。
- 日报窗口：`POST /api/staff/boarding/bookings/:id/daily-reports`，`reportDate=今天-3` → 200，`今天-4` → 400；同日重复 → 409；`photoUrls` 为空或 4 张 → 400。
- 运费：`GET /api/freight/quote?goodsCents=9999` → `freight_cents=1200`，`goodsCents=10000` → 0。
- 低库存：将商品 `stock` 设为 10（阈值默认 10）命中，设 11 不命中；`status=off_shelf` 不命中；连续访问 `/api/admin/stock-alerts` 汇总通知只 1 条。
- 售后终态：`POST /api/admin/after-sales/:id/confirm-receipt` → `status=closed`，再 `POST /api/admin/after-sales/:id/close` → 400。
- 店员停用：新增 staff 登录取得 token → `PUT /api/admin/staff/:id {status:'disabled'}` → 旧 token 访问 `/api/staff/boarding/bookings` → 401。

### 证据与脚本

- 功能验收脚本：`/tmp/s4-features.cjs` → 输出 `/tmp/s4-out.txt`（31/31）。
- 回归脚本：`/tmp/s4-regression.cjs` → 输出 `/tmp/s4-reg-out.txt`（8/8）。
- 截图：`test-report/s4-notifications-before.jpg`、`test-report/s4-notifications-after.jpg`。
- 脚本为临时验收脚本，未入库；如需纳入 `server/test` 或 `client/test`，需另行确认数据隔离与清理策略。

## 六、限制与未覆盖

- 未做真实文件上传（契约明确照片仅 URL）。
- 未压测长时间并发，仅做双请求竞态验证。
- 疫苗提醒只验证惰性扫描触发，未验证跨日 0 点边界（阈值 30/7/0 已按日期差值覆盖）。
- 商品订单侧的通知能力未验证（契约未定义，见 O-1）。
