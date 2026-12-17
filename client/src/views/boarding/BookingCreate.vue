<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { checkAvailability, createBooking, getRoomCalendar, getRoomType } from '../../api/boarding';
import { listPets } from '../../api/pets';
import {
  addDays,
  nightsBetween,
  shortDate,
  speciesLabelOf,
  todayISO,
  weekdayLabel,
} from '../../utils/boarding';
import { formatCents } from '../../utils';
import { petSpeciesLabel, vaccineStatus } from '../../utils/pet';
import { useAuthStore } from '../../stores/auth';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const room = ref(null);
const days = ref([]);
const pets = ref([]);
const loading = ref(false);
const petsLoading = ref(false);
const loadError = ref(false);
const checking = ref(false);
const submitting = ref(false);
const availability = ref(null);
const formRef = ref();

const checkIn = computed(() => String(route.query.checkIn || ''));
const checkOut = computed(() => String(route.query.checkOut || ''));
const nights = computed(() => nightsBetween(checkIn.value, checkOut.value));

const form = reactive({
  petId: null,
  contactName: auth.user?.username || '',
  contactPhone: '',
  notes: '',
});

const rules = {
  petId: [{ required: true, message: '请选择入住的宠物', trigger: 'change' }],
  contactName: [
    { required: true, message: '请填写到店联系人', trigger: 'blur' },
    { max: 20, message: '联系人最多 20 个字', trigger: 'blur' },
  ],
  contactPhone: [
    { required: true, message: '请填写联系电话', trigger: 'blur' },
    { pattern: /^1[3-9]\d{9}$/, message: '联系电话格式不正确', trigger: 'blur' },
  ],
};

const dayMap = computed(() => new Map(days.value.map((day) => [day.date, day])));

const localNights = computed(() => {
  if (!checkIn.value || !nights.value) return [];
  return Array.from({ length: nights.value }, (_, i) => {
    const date = addDays(checkIn.value, i);
    const day = dayMap.value.get(date);
    return { date, price_cents: day?.price_cents ?? room.value?.daily_price_cents ?? 0, bookable: Boolean(day?.bookable) };
  });
});

const localTotal = computed(() => localNights.value.reduce((sum, item) => sum + item.price_cents, 0));
const summary = computed(() => {
  if (availability.value) {
    return {
      nights: availability.value.nights,
      nightly: availability.value.nightly || localNights.value,
      roomTotal: availability.value.room_total_cents,
      deposit: availability.value.deposit_cents,
      bookable: availability.value.bookable,
      reasons: availability.value.reasons || [],
    };
  }
  return {
    nights: nights.value,
    nightly: localNights.value,
    roomTotal: localTotal.value,
    deposit: Math.round(localTotal.value * 0.3),
    bookable: false,
    reasons: [],
  };
});

const selectedPet = computed(() => pets.value.find((pet) => pet.id === form.petId) || null);

// 疫苗已过期的宠物不可预约（AC-N-08）：接口仍会硬校验，这里提前禁用并给出原因
const petVaccine = computed(() => {
  const map = {};
  for (const pet of pets.value) map[pet.id] = vaccineStatus(pet.vaccinated_until);
  return map;
});

function petDisabled(pet) {
  // 契约 v3 §5.4 提供 vaccine_status；无该字段时按到期日兜底计算
  if (pet.vaccine_status) return pet.vaccine_status === 'expired';
  return petVaccine.value[pet.id]?.state === 'expired';
}

let availabilityTimer = null;
async function refreshAvailability() {
  availability.value = null;
  if (!form.petId || !checkIn.value || !checkOut.value) return;
  checking.value = true;
  try {
    availability.value = await checkAvailability({
      roomTypeId: route.params.roomTypeId,
      checkIn: checkIn.value,
      checkOut: checkOut.value,
      petId: form.petId,
    });
  } catch (e) {
    availability.value = null;
  } finally {
    checking.value = false;
  }
}

watch(
  () => form.petId,
  () => {
    clearTimeout(availabilityTimer);
    availabilityTimer = setTimeout(refreshAvailability, 250);
  },
  { immediate: true }
);

