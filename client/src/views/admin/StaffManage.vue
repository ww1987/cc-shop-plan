<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createAdminStaff,
  listAdminStaff,
  resetStaffPassword,
  updateAdminStaff,
} from '../../api/adminStaff';
import { listStoresForAdmin } from '../../api/adminStores';
import { formatDateTime } from '../../utils/datetime';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const staffStatusMap = {
  active: { label: '启用', tone: 'green' },
  disabled: { label: '已停用', tone: 'neutral' },
};

const staff = ref([]);
const stores = ref([]);
const storeError = ref(false);
const loading = ref(false);
const loadError = ref(false);
const saving = ref(false);
const resetting = ref(false);

const dialogVisible = ref(false);
const editingId = ref(null);
const formRef = ref();
const formError = ref('');
const form = reactive({
  username: '',
  email: '',
  password: '',
  storeId: null,
  status: 'active',
});

const PASSWORD_MIN = 8;
const rules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    {
      pattern: /^[A-Za-z0-9_]{3,20}$/,
      message: '用户名为 3~20 位字母、数字或下划线',
      trigger: 'blur',
    },
  ],
  email: [
    { required: true, message: '请输入邮箱', trigger: 'blur' },
    { type: 'email', message: '邮箱格式不正确', trigger: 'blur' },
  ],
  password: [
    { required: true, message: '请设置初始密码', trigger: 'blur' },
    { min: PASSWORD_MIN, message: `初始密码至少 ${PASSWORD_MIN} 位`, trigger: 'blur' },
  ],
  storeId: [{ required: true, message: '请选择所属门店', trigger: 'change' }],
};

const dialogTitle = computed(() => (editingId.value ? '编辑店员' : '新增店员'));
const activeCount = computed(() => staff.value.filter((item) => item.status === 'active').length);

async function fetchStaff() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listAdminStaff();
    staff.value = Array.isArray(data) ? data : data.list || [];
  } catch (e) {
    staff.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function fetchStores() {
  storeError.value = false;
  try {
    stores.value = await listStoresForAdmin();
  } catch (e) {
    stores.value = [];
    storeError.value = true;
  }
}

function storeOptionLabel(store) {
  return store.public_only ? `${store.name}（仅营业中）` : store.name;
}

function storeName(row) {
  if (row.store_name) return row.store_name;
  const store = stores.value.find((item) => item.id === row.store_id);
  return store?.name || (row.store_id ? `门店 #${row.store_id}` : '未绑定门店');
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, { username: '', email: '', password: '', storeId: null, status: 'active' });
  formError.value = '';
  dialogVisible.value = true;
  formRef.value?.clearValidate();
}

function openEdit(row) {
  editingId.value = row.id;
  Object.assign(form, {
    username: row.username || '',
    email: row.email || '',
    password: '',
    storeId: row.store_id ?? null,
    status: row.status || 'active',
  });
  formError.value = '';
  dialogVisible.value = true;
  formRef.value?.clearValidate();
}

async function submit() {
  formError.value = '';
  if (!editingId.value) {
    const valid = await formRef.value.validate().catch(() => false);
    if (!valid) return;
  } else if (!form.storeId) {
    formError.value = '请选择所属门店';
    return;
  }
  saving.value = true;
  try {
    if (editingId.value) {
      await updateAdminStaff(editingId.value, { email: form.email.trim(), storeId: form.storeId });
      ElMessage.success('店员信息已更新');
    } else {
      await createAdminStaff({
        username: form.username.trim(),
        email: form.email.trim(),
        password: form.password,
        storeId: form.storeId,
        status: form.status,
      });
      ElMessage.success('店员账号已创建');
    }
    dialogVisible.value = false;
    await fetchStaff();
  } catch (e) {
    formError.value = e.response?.data?.message || '保存失败，请稍后重试';
  } finally {
    saving.value = false;
  }
}

