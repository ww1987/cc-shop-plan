<script setup>
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createAdminCage,
  deleteAdminCage,
  listAdminCages,
  updateAdminCage,
} from '../../api/adminBoarding';
import {
  cageOccupiedNotice,
  cageStatusMap,
  conflictDatesOf,
  conflictTotalOf,
} from '../../utils/boarding';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();

const room = ref(null);
const cages = ref([]);
const loading = ref(false);
const loadError = ref(false);
const saving = ref(false);

const dialogVisible = ref(false);
const editingId = ref(null);
const formRef = ref();
const form = reactive({ code: '', name: '', status: 'active', note: '' });
const rules = {
  code: [{ required: true, message: '请输入笼位编号', trigger: 'blur' }],
};

async function fetchCages() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listAdminCages({ roomTypeId: route.params.id });
    room.value = data.room_type;
    cages.value = data.list || [];
  } catch (e) {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, { code: '', name: '', status: 'active', note: '' });
  dialogVisible.value = true;
}

function openEdit(row) {
  editingId.value = row.id;
  Object.assign(form, {
    code: row.code,
    name: row.name,
    status: row.status,
    note: row.note || '',
  });
  dialogVisible.value = true;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  saving.value = true;
  try {
    if (editingId.value) {
      await updateAdminCage(editingId.value, {
        code: form.code.trim(),
        name: form.name.trim() || form.code.trim(),
        status: form.status,
        note: form.note,
      });
      ElMessage.success('笼位已更新');
    } else {
      await createAdminCage({
        roomTypeId: Number(route.params.id),
        code: form.code.trim(),
        name: form.name.trim() || form.code.trim(),
        note: form.note,
      });
      ElMessage.success('笼位已新增，未来房态已同步 +1');
    }
    dialogVisible.value = false;
    await fetchCages();
  } catch (e) {
    // 409 且返回占用日期时，提示具体是哪些天仍被占用
    showOccupiedDates(e, '无法停用该笼位');
  } finally {
    saving.value = false;
  }
}

async function remove(row) {
  const confirmed = await ElMessageBox.confirm(
    `确定删除笼位「${row.code}」？仅无任何占用记录时可删除，删除后未来房态同步 -1。`,
    '删除笼位',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await deleteAdminCage(row.id);
    ElMessage.success('笼位已删除');
    await fetchCages();
  } catch (e) {
    showOccupiedDates(e, '无法删除该笼位');
  }
}

// 停用/删除被 409 拒绝时，按"前 3 个日期 + 等 N 天"提示未来占用（N 优先用后端 conflict_total）
function showOccupiedDates(error, title) {
  if (error?.response?.status !== 409) return;
  const dates = conflictDatesOf(error);
  if (!dates.length) return;
  ElMessageBox.alert(cageOccupiedNotice(dates, conflictTotalOf(error)), title, {
    type: 'warning',
    confirmButtonText: '知道了',
  }).catch(() => {});
}

onMounted(fetchCages);
</script>

<template>
  <div class="admin-page">
    <router-link to="/admin/boarding/room-types" class="back-link">← 寄养房型</router-link>

    <header class="page-head">
      <div>
        <p class="eyebrow">Boarding · Cages</p>
        <h1 class="admin-title">{{ room?.name || '笼位管理' }}</h1>
        <p class="page-sub">
          可用笼位 {{ room?.cage_count ?? '—' }} 个 · 房型日可售数不得超过可用笼位数
        </p>
      </div>
      <div class="head-actions">
        <el-button @click="router.push(`/admin/boarding/room-types/${route.params.id}/inventory`)">
          价格日历
        </el-button>
        <el-button type="primary" @click="openCreate">新增笼位</el-button>
      </div>
    </header>

    <p class="page-hint">
      新增或启用笼位会同步未来房态 +1；停用同步 −1，但存在在住预约时不可停用；删除要求无任何历史占用记录。
    </p>

    <LoadingSkeleton v-if="loading && !cages.length" variant="rows" :count="3" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="笼位加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchCages">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!cages.length"
      mark="笼"
      title="该房型还没有笼位"
      hint="先添加至少一个可用笼位，才能开放房态与办理入住。"
    >
      <el-button type="primary" @click="openCreate">新增笼位</el-button>
    </EmptyState>

    <el-table v-else :data="cages">
      <el-table-column prop="code" label="编号" width="96">
        <template #default="{ row }"><span class="mono">{{ row.code }}</span></template>
      </el-table-column>
      <el-table-column prop="name" label="名称" width="100" />
      <el-table-column label="状态" width="92">
        <template #default="{ row }">
          <StatusTag :status="row.status" :map="cageStatusMap" />
        </template>
      </el-table-column>
      <el-table-column label="当前占用" min-width="150">
        <template #default="{ row }">
          <span v-if="row.current_booking" class="occupied">
            {{ row.current_booking.pet_name }} · 至 {{ row.current_booking.check_out_date }}
          </span>
          <span v-else class="idle">空闲</span>
        </template>
      </el-table-column>
      <el-table-column label="备注" min-width="120">
        <template #default="{ row }">{{ row.note || '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="150" align="right" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑笼位' : '新增笼位'"
      width="520px"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top">
        <div class="form-grid">
          <el-form-item label="笼位编号" prop="code">
            <el-input v-model="form.code" maxlength="20" placeholder="如 A-01" />
          </el-form-item>
          <el-form-item label="展示名">
            <el-input v-model="form.name" maxlength="20" placeholder="默认同编号" />
          </el-form-item>
        </div>
        <el-form-item v-if="editingId" label="状态">
          <el-select v-model="form.status" style="width: 100%">
            <el-option label="可用（参与分配）" value="active" />
            <el-option label="维修（不参与分配）" value="maintenance" />
            <el-option label="停用" value="inactive" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" type="textarea" :rows="2" maxlength="200" show-word-limit placeholder="维修原因等" />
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

.back-link {
  display: inline-flex;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 8px;
}

.back-link:hover {
  color: var(--brand-700);
}

.head-actions {
  display: flex;
  gap: 10px;
}

.page-hint {
  margin: -8px 0 16px;
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted-2);
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink-soft);
}

.occupied {
  font-size: 12.5px;
  color: var(--brand-700);
}

.idle {
  font-size: 12.5px;
  color: var(--moss);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 18px;
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
