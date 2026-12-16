# CC Shop

一个宠物垂类（用品 + 宠物档案）的演示电商网站。

## 技术栈

- 前端：Vue 3 + Vite + Vue Router + Pinia + Element Plus + Axios
- 后端：Node.js + Express
- 数据库：SQLite（better-sqlite3）
- 认证：JWT + bcryptjs

运行环境：Node.js >= 18（`server/package.json` 已声明 `engines`），better-sqlite3 使用 11.x，在 Node 18/20/22 均有预编译包。

## 功能

- 用户注册 / 登录 / 退出（JWT 鉴权，路由守卫）；角色：`user` / `staff` / `admin`
- 宠物档案增删改查（昵称、物种、品种、生日、体重、绝育、疫苗到期日、注意事项），严格按用户隔离
- 宠物用品：犬/猫 × 主粮/零食/玩具/清洁/牵引/保健共 12 个类目，商品含适用物种、阶段、品牌、保质期
- 商品列表、关键词搜索、分类筛选、分页、商品详情；上下架与软删除（下架商品不出现在公开列表、不可加购下单）
- 购物车增删改查（库存校验）
- 下单（地址、库存扣减、清空购物车）、模拟支付、取消订单（库存回补）
- 管理后台：商品 / 分类 / 门店增删改查、订单状态流转；门店店员可只读查看本门店存在预约的宠物档案
- 订单状态：待支付 → 已支付 → 已发货 → 已完成；待支付可取消 → 已取消（终态）
- 用户取消与管理端取消订单都会在事务内回补库存；下单使用事务内条件扣减，库存严格不为负
- 寄养服务：2 家门店、6 个房型、未来 60 天房态日历（房型 × 日期 → 可售数、单晚价格）
- 寄养可订校验（日期 / 房态余量 / 宠物归属 / 疫苗有效期 / 物种匹配）；按「晚」计价，离店日不计费
- 创建预约即在事务内逐晚占用房态（条件扣减 + 唯一约束，严格不超卖），保存逐晚价格快照与定金
- 定金模拟支付（支付窗口 30 分钟）、取消按 48 小时三档退款并释放房态；预约列表与详情按用户隔离
- 管理后台：房态日历查询与批量维护（可售总数、单晚价格）、预约列表、支付超时取消
- 寄养履约：门店确认 / 拒单 / 入住 / 换笼 / 离店 / 尾款结清 / 完成 / 未到店，状态机带守卫，终态不可再流转
- 笼位（Q-B-01 / AC-B-19）：房型下维护具体笼位，入住时必须显式指定笼位（由门店选笼接口获取空闲笼位），占用以 `(cage_id, stay_date)` 逐晚唯一约束兜底；离店 / 拒单 / 取消自动释放，支持换笼；超期离店会延长占用并校验后续日期笼位冲突
- 离店结算：尾款 = 房费总额 − 已付定金 + 超期加收（超期晚数 × 下单快照日价），未结清不可完成；实际离店日期不得晚于今天，超期新增的每一晚同步扣减房型可售数（仅今天及未来判断售满并 409，历史日期只做钳制，不阻断离店）
- 商品库存为「绝对值设置」：`PUT /api/admin/products/:id` 仅在显式提交 `stock` 时覆盖，未提交不改动（避免编辑其他字段回写旧库存）
- 售后凭证 `evidenceUrl` 仅接受 `http/https` 绝对链接（相对路径与 `javascript:`/`data:` 返回 400）
- 门店图片 `image_url` 同样仅接受 `http/https` 绝对链接
- 门店数据范围：staff 只能查看与操作本门店预约；读取宠物档案需该宠物在本门店存在履约预约（跨店统一 404）；房型、笼位与价格日历仅管理员可维护；房态总数不得超过可用笼位数
- 用品售后：按「订单 + 商品行」申请仅退款/退货退款，校验订单状态与完成后 7 天时限（自然日，含第 7 天），同一行未关闭不可重复申请
- 售后闭环：用户撤销、管理员同意（退款金额 ≤ 行实付）/ 拒绝 / 模拟退款；订单详情每个商品行携带售后摘要；用户与后台售后列表均分页