async function fetchPets() {
  petsLoading.value = true;
  try {
    pets.value = await listPets();
    if (pets.value.length === 1 && !petDisabled(pets.value[0])) form.petId = pets.value[0].id;
  } catch (e) {
    pets.value = [];
  } finally {
    petsLoading.value = false;
  }
}

async function fetchRoom() {
  loading.value = true;
  loadError.value = false;
  try {
    room.value = await getRoomType(route.params.roomTypeId);
    const data = await getRoomCalendar(route.params.roomTypeId, {
      from: todayISO(),
      to: addDays(todayISO(), 59),
    });
    days.value = data.days || [];
  } catch (e) {
    room.value = null;
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function submit() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  if (!summary.value.bookable) return;
  submitting.value = true;
  try {
    const booking = await createBooking({
      roomTypeId: Number(route.params.roomTypeId),
      petId: form.petId,
      checkInDate: checkIn.value,
      checkOutDate: checkOut.value,
      contactName: form.contactName.trim(),
      contactPhone: form.contactPhone.trim(),
      notes: form.notes.trim(),
    });
    router.replace(`/boarding/bookings/${booking.id}`);
  } catch (e) {
    // 错误提示由请求拦截器统一处理，必要时刷新可订状态
    await refreshAvailability();
  } finally {
    submitting.value = false;
  }
}

onBeforeUnmount(() => clearTimeout(availabilityTimer));

onMounted(async () => {
  await Promise.all([fetchRoom(), fetchPets()]);
});
</script>

<template>
  <div class="booking-page">
    <router-link
      v-if="room"
      :to="`/boarding/rooms/${room.id}`"
      class="back-link"
    >
      ← 返回 {{ room.name }}
    </router-link>

    <LoadingSkeleton v-if="loading" variant="detail" />

    <EmptyState
      v-else-if="loadError || !room"
      mark="!"
      title="房型信息加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchRoom">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!nights"
      mark="日"
      title="还未选择入住日期"
      hint="请先回到房型页选择入住与离店日期，再填写预约信息。"
    >
      <el-button type="primary" @click="router.push(`/boarding/rooms/${room.id}`)">去选日期</el-button>
    </EmptyState>

    <template v-else>
      <header class="page-head">
        <div>
          <p class="eyebrow">Confirm Booking</p>
          <h1 class="page-title">确认预约</h1>
          <p class="page-sub">{{ room.name }} · {{ shortDate(checkIn) }} 至 {{ shortDate(checkOut) }} · 共 {{ nights }} 晚</p>
        </div>
        <ol class="flow-steps" aria-label="预约步骤">
          <li class="done">选日期</li>
          <li class="active">填信息</li>
          <li>支付定金</li>
        </ol>
      </header>

      <div class="booking-layout">
        <div class="booking-main">
          <section class="form-card" aria-labelledby="pet-title">
            <div class="card-head">
              <div>
                <p class="eyebrow">Step 1</p>
                <h2 id="pet-title" class="card-title">选择入住的宠物</h2>
              </div>
              <router-link to="/pets" class="text-link">管理档案 →</router-link>
            </div>

            <LoadingSkeleton v-if="petsLoading" variant="rows" :count="1" />

            <EmptyState
              v-else-if="!pets.length"
              mark="宠"
              title="还没有宠物档案"
              hint="寄养需要绑定一只宠物，先补齐昵称、物种与疫苗到期日再回来预约。"
            >
              <el-button type="primary" @click="router.push('/pets')">去建档</el-button>
            </EmptyState>

            <el-form v-else ref="formRef" :model="form" :rules="rules" label-position="top" class="booking-form">
              <el-form-item label="宠物" prop="petId">
                <div class="pet-options">
                  <label
                    v-for="pet in pets"
                    :key="pet.id"
                    class="pet-option"
                    :class="{ 'is-active': form.petId === pet.id, 'is-disabled': petDisabled(pet) }"
                  >
                    <input
                      v-model="form.petId"
                      type="radio"
                      :value="pet.id"
                      class="sr-only"
                      :disabled="petDisabled(pet)"
                    />
                    <span class="pet-avatar" aria-hidden="true">{{ pet.name.slice(0, 1) }}</span>
                    <span class="pet-info">
                      <strong>{{ pet.name }}</strong>
                      <small>
                        {{ petSpeciesLabel(pet.species) }}<template v-if="pet.breed"> · {{ pet.breed }}</template>
                      </small>
                      <small class="pet-vaccine">
                        疫苗至 {{ pet.vaccinated_until }}
                        <template v-if="petDisabled(pet)"> · 疫苗已过期，暂不可预约</template>
                      </small>
                    </span>
                    <span v-if="selectedPet?.id === pet.id" class="pet-check" aria-hidden="true">✓</span>
                  </label>
                </div>
              </el-form-item>

              <template v-if="room.pet_species !== 'all' && selectedPet && selectedPet.species !== room.pet_species">
                <p class="inline-warn">该房型适用于{{ speciesLabelOf(room.pet_species) }}，请确认物种是否匹配。</p>
              </template>

              <div class="form-grid">
                <el-form-item label="到店联系人" prop="contactName">
                  <el-input v-model="form.contactName" maxlength="20" placeholder="入店时核对的联系人" />
                </el-form-item>
                <el-form-item label="联系电话" prop="contactPhone">
                  <el-input v-model="form.contactPhone" maxlength="11" placeholder="用于到店核验与门店联系" />
                </el-form-item>
              </div>

              <el-form-item label="备注（选填）" prop="notes">
                <el-input
                  v-model="form.notes"
                  type="textarea"
                  :rows="3"
                  maxlength="300"
                  show-word-limit
                  placeholder="饮食习惯、性格提示、需要门店留意的事项"
                />
              </el-form-item>
            </el-form>
          </section>

          <section class="notice-card" aria-labelledby="notice-title">
            <h2 id="notice-title" class="card-title">到店须知</h2>
            <ul>
              <li>疫苗到期日需覆盖整个寄养期间（不早于离店日），门店会在入住时核对。</li>
              <li>预约提交后进入待支付，30 分钟内支付定金，超时自动取消并释放房态。</li>
              <li>取消按距入住时间分档：48 小时外全额退定金，48 小时内退 50%，入住当日不退。</li>
            </ul>
          </section>
        </div>

        <aside class="summary-card" aria-label="费用摘要">
          <p class="eyebrow">Summary</p>
          <h2 class="summary-title">{{ room.name }}</h2>
          <p class="summary-sub">{{ room.store_name }}</p>

          <div class="stay-range">
            <div>
              <small>入住</small>
              <strong>{{ checkIn }}</strong>
              <span>{{ weekdayLabel(checkIn) }}</span>
            </div>
            <span class="stay-arrow" aria-hidden="true">→</span>
            <div>
              <small>离店</small>
              <strong>{{ checkOut }}</strong>
              <span>{{ weekdayLabel(checkOut) }}</span>
            </div>
          </div>

          <button class="range-edit" type="button" @click="router.push(`/boarding/rooms/${room.id}`)">
            修改日期
          </button>

          <ul class="summary-nights">
            <li v-for="item in summary.nightly" :key="item.date">
              <span>{{ item.date }} {{ weekdayLabel(item.date) }}</span>
              <span>{{ formatCents(item.price_cents) }}</span>
            </li>
          </ul>

          <div class="summary-row">
            <span>房费 · 共 {{ summary.nights }} 晚</span>
            <strong>{{ formatCents(summary.roomTotal) }}</strong>
          </div>
          <div class="summary-row deposit">
            <span>需支付定金（30%）</span>
            <strong>{{ formatCents(summary.deposit) }}</strong>
          </div>

          <p v-if="checking" class="checking" aria-live="polite">正在校验房态与宠物疫苗…</p>

          <ul v-if="summary.reasons.length" class="reason-list" role="alert">
            <li v-for="reason in summary.reasons" :key="reason.code">{{ reason.message }}</li>
          </ul>

          <p v-else-if="summary.bookable" class="bookable-hint" aria-live="polite">房态与疫苗校验通过，可提交预约。</p>

          <el-button
            type="primary"
            size="large"
            class="submit-btn"
            :loading="submitting"
            :disabled="!summary.bookable || checking"
            @click="submit"
          >
            提交预约
          </el-button>
          <p class="summary-foot">提交后生成待支付预约，定金支付成功才锁定房态。</p>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.booking-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.back-link {
  align-self: flex-start;
  font-size: 13px;
  color: var(--ink-soft);
  padding-bottom: 2px;
  border-bottom: 1px solid transparent;
}

.back-link:hover {
  color: var(--brand-600);
  border-color: var(--brand-600);
}

.flow-steps {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--muted-2);
  white-space: nowrap;
}

