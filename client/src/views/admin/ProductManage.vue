<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createProduct,
  listAdminProducts,
  removeProduct,
  setProductStatus,
  updateProduct,
} from '../../api/admin';
import { listCategories } from '../../api/products';
import { formatCents } from '../../utils';
import { DEFAULT_LOW_STOCK_THRESHOLD, isLowStock } from '../../utils/stock';
import { PRODUCT_SPECIES, PRODUCT_STAGES, speciesLabel, stageLabel } from '../../utils/pet';

const products = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const statusFilter = ref('');
const categories = ref([]);
const loading = ref(false);
const saving = ref(false);
const dialogVisible = ref(false);
const editingId = ref(null);
const original = ref(null);
const formRef = ref();

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: 'on_sale', label: '在售' },
  { value: 'off_shelf', label: '已下架' },
];

const emptyForm = () => ({
  name: '',
  description: '',
  price: 0,
  stock: 0,
  image_url: '',
  category_id: null,
  species: 'all',
  stage: 'all',
  brand: '',
  shelf_life_days: null,
  low_stock_threshold: null,
  status: 'on_sale',
});
const form = reactive(emptyForm());
const rules = {
  name: [{ required: true, message: '请输入商品名称', trigger: 'blur' }],
  price: [{ required: true, message: '请输入价格', trigger: 'blur' }],
};

const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize)));
// 低库存（P-11）：stock ≤ 阈值（商品级覆盖，缺省全局 10）即高亮；已下架不计入
const lowStockCount = computed(() => products.value.filter((product) => isLowStock(product)).length);

function rowClassName({ row }) {
  return isLowStock(row) ? 'is-low-stock' : '';
}

function stockThresholdText(product) {
  const threshold = product.low_stock_threshold;
  return threshold === null || threshold === undefined || threshold === ''
    ? `阈值 ${DEFAULT_LOW_STOCK_THRESHOLD}（默认）`
    : `阈值 ${threshold}`;
}

function productMeta(product) {
  return [speciesLabel(product.species), stageLabel(product.stage), product.brand].filter(Boolean).join(' · ');
}

