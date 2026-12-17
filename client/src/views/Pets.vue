<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createPet, deletePet, listPets, updatePet } from '../api/pets';
import { PET_GENDERS, PET_SPECIES, formatAge, genderLabel, petSpeciesLabel, vaccineStatus } from '../utils/pet';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const pets = ref([]);
const loading = ref(false);
const loadError = ref(false);
const saving = ref(false);
const dialogVisible = ref(false);
const editingId = ref(null);
const formRef = ref();

const emptyForm = () => ({
  name: '',
  species: 'dog',
  breed: '',
  gender: 'unknown',
  birthday: '',
  weight_kg: null,
  neutered: false,
  vaccinated_until: '',
  notes: '',
});
const form = reactive(emptyForm());

const rules = {
  name: [{ required: true, message: '请输入宠物昵称', trigger: 'blur' }],
  species: [{ required: true, message: '请选择物种', trigger: 'change' }],
  vaccinated_until: [{ required: true, message: '请填写疫苗到期日', trigger: 'change' }],
};

const soonest = computed(() => {
  if (!pets.value.length) return null;
  return pets.value
    .map((pet) => ({ pet, status: vaccineStatus(pet.vaccinated_until) }))
    .filter((item) => typeof item.status.days === 'number')
    .sort((a, b) => a.status.days - b.status.days)[0];
});

function petMeta(pet) {
  return [
    petSpeciesLabel(pet.species),
    pet.breed,
    pet.gender && pet.gender !== 'unknown' ? genderLabel(pet.gender) : '',
    formatAge(pet.birthday),
  ]
    .filter(Boolean)
    .join(' · ');
}

function disableFutureDate(date) {
  return date.getTime() > Date.now();
}

async function fetchPets() {
  loading.value = true;
  loadError.value = false;
  try {
    pets.value = await listPets();
  } catch (e) {
    pets.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, emptyForm());
  dialogVisible.value = true;
}

function openEdit(pet) {
  editingId.value = pet.id;
  Object.assign(form, {
    name: pet.name,
    species: pet.species,
    breed: pet.breed,
    gender: pet.gender,
    birthday: pet.birthday,
    weight_kg: pet.weight_kg === '' ? null : Number(pet.weight_kg),
    neutered: pet.neutered,
    vaccinated_until: pet.vaccinated_until,
    notes: pet.notes,
  });
  dialogVisible.value = true;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  saving.value = true;
  try {
    if (editingId.value) {
      await updatePet(editingId.value, form);
      ElMessage.success('宠物档案已更新');
    } else {
      await createPet(form);
      ElMessage.success('宠物档案已创建');
    }
    dialogVisible.value = false;
    await fetchPets();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    saving.value = false;
  }
}