.flow-steps li {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.flow-steps li:not(:last-child)::after {
  content: '—';
  color: var(--line-strong);
}

.flow-steps .done {
  color: var(--ink-500);
}

.flow-steps .active {
  color: var(--brand-700);
  font-weight: 600;
}

.booking-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 380px;
  gap: 28px;
  align-items: start;
}

.booking-main {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}

.form-card,
.notice-card {
  padding: 24px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.card-title {
  font-family: var(--font-display);
  font-size: 19px;
  font-weight: 600;
  color: var(--ink);
  margin-top: 4px;
}

.text-link {
  font-size: 12px;
  color: var(--brand-700);
}

.booking-form {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pet-options {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
  width: 100%;
}

.pet-option {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.pet-option:hover {
  border-color: var(--brand-600);
}

.pet-option.is-active {
  border-color: var(--brand-600);
  background: var(--brand-100);
}

.pet-option.is-disabled {
  cursor: not-allowed;
  opacity: 0.6;
  background: var(--el-fill-color-light);
}

.pet-option.is-disabled:hover {
  border-color: var(--line-strong);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.pet-avatar {
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--surface);
  border: 1px solid var(--line);
  font-family: var(--font-display);
  font-size: 17px;
  color: var(--ink);
  flex-shrink: 0;
}

.pet-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.pet-info strong {
  font-size: 14px;
  color: var(--ink);
}

.pet-info small {
  font-size: 11.5px;
  color: var(--muted);
}

.pet-vaccine {
  color: var(--muted-2);
}

.pet-check {
  margin-left: auto;
  color: var(--brand-700);
  font-size: 14px;
}

.inline-warn {
  margin: -4px 0 12px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7);
  border-radius: var(--radius-control);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 20px;
}

.notice-card ul {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--ink-soft);
  list-style: none;
}

.notice-card li {
  display: flex;
  gap: 8px;
}

.notice-card li::before {
  content: '·';
  color: var(--brand-600);
}

.summary-card {
  position: sticky;
  top: 100px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.summary-title {
  font-family: var(--font-display);
  font-size: 21px;
  color: var(--ink);
}

.summary-sub {
  font-size: 12px;
  color: var(--muted);
  margin-top: -6px;
}

.stay-range {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px;
  background: var(--el-fill-color-light);
  border-radius: var(--radius-control);
}

.stay-range div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stay-range small {
  font-size: 10.5px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
}

.stay-range strong {
  font-size: 14px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.stay-range span {
  font-size: 11px;
  color: var(--muted-2);
}

.stay-arrow {
  color: var(--line-strong) !important;
  font-size: 14px !important;
}

.range-edit {
  align-self: flex-end;
  font-size: 12px;
  color: var(--brand-700);
  background: none;
  border: none;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.summary-nights {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 0;
  border-top: 1px dashed var(--line);
  border-bottom: 1px dashed var(--line);
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.summary-nights li {
  display: flex;
  justify-content: space-between;
}

.summary-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 13px;
  color: var(--ink-soft);
}

.summary-row strong {
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
}

.summary-row.deposit {
  padding-top: 8px;
  border-top: 1px solid var(--line);
}

.summary-row.deposit strong {
  font-size: 22px;
  color: var(--brand-700);
}

.checking {
  font-size: 12px;
  color: var(--muted);
}

.bookable-hint {
  font-size: 12px;
  color: var(--el-color-success-dark-2);
  background: var(--el-color-success-light-9);
  border: 1px solid var(--el-color-success-light-7);
  border-radius: var(--radius-control);
  padding: 9px 12px;
  line-height: 1.6;
}

.reason-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7);
  border-radius: var(--radius-control);
}

.submit-btn {
  width: 100%;
}

.summary-foot {
  font-size: 11.5px;
  color: var(--muted-2);
  line-height: 1.7;
}

@media (max-width: 1024px) {
  .booking-layout {
    grid-template-columns: 1fr;
  }

  .summary-card {
    position: static;
  }
}

@media (max-width: 720px) {
  .page-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }

  .form-card,
  .notice-card {
    padding: 18px;
  }
}
</style>