async function fetchProducts() {
  loading.value = true;
  try {
    const data = await listAdminProducts({
      page: page.value,
      pageSize,
      ...(statusFilter.value ? { status: statusFilter.value } : {}),
    });
    products.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

function selectStatus(value) {
  if (statusFilter.value === value) return;
  statusFilter.value = value;
  page.value = 1;
  fetchProducts();
}

function changePage(value) {
  page.value = value;
  fetchProducts();
}

async function fetchCategories() {
  categories.value = await listCategories();
}

function openCreate() {
  editingId.value = null;
  original.value = null;
  Object.assign(form, emptyForm());
  dialogVisible.value = true;
}

function openEdit(row) {
  editingId.value = row.id;
  Object.assign(form, {
    name: row.name,
    description: row.description,
    // 表单按元填写/提交，回填时把整数分折算成元
    price: Number((row.price_cents / 100).toFixed(2)),
    stock: row.stock,
    image_url: row.image_url,
    category_id: row.category_id,
    species: row.species || 'all',
    stage: row.stage || 'all',
    brand: row.brand || '',
    shelf_life_days: row.shelf_life_days ?? null,
    low_stock_threshold: row.low_stock_threshold ?? null,
    status: row.status === 'off_shelf' ? 'off_shelf' : 'on_sale',
  });
  original.value = JSON.parse(JSON.stringify({ ...form }));
  dialogVisible.value = true;
}

// 编辑时只提交真正变化的字段（尤其 stock），避免覆盖并发库存变动
function changedPayload() {
  const payload = {};
  for (const key of Object.keys(form)) {
    if (String(form[key] ?? '') !== String(original.value?.[key] ?? '')) {
      payload[key] = form[key];
    }
  }
  return payload;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  if (editingId.value) {
    const payload = changedPayload();
    if (!Object.keys(payload).length) {
      ElMessage.info('没有需要保存的修改');
      return;
    }
    saving.value = true;
    try {
      await updateProduct(editingId.value, payload);
      ElMessage.success('商品已更新');
      dialogVisible.value = false;
      await fetchProducts();
    } catch (e) {
      // 错误提示由请求拦截器统一处理
    } finally {
      saving.value = false;
    }
    return;
  }
  saving.value = true;
  try {
    await createProduct(form);
    ElMessage.success('商品已创建');
    dialogVisible.value = false;
    page.value = 1;
    await fetchProducts();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    saving.value = false;
  }
}

async function toggleActive(row, value) {
  try {
    const updated = await setProductStatus(row.id, value ? 'on_sale' : 'off_shelf');
    row.status = updated ? updated.status : value ? 'on_sale' : 'off_shelf';
    row.isActive = row.status === 'on_sale';
    ElMessage.success(row.isActive ? '已上架' : '已下架');
  } catch (e) {
    // 失败时开关保持原状态
  }
}

async function remove(row) {
  const confirmed = await ElMessageBox.confirm(
    `确定删除商品「${row.name}」？删除后不再展示，历史订单快照不受影响。`,
    '删除商品',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await removeProduct(row.id);
    ElMessage.success('已删除');
    if (products.value.length === 1 && page.value > 1) page.value -= 1;
    await fetchProducts();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

onMounted(() => {
  fetchProducts();
  fetchCategories();
});
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Catalog</p>
        <h1 class="admin-title">商品管理</h1>
        <p class="page-sub">
          共 {{ total }} 件商品 · 第 {{ page }} / {{ pageCount }} 页 · 修改保存后立即生效
          <template v-if="lowStockCount">
            · <span class="low-stock-note">{{ lowStockCount }} 件低库存</span>
          </template>
        </p>
      </div>
      <el-button type="primary" @click="openCreate">新增商品</el-button>
    </header>

    <div class="filter-bar" role="group" aria-label="按上架状态筛选商品">
      <button
        v-for="item in STATUS_FILTERS"
        :key="item.value"
        type="button"
        class="chip"
        :class="{ 'is-active': statusFilter === item.value }"
        :aria-pressed="statusFilter === item.value"
        @click="selectStatus(item.value)"
      >
        {{ item.label }}
      </button>
    </div>

    <el-table v-loading="loading" :data="products" :row-class-name="rowClassName">
      <el-table-column prop="id" label="ID" width="56" fixed="left">
        <template #default="{ row }">
          <span class="mono">{{ row.id }}</span>
        </template>
      </el-table-column>
      <el-table-column label="商品" min-width="230">
        <template #default="{ row }">
          <div class="product-cell">
            <el-image :src="row.image_url" :alt="row.name" fit="cover" class="cell-thumb">
              <template #error>
                <div class="thumb-fallback">{{ row.name.slice(0, 1) }}</div>
              </template>
            </el-image>
            <div class="cell-text">
              <span class="cell-name">{{ row.name }}</span>
              <span v-if="productMeta(row)" class="cell-meta">{{ productMeta(row) }}</span>
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="category_name" label="分类" width="110">
        <template #default="{ row }">{{ row.category_name || '未分类' }}</template>
      </el-table-column>
      <el-table-column label="价格" width="96">
        <template #default="{ row }">
          <span class="cell-price">{{ formatCents(row.price_cents) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="库存" width="112">
        <template #default="{ row }">
          <div class="stock-cell">
            <span class="cell-stock" :class="{ 'is-out': row.stock <= 0, 'is-low': isLowStock(row) }">
              {{ row.stock }}
            </span>
            <el-tag v-if="isLowStock(row)" size="small" type="warning" effect="plain">低库存</el-tag>
            <span class="stock-threshold">{{ stockThresholdText(row) }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="上架" width="102">
        <template #default="{ row }">
          <div class="active-cell">
            <el-switch
              :model-value="row.isActive"
              size="small"
              @change="(value) => toggleActive(row, value)"
            />
            <span class="active-text" :class="{ 'is-off': !row.isActive }">
              {{ row.isActive ? '在售' : '已下架' }}
            </span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="140" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-pagination
      v-if="total > pageSize"
      class="pager"
      layout="prev, pager, next"
      :current-page="page"
      :page-size="pageSize"
      :total="total"
      background
      @current-change="changePage"
    />

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑商品' : '新增商品'"
      width="680px"
      destroy-on-close
    >
      <el-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-position="top"
        class="product-form"
      >
        <el-form-item label="名称" prop="name" class="span-2">
          <el-input v-model="form.name" maxlength="120" />
        </el-form-item>
        <el-form-item label="分类">
          <el-select v-model="form.category_id" clearable placeholder="选择分类" style="width: 100%">
            <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="适用物种" prop="species">
          <el-select v-model="form.species" style="width: 100%">
            <el-option v-for="s in PRODUCT_SPECIES" :key="s.value" :label="s.label" :value="s.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="适用阶段">
          <el-select v-model="form.stage" style="width: 100%">
            <el-option v-for="s in PRODUCT_STAGES" :key="s.value" :label="s.label" :value="s.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="品牌">
          <el-input v-model="form.brand" maxlength="50" placeholder="如：皇家、渴望" />
        </el-form-item>
        <el-form-item label="保质期（天）">
          <el-input-number
            v-model="form.shelf_life_days"
            :min="1"
            :max="36500"
            :step="30"
            placeholder="非食品可留空"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="价格" prop="price">
          <el-input-number v-model="form.price" :min="0" :precision="2" :step="10" style="width: 100%" />
        </el-form-item>
        <el-form-item label="库存">
          <el-input-number v-model="form.stock" :min="0" :step="1" style="width: 100%" />
        </el-form-item>
        <el-form-item label="低库存阈值">
          <el-input-number
            v-model="form.low_stock_threshold"
            :min="0"
            :step="1"
            placeholder="留空使用默认 10"
            style="width: 100%"
          />
          <p class="field-hint">库存 ≤ 阈值即在商品列表高亮，留空按全局默认 {{ DEFAULT_LOW_STOCK_THRESHOLD }}。</p>
        </el-form-item>
        <el-form-item label="图片 URL" class="span-2">
          <el-input v-model="form.image_url" placeholder="https://..." />
        </el-form-item>
        <el-form-item label="描述" class="span-2">
          <el-input v-model="form.description" type="textarea" :rows="3" maxlength="2000" show-word-limit />
        </el-form-item>
        <el-form-item label="上架状态" class="span-2">
          <el-switch
            :model-value="form.status === 'on_sale'"
            @change="(value) => (form.status = value ? 'on_sale' : 'off_shelf')"
          />
          <span class="switch-label">{{ form.status === 'on_sale' ? '上架在售' : '已下架' }}</span>
          <p class="field-hint">下架后用户端列表不再展示，详情页 404 提示已下架且不可加购。</p>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 14px;
}

.chip {
  min-height: 32px;
  padding: 5px 12px;
  font-size: 12px;
  color: var(--ink-soft);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.chip:hover {
  border-color: var(--brand-600);
  color: var(--brand-700);
}

.chip.is-active {
  color: var(--surface);
  background: var(--ink);
  border-color: var(--ink);
}

.pager {
  margin-top: 16px;
  justify-content: flex-end;
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--muted-2);
}

.product-cell {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.cell-thumb {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  background: var(--paper-2);
}

.thumb-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 16px;
  color: var(--muted-2);
}

.cell-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.cell-name {
  font-family: var(--font-display);
  font-size: 14px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-meta {
  font-size: 11px;
  letter-spacing: 0.03em;
  color: var(--muted-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-price {
  font-family: var(--font-display);
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.cell-stock {
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.cell-stock.is-out {
  color: var(--accent);
}

.cell-stock.is-low {
  color: var(--el-color-warning-dark-2);
  font-weight: 600;
}

.stock-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.stock-threshold {
  font-size: 10.5px;
  color: var(--muted-2);
}

.low-stock-note {
  color: var(--el-color-warning-dark-2);
}

:deep(.is-low-stock) td {
  background: var(--el-color-warning-light-9);
}

.active-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.active-text {
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--moss);
}

.active-text.is-off {
  color: var(--muted-2);
}

.product-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 18px;
}

.product-form :deep(.el-form-item) {
  margin-bottom: 16px;
}

.product-form .span-2 {
  grid-column: 1 / -1;
}

.field-hint {
  flex: 0 0 100%;
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted-2);
}

.switch-label {
  margin-left: 10px;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: var(--muted);
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }

  .product-form {
    grid-template-columns: 1fr;
  }

  .product-form .span-2 {
    grid-column: auto;
  }
}
</style>