## 启动

需要两个终端：

```bash
# 终端 1：后端（http://localhost:3000）
cd server
npm install
npm run dev

# 终端 2：前端（http://localhost:5173）
cd client
npm install
npm run dev
```

首次启动后端时会自动建表并写入种子数据（`server/shop.db`）。

删除 `server/shop.db`、`server/shop.db-wal`、`server/shop.db-shm` 后重启即可重置数据（WAL 模式下只删主库可能残留数据）。

### 环境变量

| 变量 | 默认值 | 说明 |
| ---- | ------ | ---- |
| `PORT` | `3000` | 后端监听端口 |
| `JWT_SECRET` | `dev-secret` | JWT 密钥。`NODE_ENV=production` 时必须显式配置非默认值，否则进程拒绝启动 |
| `CORS_ORIGIN` | `http://localhost:5173` | 允许的跨域来源，多个用英文逗号分隔 |
| `DB_PATH` | `server/shop.db` | SQLite 数据库路径；测试可指向独立临时文件或 `:memory:`，避免污染本地数据 |

## 演示账号

| 角色   | 用户名 | 密码     |
| ------ | ------ | -------- |
| 管理员 | admin  | admin123 |
| 普通用户 | demo | demo123  |
| 门店店员 | staff | staff123 |

## 目录

```
server/            Express API
  src/db.js        建表与增量迁移
  src/seed.js      种子数据（宠物类目、用品、演示账号）
  src/routes/      auth / products / categories / cart / orders / pets / staff / admin
  src/services/    订单状态流转与库存回补
client/            Vue 3 前端
  src/views/       页面（含 admin/ 管理后台）
  src/stores/      Pinia（auth / cart）
```

## API 概览

响应约定：成功为 `{ code: 0, data }`，失败为 `{ code: <HTTP 状态码>, message }`；列表分页统一为 `data: { list, total, page, pageSize }`。

