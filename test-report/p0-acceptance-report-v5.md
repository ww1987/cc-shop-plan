# P0 验收与自动化测试报告 v5

- 日期：2026-12-16
- 分支：`test/p0-integration`
- 合并范围：后端 `trae/agent-6dfb844e79515dbd` @ `11547ec`（前端 `17ac046` 已于前轮合并，无新提交）
- 结论：**全部通过**。自动化测试 28/28、P0 主验收 85/85、审计修复复验 53/53、前端构建成功

## 1. 本轮交付

| 项 | 内容 |
| --- | --- |
| 测试框架 | `node:test` + `supertest`，每个测试文件独立进程 + 独立临时 SQLite（`DB_PATH`），不写仓库内 `shop.db` |
| 测试文件 | `server/test/` 下 6 个 `.test.js` 与 2 个 helper，共 28 个用例 |
| 脚本 | `server/package.json` 新增 `"test": "node --test test/*.test.js"` |
| CI | `.github/workflows/ci.yml`：Node 20，后端 `npm ci && npm test`、前端 `npm ci && npm run build` |

### 测试文件与覆盖

| 文件 | 用例数 | 覆盖不变量 |
| --- | --- | --- |
| `orders-inventory.test.js` | 5 | 下单扣库存、取消回补、库存不足不超卖、并发抢购仅一单成功、管理端库存绝对值语义（未传不改 / null 400 / 显式覆盖）、订单状态机与 `completed_at` |
| `boarding-inventory.test.js` | 8 | 房态逐晚扣减与取消回补、售满 400 + `DATE_SOLD_OUT`、价格日历 `cage_count`、可售总数上限、笼位逐晚唯一（重复选笼 409）、超期离店加收与占用延长、超期延长同步扣减房态 / 售满 409 / 未开放日期跳过、离店日期不得晚于今天、支付超时释放房态 |
| `authorization.test.js` | 3 | 订单/购物车/宠物/预约/售后越权一律 404、管理与门店接口 403、未登录 401、staff 跨门店预约/笼位/入住 404 |
| `boarding-state.test.js` | 4 | 定金 30%、尾款口径、结清后才能完成、取消退款三档（>48h / ≤48h / 当日）、入住与离店状态守卫、拒单全额退款并释放房态、未到店不退且不可提前标记 |
| `after-sale.test.js` | 5 | 7 天窗口（当日/第 7 天/第 8 天）、重复申请 409、`completed_at` 缺失拒绝、凭证仅 http/https、审批金额上限、审批人落库、审批/退款状态机、撤销后可重新申请 |
| `admin-stores.test.js` | 2 | 门店图片协议白名单、门店删除守卫（有房型/有店员 400、空店 200、不存在 404）、门店统计字段 |
| `seed-idempotency.test.js` | 1 | 删除种子笼位后重启不补回（`seed_meta` 幂等） |

## 2. 执行结果

### 2.1 自动化测试

```
$ cd server && npm test
# tests 28
# pass 28
# fail 0
```

- 运行环境：Node v22.23.4（CI 固定 Node 20）
- 数据库隔离：每个测试文件 `fs.mkdtempSync` 建临时库并在退出时清理；种子由 `seed()` 写入
- 断言直接读库校验（库存、房态 `available_count`、逐晚占用、退款金额），不只看 HTTP 状态

### 2.2 P0 主验收（实测 API）

```
===== P0 主验收：85/85 通过，0 失败 =====
```

覆盖登录与权限、商品/分类、购物车、下单与取消、订单状态机、售后全流程、可订校验、预约创建/支付/取消档位、门店入住/换笼/离店/结算/完成、后台商品/分类/订单/房型/笼位/门店管理。

### 2.3 审计修复复验（实测 API + 受控夹具）

```
===== 审计复验结果：53/53 通过，0 失败 =====
```

本轮针对 `11547ec` 语义更新了 5 条旧断言：

| 旧断言 | 新断言（本轮语义） |
| --- | --- |
| 超期离店可把离店日期登记到今天之后 | 离店日期晚于今天返回 400「实际离店日期不能晚于今天」（N-03） |
| 超期延长占用到未来日期 | 服务层 `extendCageAssignment` 延长到实际离店日并同步扣减房态（N-01），售满返回 409、未开放日期跳过 |
| 陈旧 `expectedStock` 提交返回 409 | 库存按绝对值覆盖，`expectedStock` 被忽略（N-05） |

### 2.4 前端构建

```
$ cd client && npm run build
✓ built in 7.30s
```

仅有既存 chunk 体积告警（`index-*.js` 1.15 MB），非失败。

## 3. 本轮审计修复的用例固化

| 修复项 | 固化用例 |
| --- | --- |
| 超期延长同步房态（N-01） | `boarding-inventory.test.js`「超期延长占用：同步扣减房态、售满 409、未开放日期跳过」 |
| 售满 409 | 同上（服务层断言消息「后续日期笼位不足」且占用区间不变）；另有预约创建售满 400 用例 |
| 门店删除守卫 | `admin-stores.test.js`「有房型或店员归属的门店不可删除…」 |
| 凭证协议白名单 | `after-sale.test.js`「凭证地址仅允许 http/https…」 |
| 门店图片协议（N-09） | `admin-stores.test.js`「门店图片仅允许 http/https…」 |
| 离店日期上界（N-03） | `boarding-inventory.test.js`「实际离店日期不得晚于今天」 |
| 库存绝对值（N-05） | `orders-inventory.test.js`「管理端库存按绝对值设置…」 |
| 种子幂等（N-04） | `seed-idempotency.test.js` |

## 4. 观察与说明（非缺陷）

1. **超期延长扣减房态分支在 API 路径下不可达**：因 N-03 限制「实际离店日期不得晚于今天」，超期新增的夜晚必然早于今天，而房态日历自今天起开放（历史日期无 `boarding_inventory` 行），`extendCageAssignment` 会按设计跳过。该分支现由服务层用例覆盖（人工补开历史房态行后验证扣减与 409），逻辑正确但当前业务入口不会触发。
2. 门店「存在预约」删除守卫同样难以从 API 触发：预约必然引用房型，房型守卫先行命中；已通过代码审阅确认，未单独设用例。
3. 测试脚本 `/tmp/p0-regression5.mjs`、`/tmp/p0-audit5.mjs` 为临时回归脚本（不入库），仓库内以 `server/test/` 为回归基线。

## 5. 预览

- 前端：http://localhost:5173/
- 后端：http://localhost:3000/api/products
- 演示账号：`admin/admin123`、`demo/demo123`、`staff/staff123`
