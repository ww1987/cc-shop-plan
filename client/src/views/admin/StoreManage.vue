<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createStore, listAdminStores, removeStore, updateStore } from '../../api/adminStores';
import { safeExternalUrl } from '../../utils/url';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const storeStatusMap = {
  active: { label: '营业中', tone: 'green' },
  inactive: { label: '已停用', tone: 'neutral' },
};

const stores = ref([]);
const loading = ref(false);
const loadError = ref(false);
const saving = ref(false);
const dialogVisible = ref(false);
const editingId = ref(null);
const formError = ref('');
const formRef = ref();
const form = reactive({
  name: '',
  address: '',
  phone: '',
  business_hours: '',
  description: '',
  image_url: '',
  status: 'active',
});

const dialogTitle = computed(() => (editingId.value ? '编辑门店' : '新增门店'));

// 门店地址必填（trim 后非空，≤200）；地址为空时保存按钮禁用，并由表单项给出字段级提示
const ADDRESS_MAX = 200;
const rules = {
  name: [{ required: true, message: '请填写门店名称', trigger: 'blur' }],
  address: [
    { required: true, message: '请填写门店地址（必填）', trigger: ['blur', 'change'] },
    { max: ADDRESS_MAX, message: `门店地址最多 ${ADDRESS_MAX} 个字符`, trigger: ['blur', 'change'] },
  ],
};
const canSubmit = computed(() => {
  const address = form.address.trim();
  return Boolean(form.name.trim() && address && address.length <= ADDRESS_MAX);
});

function emptyForm() {
  return {
    name: '',
    address: '',
    phone: '',
    business_hours: '',
    description: '',
    image_url: '',
    status: 'active',
  };
}

async function fetchStores() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listAdminStores();
    stores.value = data.list || [];
  } catch (e) {
    stores.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  Object.assign(form, emptyForm());
  editingId.value = null;
  formError.value = '';
  dialogVisible.value = true;
  formRef.value?.clearValidate();
}

function openEdit(row) {
  Object.assign(form, emptyForm(), {
    name: row.name || '',
    address: row.address || '',
    phone: row.phone || '',
    business_hours: row.business_hours || '',
    description: row.description || '',
    image_url: row.image_url || '',
    status: row.status || 'active',
  });
  editingId.value = row.id;
  formError.value = '';
  dialogVisible.value = true;
  formRef.value?.clearValidate();
}

async function submit() {
  formError.value = '';
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  if (form.image_url.trim() && !safeExternalUrl(form.image_url)) {
    formError.value = '门店图片需为 http:// 或 https:// 开头的链接';
    return;
  }
  saving.value = true;
  try {
    if (editingId.value) {
      await updateStore(editingId.value, { ...form });
      ElMessage.success('门店信息已更新');
    } else {
      await createStore({ ...form });
      ElMessage.success('门店已创建');
    }
    dialogVisible.value = false;
    await fetchStores();
  } catch (e) {
    formError.value = e.response?.data?.message || '保存失败，请稍后重试';
  } finally {
    saving.value = false;
  }
}