async function remove(pet) {
  const confirmed = await ElMessageBox.confirm(
    `确定删除「${pet.name}」的档案？存在未完成预约时无法删除。`,
    '删除宠物档案',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await deletePet(pet.id);
    ElMessage.success('已删除');
    await fetchPets();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

onMounted(fetchPets);
</script>

<template>
  <div class="pets-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Pet Profiles</p>
        <h1 class="page-title">我的宠物</h1>
        <p class="page-sub">
          共 {{ pets.length }} 只 · 疫苗到期日用于寄养准入校验
          <template v-if="soonest && soonest.status.state !== 'valid'">
            · <span class="head-warn">{{ soonest.pet.name }} {{ soonest.status.label }}</span>
          </template>
        </p>
      </div>
      <el-button type="primary" @click="openCreate">新增宠物</el-button>
    </header>

    <p
      v-if="soonest && soonest.status.state !== 'valid'"
      class="vaccine-banner"
      :class="soonest.status.state === 'expired' ? 'is-expired' : 'is-soon'"
      role="status"
    >
      <span>
        <strong>{{ soonest.pet.name }}</strong> {{ soonest.status.label }}。
        <template v-if="soonest.status.state === 'expired'">
          疫苗已过期，暂不可预约寄养，请尽快补种并更新到期日。
        </template>
        <template v-else>
          到期前 30 天、7 天与到期当天会收到站内提醒，寄养要求覆盖至离店日。
        </template>
      </span>
      <router-link to="/notifications" class="vaccine-banner-link">查看提醒 →</router-link>
    </p>

    <LoadingSkeleton v-if="loading && !pets.length" variant="grid" :count="3" />

    <div v-else class="pet-grid">
      <article v-for="pet in pets" :key="pet.id" class="pet-card">
        <div class="pet-head">
          <span class="pet-avatar" aria-hidden="true">{{ pet.name.slice(0, 1) }}</span>
          <div class="pet-title">
            <h2 class="pet-name">{{ pet.name }}</h2>
            <p class="pet-meta">{{ petMeta(pet) || '资料待补充' }}</p>
          </div>
        </div>

        <dl class="pet-specs">
          <div class="pet-spec">
            <dt>疫苗到期</dt>
            <dd>{{ pet.vaccinated_until || '—' }}</dd>
          </div>
          <div class="pet-spec">
            <dt>体重</dt>
            <dd>{{ pet.weight_kg ? `${pet.weight_kg} kg` : '—' }}</dd>
          </div>
          <div class="pet-spec">
            <dt>绝育</dt>
            <dd>{{ pet.neutered ? '已绝育' : '未绝育' }}</dd>
          </div>
          <div class="pet-spec">
            <dt>生日</dt>
            <dd>{{ pet.birthday || '—' }}</dd>
          </div>
        </dl>

        <p v-if="pet.notes" class="pet-notes">{{ pet.notes }}</p>
        <p v-else class="pet-notes is-empty">暂无注意事项</p>

        <div class="pet-foot">
          <span
            class="vaccine"
            :class="[
              `is-${vaccineStatus(pet.vaccinated_until).state}`,
              { 'is-urgent': ['expired', 'today', '7'].includes(vaccineStatus(pet.vaccinated_until).level) },
            ]"
          >
            {{ vaccineStatus(pet.vaccinated_until).label }}
          </span>
          <div class="pet-actions">
            <el-button link type="primary" @click="openEdit(pet)">编辑</el-button>
            <el-button link type="danger" @click="remove(pet)">删除</el-button>
          </div>
        </div>
      </article>
    </div>

    <EmptyState
      v-if="!loading && loadError"
      mark="!"
      title="宠物档案加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchPets">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !pets.length"
      mark="宠"
      title="还没有宠物档案"
      hint="先建一份，寄养预约时就不用重复填写；疫苗到期日会用于准入校验。"
    >
      <el-button type="primary" @click="openCreate">建立第一份档案</el-button>
    </EmptyState>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑宠物档案' : '新增宠物档案'"
      width="620px"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" class="pet-form">
        <el-form-item label="昵称" prop="name">
          <el-input v-model="form.name" maxlength="30" placeholder="如：布丁" />
        </el-form-item>
        <el-form-item label="物种" prop="species">
          <el-select v-model="form.species" style="width: 100%">
            <el-option v-for="s in PET_SPECIES" :key="s.value" :label="s.label" :value="s.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="品种">
          <el-input v-model="form.breed" maxlength="50" placeholder="如：英短、柯基" />
        </el-form-item>
        <el-form-item label="性别">
          <el-select v-model="form.gender" style="width: 100%">
            <el-option v-for="g in PET_GENDERS" :key="g.value" :label="g.label" :value="g.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="生日">
          <el-date-picker
            v-model="form.birthday"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择生日"
            :disabled-date="disableFutureDate"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="体重（kg）">
          <el-input-number
            v-model="form.weight_kg"
            :min="0.1"
            :max="200"
            :step="0.5"
            :precision="1"
            placeholder="选填"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="疫苗到期日" prop="vaccinated_until" class="span-2">
          <el-date-picker
            v-model="form.vaccinated_until"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择疫苗到期日"
            style="width: 100%"
          />
          <p class="field-hint">必填；寄养预约要求到期日覆盖整个寄养期间（含离店日）。</p>
        </el-form-item>
        <el-form-item label="是否绝育" class="span-2">
          <el-switch v-model="form.neutered" active-text="已绝育" inactive-text="未绝育" />
        </el-form-item>
        <el-form-item label="性格与注意事项" class="span-2">
          <el-input
            v-model="form.notes"
            type="textarea"
            :rows="3"
            maxlength="500"
            show-word-limit
            placeholder="如：对鸡肉过敏、怕生、需单独喂食"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存档案</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.vaccine-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 18px;
  padding: 12px 16px;
  font-size: 12.5px;
  line-height: 1.7;
  border-radius: var(--radius-control);
}

.vaccine-banner.is-soon {
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7);
}

.vaccine-banner.is-expired {
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-7);
}

.vaccine-banner-link {
  font-size: 12px;
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  white-space: nowrap;
}

.vaccine.is-urgent {
  font-weight: 600;
  color: var(--danger);
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 8px 0 28px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 28px;
}

.page-title {
  margin: 8px 0 0;
  font-size: clamp(28px, 3.2vw, 38px);
  line-height: 1.2;
}

.page-sub {
  margin-top: 10px;
  font-size: 13px;
  color: var(--muted);
}

.head-warn {
  color: var(--accent);
}

.pet-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-6) var(--space-4);
  min-height: 120px;
}

.pet-card {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 24px;
  background: var(--surface);
  border: 1px solid var(--line);
  transition:
    border-color 0.22s ease,
    box-shadow 0.22s ease;
}

.pet-card:hover {
  border-color: var(--line-strong);
  box-shadow: var(--shadow-pop);
}

.pet-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.pet-avatar {
  width: 46px;
  height: 46px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  font-family: var(--font-display);
  font-size: 19px;
  color: var(--ink-soft);
}

.pet-title {
  min-width: 0;
}

.pet-name {
  margin: 0;
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
}

.pet-meta {
  margin-top: 4px;
  font-size: 11px;
  letter-spacing: 0.05em;
  color: var(--muted-2);
}

.pet-specs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 18px;
  margin: 0;
  padding: 16px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.pet-spec dt {
  font-size: 10px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted-2);
  margin-bottom: 4px;
}

.pet-spec dd {
  margin: 0;
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.pet-notes {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pet-notes.is-empty {
  color: var(--muted-2);
}

.pet-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: auto;
}

.vaccine {
  padding: 3px 10px;
  font-size: 10px;
  letter-spacing: 0.12em;
  border: 1px solid currentColor;
  border-radius: var(--radius-pill);
  color: var(--muted);
}

.vaccine.is-valid {
  color: var(--moss);
}

.vaccine.is-soon {
  color: var(--ochre);
}

.vaccine.is-expired {
  color: var(--accent);
}

.pet-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.pet-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 18px;
}

.pet-form :deep(.el-form-item) {
  margin-bottom: 18px;
}

.pet-form .span-2 {
  grid-column: 1 / -1;
}

.field-hint {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted-2);
}

@media (max-width: 1023px) {
  .pet-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .pet-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .page-head {
    flex-direction: column;
    align-items: flex-start;
  }

  .pet-grid {
    grid-template-columns: 1fr;
  }

  .pet-form {
    grid-template-columns: 1fr;
  }

  .pet-form .span-2 {
    grid-column: auto;
  }
}
</style>
