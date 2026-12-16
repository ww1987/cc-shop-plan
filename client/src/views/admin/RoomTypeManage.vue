<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  createAdminRoomType,
  listAdminRoomTypes,
  updateAdminRoomType,
} from '../../api/adminBoarding';
import { listStoresForAdmin } from '../../api/adminStores';
import { formatCents } from '../../utils';
import { roomTypeStatusMap } from '../../utils/boarding';
import { PRODUCT_SPECIES, speciesLabel } from '../../utils/pet';
import StatusTag from '../../components/StatusTag.vue';

const router = useRouter();

const stores = ref([]);
const storeError = ref(false);
const rooms = ref([]);
const storeId = ref('');
const loading = ref(false);
const saving = ref(false);
const dialogVisible = ref(false);
const editingId = ref(null);
const formRef = ref();

const emptyForm = () => ({
  storeId: null,
  name: '',
  petSpecies: 'cat',
  capacity: 1,
  dailyPrice: 128,
  cageCount: 2,
  openDays: 60,
  areaSqm: null,
  facilities: '',
  description: '',
  imageUrl: '',
  status: 'active',
});
const form = reactive(emptyForm());
const rules = {
  storeId: [{ required: true, message: '请选择门店', trigger: 'change' }],
  name: [{ required: true, message: '请输入房型名称', trigger: 'blur' }],
  dailyPrice: [{ required: true, message: '请输入日价', trigger: 'blur' }],
  cageCount: [{ required: true, message: '请输入笼位数量', trigger: 'blur' }],
};

const filtered = computed(() =>
  storeId.value ? rooms.value.filter((room) => room.store_id === Number(storeId.value)) : rooms.value
);
const totalCages = computed(() => filtered.value.reduce((sum, room) => sum + room.cage_count, 0));

async function fetchRooms() {
  loading.value = true;
  try {
    rooms.value = await listAdminRoomTypes();
  } finally {
    loading.value = false;
  }
}

async function fetchStores() {
  storeError.value = false;
  try {
    stores.value = await listStoresForAdmin();
  } catch (e) {
    // 401/403/5xx/网络错误：不渲染半份数据，页面提示并可重试
    stores.value = [];
    storeError.value = true;
  }
}

function storeOptionLabel(store) {
  return store.public_only ? `${store.name}（仅营业中）` : store.name;
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, emptyForm(), { storeId: storeId.value ? Number(storeId.value) : null });
  dialogVisible.value = true;
}

function openEdit(row) {
  editingId.value = row.id;
  Object.assign(form, {
    storeId: row.store_id,
    name: row.name,
    petSpecies: row.pet_species,
    capacity: row.capacity,
    dailyPrice: Number((row.daily_price_cents / 100).toFixed(2)),
    cageCount: row.cage_count,
    openDays: 60,
    areaSqm: row.area_sqm,
    facilities: row.facilities || '',
    description: row.description || '',
    imageUrl: row.image_url || '',
    status: row.status,
  });
  dialogVisible.value = true;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  saving.value = true;
  try {
    if (editingId.value) {
      await updateAdminRoomType(editingId.value, {
        name: form.name.trim(),
        petSpecies: form.petSpecies,
        capacity: form.capacity,
        dailyPrice: form.dailyPrice,
        areaSqm: form.areaSqm,
        facilities: form.facilities,
        description: form.description,
        imageUrl: form.imageUrl,
        status: form.status,
      });
      ElMessage.success('房型已更新，历史预约与已售房态不受影响');
    } else {
      await createAdminRoomType({
        storeId: form.storeId,
        name: form.name.trim(),
        petSpecies: form.petSpecies,
        capacity: form.capacity,
        dailyPrice: form.dailyPrice,
        cageCount: form.cageCount,
        openDays: form.openDays,
        areaSqm: form.areaSqm,
        facilities: form.facilities,
        description: form.description,
        imageUrl: form.imageUrl,
      });
      ElMessage.success('房型已创建，并按笼位数开放房态');
    }
    dialogVisible.value = false;
    await fetchRooms();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    saving.value = false;
  }
}

async function toggleStatus(row, value) {
  try {
    const updated = await updateAdminRoomType(row.id, { status: value ? 'active' : 'inactive' });
    row.status = updated.status;
    ElMessage.success(row.status === 'active' ? '房型已开放' : '房型已下架，公开页不再展示');
  } catch (e) {
    // 失败保持原状态
  }
}