// 停用后旧 token 立即失效（后端鉴权按库校验），必须二次确认
async function toggleStatus(row) {
  const next = row.status === 'active' ? 'disabled' : 'active';
  const action = next === 'disabled' ? '停用' : '启用';
  const confirmed = await ElMessageBox.confirm(
    next === 'disabled'
      ? `停用后「${row.username}」将立即退出登录，且无法再访问门店数据。确认停用？`
      : `确认启用「${row.username}」的账号？`,
    `${action}店员账号`,
    { type: 'warning', confirmButtonText: `确认${action}`, cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await updateAdminStaff(row.id, { status: next });
    ElMessage.success(`账号已${action}`);
    await fetchStaff();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

// ---- 重置密码 ----
const resetVisible = ref(false);
const resetTarget = ref(null);
const resetForm = reactive({ password: '', confirm: '' });
const resetError = ref('');

function openReset(row) {
  resetTarget.value = row;
  resetForm.password = '';
  resetForm.confirm = '';
  resetError.value = '';
  resetVisible.value = true;
}

async function submitReset() {
  resetError.value = '';
  if (resetForm.password.length < PASSWORD_MIN) {
    resetError.value = `新密码至少 ${PASSWORD_MIN} 位`;
    return;
  }
  if (resetForm.password !== resetForm.confirm) {
    resetError.value = '两次输入的密码不一致';
    return;
  }
  resetting.value = true;
  try {
    await resetStaffPassword(resetTarget.value.id, resetForm.password);
    resetVisible.value = false;
    ElMessage.success('密码已重置，请通知店员使用新密码登录');
  } catch (e) {
    resetError.value = e.response?.data?.message || '重置失败，请稍后重试';
  } finally {
    resetting.value = false;
  }
}

onMounted(() => {
  fetchStaff();
  fetchStores();
});
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Staff</p>
        <h1 class="admin-title">店员账号</h1>
        <p class="page-sub">
          共 {{ staff.length }} 个账号 · 启用 {{ activeCount }} 个 · 停用后旧登录立即失效
        </p>
      </div>
      <div class="head-actions">
        <el-button @click="fetchStaff">刷新列表</el-button>
        <el-button type="primary" @click="openCreate">新增店员</el-button>
      </div>
    </header>

    <p v-if="storeError" class="page-warn" role="alert">
      门店加载失败，请重试；门店归属需在门店可用后设置。
      <el-button link type="primary" @click="fetchStores">重试</el-button>
    </p>

    <LoadingSkeleton v-if="loading && !staff.length" variant="rows" :count="3" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="店员账号加载失败，请重试"
      hint="请确认后端已提供 /api/admin/staff，或稍后重试。"
    >
      <el-button type="primary" @click="fetchStaff">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!staff.length"
      mark="员"
      title="还没有店员账号"
      hint="为门店创建店员后，店员即可登录门店工作台处理预约。"
    >
      <el-button type="primary" @click="openCreate">新增店员</el-button>
    </EmptyState>

    <el-table v-else :data="staff" row-key="id">
      <el-table-column label="账号" min-width="170">
        <template #default="{ row }">
          <div class="cell-stack">
            <span class="cell-name">{{ row.username }}</span>
            <span class="cell-meta">{{ row.email || '未填写邮箱' }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="所属门店" min-width="140">
        <template #default="{ row }">{{ storeName(row) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="92">
        <template #default="{ row }">
          <StatusTag :status="row.status" :map="staffStatusMap" />
        </template>
      </el-table-column>
      <el-table-column label="创建时间" width="150">
        <template #default="{ row }">
          <span class="cell-time">{{ formatDateTime(row.created_at, { fallback: '—' }) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="210" align="right">
        <template #default="{ row }">
          <div class="row-actions">
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button link @click="openReset(row)">重置密码</el-button>
            <el-button link :type="row.status === 'active' ? 'danger' : 'primary'" @click="toggleStatus(row)">
              {{ row.status === 'active' ? '停用' : '启用' }}
            </el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dialogVisible" :title="dialogTitle" width="520px" :close-on-click-modal="false">
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" @submit.prevent>
        <el-form-item label="用户名" prop="username" required>
          <el-input v-model="form.username" maxlength="20" :disabled="Boolean(editingId)" placeholder="登录用户名" />
        </el-form-item>
        <el-form-item label="邮箱" prop="email" required>
          <el-input v-model="form.email" maxlength="120" placeholder="name@example.com" />
        </el-form-item>
        <el-form-item v-if="!editingId" label="初始密码" prop="password" required>
          <el-input v-model="form.password" type="password" show-password maxlength="64" placeholder="至少 8 位" />
          <p class="field-hint">首次登录不强制改密；如需更换由管理员重置。</p>
        </el-form-item>
        <el-form-item label="所属门店" prop="storeId" required>
          <el-select v-model="form.storeId" placeholder="选择门店" style="width: 100%">
            <el-option
              v-for="store in stores"
              :key="store.id"
              :label="storeOptionLabel(store)"
              :value="store.id"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="resetVisible" title="重置密码" width="460px" :close-on-click-modal="false">
      <p class="dialog-note">
        为「{{ resetTarget?.username }}」设置新密码，旧密码将立即失效；不发送邮件或短信。
      </p>
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="新密码" required>
          <el-input v-model="resetForm.password" type="password" show-password maxlength="64" placeholder="至少 8 位" />
        </el-form-item>
        <el-form-item label="确认新密码" required>
          <el-input v-model="resetForm.confirm" type="password" show-password maxlength="64" placeholder="再次输入" />
        </el-form-item>
      </el-form>
      <p v-if="resetError" class="form-error" role="alert">{{ resetError }}</p>
      <template #footer>
        <el-button @click="resetVisible = false">取消</el-button>
        <el-button type="primary" :loading="resetting" @click="submitReset">确认重置</el-button>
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

.page-warn {
  margin: -6px 0 14px;
  padding: 10px 12px;
  font-size: 12px;
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7);
  border-radius: var(--radius-control);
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

.cell-time {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.row-actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.field-hint {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted-2);
}

.dialog-note {
  margin-bottom: 14px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--muted);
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
}
</style>
