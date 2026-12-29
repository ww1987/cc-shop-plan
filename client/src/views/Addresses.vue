<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createAddress, deleteAddress, listAddresses, setDefaultAddress, updateAddress } from '../api/addresses';
import { PHONE_PATTERN, addressFullText } from '../utils/address';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const MAX_ADDRESSES = 20;

const addresses = ref([]);
const loading = ref(false);
const loadError = ref(false);

const dialogVisible = ref(false);
const editingId = ref(null);
const saving = ref(false);
const formRef = ref();
const form = reactive({
  receiver: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  postalCode: '',
  isDefault: false,
});

// 校验口径与后端一致（契约 v4.1 §4.1：手机号 6~20 位数字/加号/连字符）
const rules = {
  receiver: [
    { required: true, message: '收货人不能为空', trigger: 'blur' },
    { max: 40, message: '收货人不能超过 40 个字符', trigger: 'blur' },
  ],
  phone: [
    { required: true, message: '手机号格式不正确', trigger: 'blur' },
    {
      validator: (rule, value, callback) =>
        PHONE_PATTERN.test((value || '').trim())
          ? callback()
          : callback(new Error('手机号格式不正确')),
      trigger: 'blur',
    },
  ],
  province: [{ max: 40, message: '省份不能超过 40 个字符', trigger: 'blur' }],
  city: [{ max: 40, message: '城市不能超过 40 个字符', trigger: 'blur' }],
  district: [{ max: 40, message: '区县不能超过 40 个字符', trigger: 'blur' }],
  detail: [
    { required: true, message: '详细地址不能为空', trigger: 'blur' },
    { max: 120, message: '详细地址不能超过 120 个字符', trigger: 'blur' },
  ],
  postalCode: [{ max: 10, message: '邮编不能超过 10 个字符', trigger: 'blur' }],
};

async function fetchAddresses() {
  loading.value = true;
  loadError.value = false;
  try {
    addresses.value = await listAddresses();
  } catch (e) {
    addresses.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, {
    receiver: '',
    phone: '',
    province: '',
    city: '',
    district: '',
    detail: '',
    postalCode: '',
    isDefault: addresses.value.length === 0,
  });
  dialogVisible.value = true;
}

function openEdit(addr) {
  editingId.value = addr.id;
  Object.assign(form, {
    receiver: addr.receiver,
    phone: addr.phone,
    province: addr.province,
    city: addr.city,
    district: addr.district,
    detail: addr.detail,
    postalCode: addr.postal_code,
    isDefault: addr.is_default,
  });
  dialogVisible.value = true;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  saving.value = true;
  try {
    if (editingId.value) {
      await updateAddress(editingId.value, form);
      ElMessage.success('地址已更新');
    } else {
      await createAddress(form);
      ElMessage.success('地址已添加');
    }
    dialogVisible.value = false;
    await fetchAddresses();
  } catch (e) {
    // 错误提示由请求拦截器统一处理（如 20 条上限）
  } finally {
    saving.value = false;
  }
}