| 方法 | 路径 | 说明 | 权限 |
| ---- | ---- | ---- | ---- |
| POST | /api/auth/register | 注册 | 公开 |
| POST | /api/auth/login | 登录 | 公开 |
| GET | /api/auth/me | 当前用户 | 登录 |
| GET | /api/products?search=&category=&page=&pageSize= | 商品列表（仅上架） | 公开 |
| GET | /api/products/:id | 商品详情（下架返回 404） | 公开 |
| GET | /api/categories | 分类列表（product_count 仅计上架） | 公开 |
| GET/POST | /api/cart | 购物车查询 / 添加（下架商品拒绝） | 登录 |
| PUT/DELETE | /api/cart/:id | 修改数量 / 删除 | 登录 |
| GET/POST | /api/pets | 我的宠物列表 / 新增 | 登录 |
| GET/PUT/DELETE | /api/pets/:id | 宠物详情 / 修改 / 删除 | 登录 |
| GET | /api/staff/pets/:id | 门店侧宠物档案（含健康备注） | staff / admin |
| GET | /api/stores | 可售门店列表（房型数、最低日价） | 公开 |
| GET | /api/stores/:id、/api/stores/:id/room-types | 门店详情（含房型）/ 门店房型列表 | 公开 |
| GET | /api/room-types/:id | 房型详情（含门店摘要） | 公开 |
| GET | /api/room-types/:id/calendar?from=&to= | 房态日历（房型 × 日期可售数与价格，最多 60 天） | 公开 |
| GET | /api/boarding/availability?roomTypeId=&petId=&checkIn=&checkOut= | 寄养可订校验（日期/房态/疫苗/物种） | 登录 |
| GET/POST | /api/boarding/bookings | 我的预约列表（分页）/ 创建预约（占用房态、价格快照） | 登录 |
| GET | /api/boarding/bookings/:id | 预约详情（含逐晚明细与取消政策） | 登录 |
| GET | /api/boarding/bookings/:id/cancel-quote | 取消前退款预览（48 小时三档） | 登录 |
| POST | /api/boarding/bookings/:id/pay、/cancel | 支付定金 / 取消（分档退款并释放房态，仅待支付与已确认可取消） | 登录 |
| GET | /api/staff/boarding/bookings?page=&pageSize=&status=&from=&to= | 门店预约列表（staff 限本门店） | staff / admin |
| GET | /api/staff/boarding/bookings/:id | 门店预约详情（含笼位历史、入住与结算信息） | staff / admin |
| POST | /api/staff/boarding/bookings/:id/confirm、/reject | 门店确认（记录时间）/ 拒单（必填原因，退定金并释放房态） | staff / admin |
| POST | /api/staff/boarding/bookings/:id/check-in、/change-cage | 入住登记（疫苗校验 + 分配/换笼位） | staff / admin |
| POST | /api/staff/boarding/bookings/:id/check-out、/settle-balance、/complete、/no-show | 离店结算（尾款 + 超期加收）/ 尾款结清 / 完成 / 未到店 | staff / admin |
| GET | /api/admin/boarding/room-types?storeId= | 房型列表（含笼位数与未结束预约数） | 管理员 |
| POST/PUT | /api/admin/boarding/room-types、/api/admin/boarding/room-types/:id | 新增房型（自动生成笼位并开放房态）/ 修改房型 | 管理员 |
| GET/POST | /api/admin/boarding/cages?roomTypeId=、/api/admin/boarding/cages | 笼位列表（含当前占用）/ 新增笼位（同步房态） | 管理员 |
| PUT/DELETE | /api/admin/boarding/cages/:id | 修改笼位状态（同步房态）/ 删除无历史占用笼位 | 管理员 |
| GET | /api/admin/after-sales?page=&pageSize=&status= | 全部售后单（分页，含用户与订单号） | 管理员 |
| POST | /api/admin/after-sales/:id/approve | 审批通过（退款金额 ≤ 行实付） | 管理员 |
| POST | /api/admin/after-sales/:id/reject | 拒绝（必填原因） | 管理员 |
| POST | /api/admin/after-sales/:id/refund | 执行模拟退款 | 管理员 |
| POST | /api/orders | 下单 | 登录 |
| GET | /api/orders?page=&pageSize=&status= | 订单列表（分页） | 登录 |
| GET | /api/orders/:id | 订单详情（每个商品行含售后摘要） | 登录 |
| POST | /api/after-sales | 申请售后（订单行、类型、原因、凭证） | 登录 |
| GET | /api/after-sales?page=&pageSize=&status= | 我的售后列表（分页） | 登录 |
| GET | /api/after-sales/:id | 售后详情（本人隔离） | 登录 |
| POST | /api/after-sales/:id/cancel | 撤销售后申请（仅待处理） | 登录 |
| POST | /api/orders/:id/pay、/cancel | 模拟支付 / 取消（回补库存） | 登录 |
| GET | /api/admin/products?page=&pageSize=&status= | 全部商品（含下架/已删除） | 管理员 |
| POST | /api/admin/products | 新增商品（垂类属性可选） | 管理员 |
| PUT/DELETE | /api/admin/products/:id | 修改 / 软删除商品 | 管理员 |
| POST | /api/admin/categories | 新增分类 | 管理员 |
| PUT/DELETE | /api/admin/categories/:id | 修改 / 删除分类（有商品时 409） | 管理员 |
| GET | /api/admin/orders?page=&pageSize=&status= | 全部订单（分页） | 管理员 |
| PUT | /api/admin/orders/:id/status | 订单状态流转（取消回补库存） | 管理员 |
| GET/POST | /api/admin/stores | 门店列表（含已停用，附房型/店员数）/ 新增门店 | 管理员 |
| PUT/DELETE | /api/admin/stores/:id | 修改 / 删除门店（有关联房型、预约或店员归属时 400） | 管理员 |

接口契约详见共享目录 `pet-store/api-contract-slice1.html`。