onMounted(() => {
  fetchStores();
  fetchRooms();
});
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Boarding · Room Types</p>
        <h1 class="admin-title">寄养房型</h1>
        <p class="page-sub">
          共 {{ filtered.length }} 个房型 · 可用笼位合计 {{ totalCages }} 个 · 改价不影响已售房态与历史预约
        </p>
      </div>
      <el-button type="primary" @click="openCreate">新增房型</el-button>
    </header>

    <div class="toolbar">
      <el-select v-model="storeId" placeholder="全部门店" clearable style="width: 220px">
        <el-option
          v-for="store in stores"
          :key="store.id"
          :label="storeOptionLabel(store)"
          :value="String(store.id)"
        />
      </el-select>
      <template v-if="storeError">
        <span class="toolbar-error" role="alert">门店加载失败，请重试</span>
        <el-button link type="primary" @click="fetchStores">重试</el-button>
      </template>
      <span v-else class="toolbar-hint">笼位与价格日历在行内进入；可售总数不得超过可用笼位数。</span>
    </div>

    <el-table v-loading="loading" :data="filtered">
      <el-table-column prop="id" label="ID" width="40">
        <template #default="{ row }"><span class="mono">{{ row.id }}</span></template>
      </el-table-column>
      <el-table-column label="门店 / 房型" min-width="130">
        <template #default="{ row }">
          <div class="room-cell">
            <span class="room-name">{{ row.name }}</span>
            <span class="room-store">{{ row.store_name }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="适用" width="54">
        <template #default="{ row }">{{ speciesLabel(row.pet_species) }}</template>
      </el-table-column>
      <el-table-column label="容量" width="54">
        <template #default="{ row }">{{ row.capacity }} 只</template>
      </el-table-column>
      <el-table-column label="日价" width="84">
        <template #default="{ row }">
          <span class="cell-price">{{ formatCents(row.daily_price_cents) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="笼位" width="54">
        <template #default="{ row }">
          <span class="cell-cage">{{ row.cage_count }}</span>
        </template>
      </el-table-column>
      <el-table-column label="未结束" width="72">
        <template #default="{ row }">
          <span :class="{ 'cell-active': row.active_bookings > 0 }">{{ row.active_bookings }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <div class="status-cell">
            <el-switch
              :model-value="row.status === 'active'"
              size="small"
              @change="(value) => toggleStatus(row, value)"
            />
            <StatusTag :status="row.status" :map="roomTypeStatusMap" />
          </div>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="190" align="right" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link @click="router.push(`/admin/boarding/room-types/${row.id}/cages`)">笼位</el-button>
          <el-button link @click="router.push(`/admin/boarding/room-types/${row.id}/inventory`)">日历</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑房型' : '新增房型'"
      width="680px"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" class="room-form">
        <el-form-item label="门店" prop="storeId">
          <el-select v-model="form.storeId" :disabled="Boolean(editingId)" placeholder="选择门店" style="width: 100%">
            <el-option v-for="store in stores" :key="store.id" :label="storeOptionLabel(store)" :value="store.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="房型名称" prop="name">
          <el-input v-model="form.name" maxlength="40" placeholder="如：猫咪标准间" />
        </el-form-item>
        <el-form-item label="适用物种">
          <el-select v-model="form.petSpecies" style="width: 100%">
            <el-option v-for="item in PRODUCT_SPECIES" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="单间容量（只）">
          <el-input-number v-model="form.capacity" :min="1" :max="6" style="width: 100%" />
        </el-form-item>
        <el-form-item label="日价（元）" prop="dailyPrice">
          <el-input-number v-model="form.dailyPrice" :min="0" :precision="2" :step="10" style="width: 100%" />
        </el-form-item>
        <el-form-item v-if="!editingId" label="笼位数量（1–99）" prop="cageCount">
          <el-input-number v-model="form.cageCount" :min="1" :max="99" style="width: 100%" />
        </el-form-item>
        <el-form-item v-if="!editingId" label="开放房态天数">
          <el-input-number v-model="form.openDays" :min="0" :max="60" style="width: 100%" />
        </el-form-item>
        <el-form-item label="面积（㎡）">
          <el-input-number v-model="form.areaSqm" :min="0" :max="200" :precision="1" :step="0.5" style="width: 100%" />
        </el-form-item>
        <el-form-item label="设施（逗号分隔）" class="span-2">
          <el-input v-model="form.facilities" maxlength="200" placeholder="猫爬架,独立新风,24 小时监控" />
        </el-form-item>
        <el-form-item label="图片 URL" class="span-2">
          <el-input v-model="form.imageUrl" placeholder="https://..." />
        </el-form-item>
        <el-form-item label="描述" class="span-2">
          <el-input v-model="form.description" type="textarea" :rows="3" maxlength="500" show-word-limit />
        </el-form-item>
        <p v-if="!editingId" class="form-hint">
          创建时会按笼位数量自动生成编号（01…N），并从今天起开放房态；周五/周六价格按 1.2 倍。
        </p>
        <p v-else class="form-hint">笼位数量、笼位启停与价格日历请分别到「笼位」「日历」页维护。</p>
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

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--muted-2);
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.toolbar-hint {
  font-size: 11.5px;
  color: var(--muted-2);
}

.toolbar-error {
  font-size: 12px;
  color: var(--danger);
}

.room-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.room-name {
  font-family: var(--font-display);
  font-size: 14px;
  color: var(--ink);
}

.room-store {
  font-size: 11px;
  color: var(--muted-2);
}

.cell-price {
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.cell-cage {
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.cell-active {
  color: var(--brand-700);
  font-weight: 600;
}

.status-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.room-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 18px;
}

.room-form :deep(.el-form-item) {
  margin-bottom: 16px;
}

.room-form .span-2 {
  grid-column: 1 / -1;
}

.form-hint {
  grid-column: 1 / -1;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted-2);
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }

  .room-form {
    grid-template-columns: 1fr;
  }

  .room-form .span-2 {
    grid-column: auto;
  }
}
</style>