async function makeDefault(addr) {
  try {
    await setDefaultAddress(addr.id);
    ElMessage.success('已设为默认地址');
    await fetchAddresses();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

async function remove(addr) {
  const confirmed = await ElMessageBox.confirm(
    `确定删除「${addr.receiver}」的收货地址？删除默认地址后，id 最大的剩余地址会成为新的默认。`,
    '删除地址',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await deleteAddress(addr.id);
    ElMessage.success('已删除');
    await fetchAddresses();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

onMounted(fetchAddresses);
</script>

<template>
  <div class="addresses-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Address Book</p>
        <h1 class="page-title">收货地址</h1>
        <p class="page-sub">
          {{ addresses.length ? `共 ${addresses.length} 条 · 每人最多 ${MAX_ADDRESSES} 条` : '下单时可以直接从这里选择收货地址' }}
        </p>
      </div>
      <el-button type="primary" :disabled="addresses.length >= MAX_ADDRESSES" @click="openCreate">
        新增地址
      </el-button>
    </header>

    <LoadingSkeleton v-if="loading && !addresses.length" variant="rows" :count="2" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="地址加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchAddresses">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !addresses.length"
      mark="址"
      title="还没有收货地址"
      hint="添加第一条地址后，结算时会自动选中它。"
    >
      <el-button type="primary" @click="openCreate">新增地址</el-button>
    </EmptyState>

    <ul v-else class="address-list">
      <li
        v-for="addr in addresses"
        :key="addr.id"
        class="address-card"
        :class="{ 'is-default': addr.is_default }"
      >
        <div class="addr-head">
          <span class="addr-receiver">{{ addr.receiver }}</span>
          <span class="addr-phone">{{ addr.phone }}</span>
          <span v-if="addr.is_default" class="default-badge">默认</span>
        </div>
        <p class="addr-text">{{ addressFullText(addr) }}</p>
        <p v-if="addr.postal_code" class="addr-postal">邮编 {{ addr.postal_code }}</p>
        <div class="addr-actions">
          <el-button
            v-if="!addr.is_default"
            size="small"
            class="default-btn"
            @click="makeDefault(addr)"
          >
            设为默认
          </el-button>
          <el-button size="small" @click="openEdit(addr)">编辑</el-button>
          <el-button size="small" class="delete-btn" @click="remove(addr)">删除</el-button>
        </div>
      </li>
    </ul>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑地址' : '新增地址'"
      width="520px"
      :close-on-click-modal="false"
      append-to-body
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" class="address-form">
        <div class="form-grid">
          <el-form-item label="收货人" prop="receiver">
            <el-input v-model="form.receiver" maxlength="40" placeholder="例如：张三" />
          </el-form-item>
          <el-form-item label="手机号" prop="phone">
            <el-input v-model="form.phone" maxlength="20" placeholder="6~20 位数字、加号或连字符" />
          </el-form-item>
          <el-form-item label="省份" prop="province">
            <el-input v-model="form.province" maxlength="40" placeholder="例如：上海市" />
          </el-form-item>
          <el-form-item label="城市" prop="city">
            <el-input v-model="form.city" maxlength="40" placeholder="例如：上海市" />
          </el-form-item>
          <el-form-item label="区县" prop="district">
            <el-input v-model="form.district" maxlength="40" placeholder="例如：静安区" />
          </el-form-item>
          <el-form-item label="邮编（可选）" prop="postalCode">
            <el-input v-model="form.postalCode" maxlength="10" placeholder="例如：200000" />
          </el-form-item>
        </div>
        <el-form-item label="详细地址" prop="detail">
          <el-input
            v-model="form.detail"
            type="textarea"
            :rows="2"
            maxlength="120"
            show-word-limit
            placeholder="例如：测试路 1 号 101 室"
          />
        </el-form-item>
        <el-form-item label="设为默认地址">
          <el-switch v-model="form.isDefault" />
          <span class="switch-hint">下单时会默认选中默认地址</span>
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
.address-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
}

.address-card {
  position: relative;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 20px 22px;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.address-card.is-default {
  border-color: var(--brand-600);
}

.address-card:hover {
  box-shadow: var(--shadow-hover);
}

.addr-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.addr-receiver {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.addr-phone {
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.default-badge {
  padding: 1px 8px;
  background: var(--brand-100);
  color: var(--brand-700);
  font-size: 11px;
  border-radius: var(--radius-pill);
}

.addr-text {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-soft);
}

.addr-postal {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.addr-actions {
  display: flex;
  gap: 8px;
  margin-top: 14px;
}

.default-btn {
  --el-button-bg-color: transparent;
  --el-button-border-color: var(--brand-600);
  --el-button-text-color: var(--brand-700);
  --el-button-hover-bg-color: var(--brand-600);
  --el-button-hover-border-color: var(--brand-600);
  --el-button-hover-text-color: var(--surface);
}

.delete-btn {
  --el-button-text-color: var(--danger);
  --el-button-hover-text-color: var(--danger);
  --el-button-hover-border-color: var(--danger);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 16px;
}

.switch-hint {
  margin-left: 10px;
  font-size: 11.5px;
  color: var(--muted-2);
}

@media (max-width: 560px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
