<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../../api';

const products = ref([]);
const categories = ref([]);
const loading = ref(false);
const dialogVisible = ref(false);
const editingId = ref(null);
const formRef = ref();

const emptyForm = () => ({
  name: '',
  description: '',
  price: 0,
  stock: 0,
  image_url: '',
  category_id: null,
});
const form = reactive(emptyForm());
const rules = {
  name: [{ required: true, message: '请输入商品名称', trigger: 'blur' }],
  price: [{ required: true, message: '请输入价格', trigger: 'blur' }],
};

async function fetchProducts() {
  loading.value = true;
  try {
    const data = await api.get('/products', { params: { pageSize: 100 } });
    products.value = data.list;
  } finally {
    loading.value = false;
  }
}

async function fetchCategories() {
  categories.value = await api.get('/categories');
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, emptyForm());
  dialogVisible.value = true;
}

function openEdit(row) {
  editingId.value = row.id;
  Object.assign(form, {
    name: row.name,
    description: row.description,
    price: row.price,
    stock: row.stock,
    image_url: row.image_url,
    category_id: row.category_id,
  });
  dialogVisible.value = true;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  if (editingId.value) {
    await api.put(`/admin/products/${editingId.value}`, { ...form });
    ElMessage.success('商品已更新');
  } else {
    await api.post('/admin/products', { ...form });
    ElMessage.success('商品已创建');
  }
  dialogVisible.value = false;
  fetchProducts();
}

async function remove(row) {
  await ElMessageBox.confirm(`确定删除商品「${row.name}」？`, '删除商品', { type: 'warning' });
  await api.delete(`/admin/products/${row.id}`);
  ElMessage.success('已删除');
  fetchProducts();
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
        <p class="page-sub">共 {{ products.length }} 件商品 · 修改保存后立即生效</p>
      </div>
      <el-button type="primary" @click="openCreate">新增商品</el-button>
    </header>

    <el-table v-loading="loading" :data="products">
      <el-table-column prop="id" label="ID" width="64">
        <template #default="{ row }">
          <span class="mono">{{ row.id }}</span>
        </template>
      </el-table-column>
      <el-table-column label="商品" min-width="240">
        <template #default="{ row }">
          <div class="product-cell">
            <el-image :src="row.image_url" fit="cover" class="cell-thumb">
              <template #error>
                <div class="thumb-fallback">{{ row.name.slice(0, 1) }}</div>
              </template>
            </el-image>
            <span class="cell-name">{{ row.name }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="category_name" label="分类" width="120">
        <template #default="{ row }">{{ row.category_name || '未分类' }}</template>
      </el-table-column>
      <el-table-column label="价格" width="110">
        <template #default="{ row }">
          <span class="cell-price">¥{{ Number(row.price).toFixed(2) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="库存" width="90">
        <template #default="{ row }">
          <span class="cell-stock" :class="{ 'is-out': row.stock <= 0 }">{{ row.stock }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="140" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑商品' : '新增商品'"
      width="520px"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="80px">
        <el-form-item label="名称" prop="name">
          <el-input v-model="form.name" />
        </el-form-item>
        <el-form-item label="分类">
          <el-select v-model="form.category_id" clearable placeholder="选择分类" style="width: 100%">
            <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="价格" prop="price">
          <el-input-number v-model="form.price" :min="0" :precision="2" :step="10" style="width: 100%" />
        </el-form-item>
        <el-form-item label="库存">
          <el-input-number v-model="form.stock" :min="0" :step="1" style="width: 100%" />
        </el-form-item>
        <el-form-item label="图片 URL">
          <el-input v-model="form.image_url" placeholder="https://..." />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="form.description" type="textarea" :rows="3" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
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

.cell-name {
  font-family: var(--font-display);
  font-size: 14px;
  color: var(--ink);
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

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }
}
</style>