async function toggleStatus(row) {
  const next = row.status === 'active' ? 'inactive' : 'active';
  const action = next === 'inactive' ? '停用' : '启用';
  const confirmed = await ElMessageBox.confirm(
    next === 'inactive'
      ? `停用后该门店将从用户端门店列表隐藏，已有预约不受影响。确认${action}「${row.name}」？`
      : `确认${action}「${row.name}」？`,
    `${action}门店`,
    { type: 'warning', confirmButtonText: `确认${action}`, cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await updateStore(row.id, { status: next });
    ElMessage.success(`门店已${action}`);
    await fetchStores();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

async function remove(row) {
  const confirmed = await ElMessageBox.confirm(
    `删除后不可恢复；若门店下有房型或预约，需先处理关联数据。确认删除「${row.name}」？`,
    '删除门店',
    { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await removeStore(row.id);
    ElMessage.success('门店已删除');
    await fetchStores();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

onMounted(fetchStores);
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Stores</p>
        <h1 class="admin-title">门店管理</h1>
        <p class="page-sub">共 {{ stores.length }} 家门店 · 支持基础信息维护与启停用</p>
      </div>
      <div class="head-actions">
        <el-button @click="fetchStores">刷新列表</el-button>
        <el-button type="primary" @click="openCreate">新增门店</el-button>
      </div>
    </header>

    <LoadingSkeleton v-if="loading && !stores.length" variant="rows" :count="3" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="门店加载失败，请重试"
      hint="请确认后端已提供 /api/admin/stores，或稍后重试。"
    >
      <el-button type="primary" @click="fetchStores">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!stores.length"
      mark="店"
      title="还没有门店"
      hint="新增门店后即可在房型中关联，并在用户端展示门店列表。"
    >
      <el-button type="primary" @click="openCreate">新增门店</el-button>
    </EmptyState>

    <el-table v-else :data="stores" row-key="id">
      <el-table-column label="门店" min-width="170">
        <template #default="{ row }">
          <div class="cell-stack">
            <span class="cell-name">{{ row.name }}</span>
            <span class="cell-meta">{{ row.business_hours || '营业时间未填写' }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="地址" min-width="200">
        <template #default="{ row }">
          <span v-if="row.address" class="cell-address">{{ row.address }}</span>
          <el-tag v-else size="small" type="warning" effect="plain" class="cell-address-missing">
            地址待补全
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="联系电话" width="130">
        <template #default="{ row }">
          <span class="cell-phone">{{ row.phone || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="92">
        <template #default="{ row }">
          <StatusTag :status="row.status" :map="storeStatusMap" />
        </template>
      </el-table-column>
      <el-table-column label="操作" width="188" align="right">
        <template #default="{ row }">
          <div class="row-actions">
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button link @click="toggleStatus(row)">
              {{ row.status === 'active' ? '停用' : '启用' }}
            </el-button>
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dialogVisible" :title="dialogTitle" width="540px" :close-on-click-modal="false">
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" @submit.prevent>
        <el-form-item label="门店名称" prop="name" required>
          <el-input v-model="form.name" maxlength="50" placeholder="例如：静安寺店" />
        </el-form-item>
        <el-form-item label="门店地址" prop="address" required>
          <el-input
            v-model="form.address"
            maxlength="200"
            placeholder="例如：上海市静安区愚园路 88 号"
          />
          <p class="field-hint">必填，最多 200 个字符；用户端门店列表会展示该地址。</p>
        </el-form-item>
        <div class="form-row">
          <el-form-item label="联系电话">
            <el-input v-model="form.phone" maxlength="30" placeholder="例如：021-6000 0000" />
          </el-form-item>
          <el-form-item label="营业时间">
            <el-input v-model="form.business_hours" maxlength="40" placeholder="例如：09:00-21:00" />
          </el-form-item>
        </div>
        <el-form-item label="门店简介">
          <el-input v-model="form.description" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
        <el-form-item label="门店图片链接">
          <el-input v-model="form.image_url" maxlength="500" placeholder="https://..." />
        </el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="form.status">
            <el-radio value="active">营业中</el-radio>
            <el-radio value="inactive">停用</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :disabled="!canSubmit" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
}

.head-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.cell-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cell-name {
  font-family: var(--font-display);
  font-size: 14px;
  color: var(--ink);
}

.cell-meta {
  font-size: 11.5px;
  color: var(--muted-2);
}

.cell-address {
  font-size: 12.5px;
  color: var(--ink-soft);
}

.cell-address-missing {
  font-size: 11.5px;
}

.field-hint {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted-2);
}

.cell-phone {
  font-size: 12.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.row-actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.form-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}

.form-error {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-7);
  border-radius: var(--radius-control);
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }

  .form-row {
    grid-template-columns: 1fr;
  }
}
</style>
