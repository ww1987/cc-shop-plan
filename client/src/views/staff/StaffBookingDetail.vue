<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  changeStaffCage,
  checkInStaffBooking,
  checkOutStaffBooking,
  completeStaffBooking,
  confirmStaffBooking,
  createStaffReport,
  getStaffBooking,
  listStaffCages,
  listStaffReports,
  markStaffNoShow,
  rejectStaffBooking,
  settleStaffBalance,
} from '../../api/staff';
import {
  BOARDING_STEPS,
  DAILY_REPORT_CONTENT_MAX,
  DAILY_REPORT_PHOTO_MAX,
  REPORT_FIELDS,
  boardingStatusMap,
  boardingStep,
  cageConflictMessage,
  conflictDatesOf,
  isActualCheckOutDisabled,
  isReportDateDisabled,
  reportFieldLabel,
  settlePreview,
  toISODate,
  todayISO,
  validateActualCheckOut,
  validateReportDate,
  weekdayLabel,
} from '../../utils/boarding';
import { formatCents } from '../../utils';
import { formatDateTime } from '../../utils/datetime';
import { petSpeciesLabel } from '../../utils/pet';
import { safeExternalUrl } from '../../utils/url';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();

const booking = ref(null);
const loading = ref(false);
const notFound = ref(false);
const loadError = ref(false);
const acting = ref(false);

const activeStep = computed(() => Math.max(boardingStep(booking.value?.status), 0));
const isTerminal = computed(() =>
  ['cancelled', 'rejected', 'no_show'].includes(booking.value?.status)
);
const balanceDue = computed(() => {
  const value = booking.value;
  if (!value) return 0;
  return Math.max(0, Number(value.balance_cents || 0) - Number(value.balance_paid_cents || 0));
});
const canConfirm = computed(
  () => booking.value?.status === 'confirmed' && !booking.value?.store_confirmed_at
);
const canCheckIn = computed(() => booking.value?.status === 'confirmed');
const canReject = computed(() => ['pending_payment', 'confirmed'].includes(booking.value?.status));
const canNoShow = computed(() => booking.value?.status === 'confirmed');
const canChangeCage = computed(() => booking.value?.status === 'checked_in');
const canCheckOut = computed(() => booking.value?.status === 'checked_in');
const canSettle = computed(() => booking.value?.status === 'checked_out' && balanceDue.value > 0);
const canComplete = computed(() => booking.value?.status === 'checked_out' && balanceDue.value === 0);

const releaseLabel = {
  check_out: '离店释放',
  change_cage: '换笼释放',
  reject: '拒单释放',
  cancel: '取消释放',
  no_show: '未到店释放',
};

async function fetchBooking() {
  loading.value = true;
  loadError.value = false;
  notFound.value = false;
  try {
    booking.value = await getStaffBooking(route.params.id);
    document.title = `${booking.value.booking_no} · 门店办理 · CC Shop`;
    await loadReports();
  } catch (e) {
    booking.value = null;
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function runAction(fn, successText) {
  acting.value = true;
  try {
    const updated = await fn();
    if (updated) booking.value = updated;
    ElMessage.success(successText);
    return true;
  } catch (e) {
    // 笼位冲突：统一文案，只提示第一处冲突日期（后端未带日期时沿用接口原文案）
    if (e.response?.status === 409) {
      const [firstDate] = conflictDatesOf(e);
      const unified = firstDate ? cageConflictMessage(firstDate) : '';
      if (unified && unified !== (e.response?.data?.message || '')) {
        ElMessage.error(unified);
      }
    }
    return false;
  } finally {
    acting.value = false;
  }
}

async function confirmOrder() {
  await runAction(() => confirmStaffBooking(booking.value.id), '已确认接单，可办理入住');
}

// ---- 入住登记 ----
const checkInVisible = ref(false);
const checkInForm = reactive({ cageId: '', weightKg: null, healthNotes: '', belongings: '' });
const cageOptions = ref([]);
const cagesLoading = ref(false);

// 笼位接口口径（后端已明确）：
// - 入住选笼不传 excludeBookingId（本单尚未占用笼位）；
// - 换笼显式传本单 bookingId，让后端排除/释放当前笼位，避免选到自己。
async function loadCages(excludeBookingId = '') {
  cagesLoading.value = true;
  try {
    const data = await listStaffCages({
      roomTypeId: booking.value.room_type_id,
      checkIn: booking.value.check_in_date,
      checkOut: booking.value.check_out_date,
      ...(excludeBookingId ? { excludeBookingId } : {}),
    });
    cageOptions.value = data.list || [];
  } catch (e) {
    cageOptions.value = [];
  } finally {
    cagesLoading.value = false;
  }
}

async function openCheckIn() {
  checkInForm.cageId = '';
  checkInForm.weightKg = null;
  checkInForm.healthNotes = '';
  checkInForm.belongings = '';
  checkInVisible.value = true;
  await loadCages();
  // 后端要求显式 cageId：默认选中第一个空闲笼位，仍可手动改选
  checkInForm.cageId = firstAvailableCage()?.id || '';
}

// 接口只返回该区间空闲笼位（{id, code, name, status}），列表本身即可用
function firstAvailableCage() {
  return cageOptions.value[0] || null;
}

function cageOptionLabel(cage) {
  const suffix = cage.name || cage.note;
  return suffix && suffix !== cage.code ? `${cage.code} · ${suffix}` : cage.code;
}

async function submitCheckIn() {
  const payload = {};
  // 自动分配 = 先查空闲笼位，取第一个再提交具体 cageId
  let cageId = checkInForm.cageId;
  if (!cageId) {
    if (!cageOptions.value.length) await loadCages();
    const free = firstAvailableCage();
    if (!free) {
      ElMessage.warning('当前房型没有空闲笼位，请先检查笼位状态');
      return;
    }
    cageId = free.id;
    checkInForm.cageId = cageId;
  }
  payload.cageId = cageId;
  if (checkInForm.weightKg !== null && checkInForm.weightKg !== '') {
    payload.weightKg = Number(checkInForm.weightKg);
  }
  if (checkInForm.healthNotes.trim()) payload.healthNotes = checkInForm.healthNotes.trim();
  if (checkInForm.belongings.trim()) payload.belongings = checkInForm.belongings.trim();
  const ok = await runAction(
    () => checkInStaffBooking(booking.value.id, payload),
    '入住登记完成，已分配笼位'
  );
  if (ok) checkInVisible.value = false;
}

// ---- 换笼 ----
const changeVisible = ref(false);
const changeForm = reactive({ cageId: '', reason: '' });

async function openChangeCage() {
  changeForm.cageId = '';
  changeForm.reason = '';
  changeVisible.value = true;
  // 换笼：显式传 excludeBookingId，排除本单当前笼位
  await loadCages(booking.value.id);
}

async function submitChangeCage() {
  if (!changeForm.cageId) {
    ElMessage.warning('请选择新的笼位');
    return;
  }
  if (!changeForm.reason.trim()) {
    ElMessage.warning('请填写换笼原因，便于追溯');
    return;
  }
  const ok = await runAction(
    () =>
      changeStaffCage(booking.value.id, {
        cageId: changeForm.cageId,
        reason: changeForm.reason.trim(),
      }),
    '已换笼，历史占用记录已保留'
  );
  if (ok) changeVisible.value = false;
}

// ---- 离店结算 ----
const checkOutVisible = ref(false);
const checkOutForm = reactive({ actualCheckOutDate: todayISO() });

const checkOutPreview = computed(() => {
  if (!booking.value) return { overdue: 0, surcharge: 0, base: 0, balance: 0 };
  return settlePreview(booking.value, checkOutForm.actualCheckOutDate);
});

function disableCheckOutDate(date) {
  // N-03：实际离店日期不得早于入住日，也不得晚于今天（Asia/Shanghai）；预约未加载时全部禁用
  return isActualCheckOutDisabled(booking.value, toISODate(date));
}

function openCheckOut() {
  checkOutForm.actualCheckOutDate = todayISO();
  checkOutVisible.value = true;
}

async function submitCheckOut() {
  // 提交前二次校验，避免绕过日期选择器的禁用态
  const error = validateActualCheckOut(booking.value, checkOutForm.actualCheckOutDate);
  if (error) {
    ElMessage.warning(error);
    return;
  }
  const ok = await runAction(
    () => checkOutStaffBooking(booking.value.id, { actualCheckOutDate: checkOutForm.actualCheckOutDate }),
    '离店登记完成，已生成尾款明细'
  );
  if (ok) checkOutVisible.value = false;
}

async function settle() {
  const amount = balanceDue.value / 100;
  const confirmed = await ElMessageBox.confirm(
    `待结尾款 ${formatCents(balanceDue.value)}，确认已收款并结清？本操作为模拟记账。`,
    '结清尾款',
    { type: 'warning', confirmButtonText: '确认结清', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  await runAction(() => settleStaffBalance(booking.value.id, amount), '尾款已结清');
}

async function complete() {
  const confirmed = await ElMessageBox.confirm(
    '尾款已结清，确认完成该预约？完成后不可再推进状态。',
    '完成预约',
    { type: 'warning', confirmButtonText: '确认完成', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  await runAction(() => completeStaffBooking(booking.value.id), '预约已完成');
}

// ---- 拒单 / 未到店 ----
const rejectVisible = ref(false);
const rejectReason = ref('');

function openReject() {
  rejectReason.value = '';
  rejectVisible.value = true;
}

async function submitReject() {
  if (!rejectReason.value.trim()) {
    ElMessage.warning('请填写拒单原因');
    return;
  }
  const ok = await runAction(
    () => rejectStaffBooking(booking.value.id, rejectReason.value.trim()),
    '已拒单，房态与笼位已释放'
  );
  if (ok) rejectVisible.value = false;
}

const noShowVisible = ref(false);
const noShowReason = ref('');

function openNoShow() {
  noShowReason.value = '当日未到店且无法联系';
  noShowVisible.value = true;
}

async function submitNoShow() {
  const ok = await runAction(
    () => markStaffNoShow(booking.value.id, noShowReason.value.trim()),
    '已标记未到店'
  );
  if (ok) noShowVisible.value = false;
}

// ---- 每日日报（B-17）----
const reports = ref([]);
const reportsLoading = ref(false);
const reportVisible = ref(false);
const reportSaving = ref(false);
const reportError = ref('');
const reportForm = reactive({
  reportDate: todayISO(),
  content: '',
  photoUrls: [''],
  eating: '',
  drinking: '',
  poop: '',
  spirit: '',
});

const canWriteReport = computed(() => booking.value?.status === 'checked_in');

function normalizeReports(data) {
  if (Array.isArray(data)) return data;
  return data?.list || data?.reports || [];
}

async function loadReports() {
  if (!booking.value) {
    reports.value = [];
    return;
  }
  // 详情已聚合日报时直接用，避免多一次请求
  if (Array.isArray(booking.value.daily_reports)) {
    reports.value = booking.value.daily_reports;
    return;
  }
  reportsLoading.value = true;
  try {
    reports.value = normalizeReports(await listStaffReports(booking.value.id));
  } catch (e) {
    reports.value = [];
  } finally {
    reportsLoading.value = false;
  }
}

function openReport() {
  reportForm.reportDate = todayISO();
  reportForm.content = '';
  reportForm.photoUrls = [''];
  reportForm.eating = '';
  reportForm.drinking = '';
  reportForm.poop = '';
  reportForm.spirit = '';
  reportError.value = '';
  reportVisible.value = true;
}

function reportDateDisabled(date) {
  return isReportDateDisabled(date);
}

function addPhotoField() {
  if (reportForm.photoUrls.length < DAILY_REPORT_PHOTO_MAX) reportForm.photoUrls.push('');
}

function removePhotoField(index) {
  reportForm.photoUrls.splice(index, 1);
  if (!reportForm.photoUrls.length) reportForm.photoUrls.push('');
}

async function submitReport() {
  reportError.value = '';
  const dateError = validateReportDate(reportForm.reportDate);
  if (dateError) {
    reportError.value = dateError;
    return;
  }
  // 契约 v3 §6.1：日报日期不得早于入住日、不得晚于离店日
  if (booking.value?.check_in_date && reportForm.reportDate < booking.value.check_in_date) {
    reportError.value = `日报日期不能早于入住日 ${booking.value.check_in_date}`;
    return;
  }
  if (booking.value?.check_out_date && reportForm.reportDate > booking.value.check_out_date) {
    reportError.value = `日报日期不能晚于离店日 ${booking.value.check_out_date}`;
    return;
  }
  const content = reportForm.content.trim();
  if (!content) {
    reportError.value = '请填写当天记录';
    return;
  }
  if (content.length > DAILY_REPORT_CONTENT_MAX) {
    reportError.value = `当天记录最多 ${DAILY_REPORT_CONTENT_MAX} 字`;
    return;
  }
  const photos = reportForm.photoUrls.map((url) => url.trim()).filter(Boolean);
  if (!photos.length || photos.length > DAILY_REPORT_PHOTO_MAX) {
    reportError.value = `请填写 1~${DAILY_REPORT_PHOTO_MAX} 张照片链接`;
    return;
  }
  if (photos.some((url) => !safeExternalUrl(url))) {
    reportError.value = '照片链接需为 http:// 或 https:// 开头的地址';
    return;
  }
  reportSaving.value = true;
  try {
    const payload = { reportDate: reportForm.reportDate, content, photoUrls: photos };
    for (const field of REPORT_FIELDS) {
      if (reportForm[field.key]) payload[field.key] = reportForm[field.key];
    }
    await createStaffReport(booking.value.id, payload);
    reportVisible.value = false;
    ElMessage.success('日报已提交');
    await fetchBooking();
    await loadReports();
  } catch (e) {
    reportError.value = e.response?.data?.message || '日报提交失败，请稍后重试';
  } finally {
    reportSaving.value = false;
  }
}

onMounted(fetchBooking);
</script>

<template>
  <div class="staff-detail">
    <router-link to="/staff" class="back-link">← 门店工作台</router-link>

    <LoadingSkeleton v-if="loading && !booking" variant="detail" />

    <EmptyState
      v-else-if="notFound"
      mark="约"
      title="预约不存在"
      hint="该预约不属于当前门店，或已被删除。"
    >
      <el-button type="primary" @click="router.push('/staff')">返回工作台</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="预约加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchBooking">重新加载</el-button>
    </EmptyState>

    <template v-else-if="booking">
      <header class="detail-head">
        <div>
          <p class="eyebrow">Store Operation</p>
          <div class="head-title-row">
            <h1 class="page-title">门店办理</h1>
            <StatusTag :status="booking.status" :map="boardingStatusMap" />
          </div>
          <p class="page-sub">
            预约号 <span class="mono">{{ booking.booking_no }}</span> · 用户 {{ booking.username }} ·
            创建于 {{ formatDateTime(booking.created_at) }}
          </p>
        </div>
        <div class="head-actions">
          <el-button v-if="canConfirm" :loading="acting" @click="confirmOrder">确认接单</el-button>
          <el-button v-if="canCheckIn" type="primary" @click="openCheckIn">办理入住</el-button>
          <el-button v-if="canChangeCage" @click="openChangeCage">在住换笼</el-button>
          <el-button v-if="canCheckOut" type="primary" @click="openCheckOut">办理离店</el-button>
          <el-button v-if="canSettle" type="primary" :loading="acting" @click="settle">结清尾款</el-button>
          <el-button v-if="canComplete" type="primary" :loading="acting" @click="complete">完成预约</el-button>
        </div>
      </header>

      <div v-if="isTerminal" class="status-banner" :class="`tone-${boardingStatusMap[booking.status]?.tone}`">
        <strong>{{ boardingStatusMap[booking.status]?.label }}</strong>
        <p v-if="booking.status === 'rejected'">
          拒单原因：{{ booking.reject_reason || '—' }} · 退款 {{ formatCents(booking.refund_cents || 0) }}
        </p>
        <p v-else-if="booking.status === 'no_show'">
          标记时间 {{ formatDateTime(booking.no_show_at) }}
          <template v-if="booking.no_show_reason"> · 原因：{{ booking.no_show_reason }}</template>
          · 定金不退、房态不返还
        </p>
        <p v-else>
          取消/拒单后房态已释放，无需继续办理。
        </p>
      </div>

      <el-steps v-else :active="activeStep" finish-status="success" class="booking-steps" align-center>
        <el-step v-for="step in BOARDING_STEPS" :key="step.key" :title="step.label" />
      </el-steps>

      <div class="detail-layout">
        <div class="detail-main">
          <section class="info-card">
            <h2 class="card-title">预约与宠物</h2>
            <dl class="info-grid">
              <div>
                <dt>门店</dt>
                <dd>{{ booking.store_name }}</dd>
              </div>
              <div>
                <dt>房型</dt>
                <dd>{{ booking.room_type_name }}</dd>
              </div>
              <div>
                <dt>当前笼位</dt>
                <dd>
                  <span v-if="booking.cage_code" class="mono">{{ booking.cage_code }}</span>
                  <span v-else class="muted">未分配</span>
                </dd>
              </div>
              <div>
                <dt>入住日</dt>
                <dd>{{ booking.check_in_date }} {{ weekdayLabel(booking.check_in_date) }}</dd>
              </div>
              <div>
                <dt>离店日</dt>
                <dd>{{ booking.check_out_date }} {{ weekdayLabel(booking.check_out_date) }}</dd>
              </div>
              <div>
                <dt>入住晚数</dt>
                <dd>{{ booking.nights }} 晚</dd>
              </div>
              <div>
                <dt>入住宠物</dt>
                <dd>{{ booking.pet_name }} · {{ petSpeciesLabel(booking.pet_species) }}</dd>
              </div>
              <div>
                <dt>联系人</dt>
                <dd>{{ booking.contact_name }} · {{ booking.contact_phone }}</dd>
              </div>
              <div>
                <dt>门店接单</dt>
                <dd>{{ formatDateTime(booking.store_confirmed_at, { fallback: '未接单' }) }}</dd>
              </div>
              <div class="span-3">
                <dt>用户备注</dt>
                <dd>{{ booking.notes || '未填写' }}</dd>
              </div>
            </dl>
          </section>

          <section class="info-card">
            <h2 class="card-title">入住登记</h2>
            <dl v-if="booking.checkin_at" class="info-grid">
              <div>
                <dt>实际入住时间</dt>
                <dd>{{ formatDateTime(booking.checkin_at) }}</dd>
              </div>
              <div>
                <dt>入住房型 / 笼位</dt>
                <dd>{{ booking.room_type_name }} · {{ booking.cage_code || '—' }}</dd>
              </div>
              <div>
                <dt>入住体重</dt>
                <dd>
                  {{ booking.checkin_weight_kg !== null && booking.checkin_weight_kg !== undefined ? `${booking.checkin_weight_kg} kg` : '未称重' }}
                </dd>
              </div>
              <div class="span-3">
                <dt>健康备注</dt>
                <dd>{{ booking.checkin_health || '未填写' }}</dd>
              </div>
              <div class="span-3">
                <dt>随身物品</dt>
                <dd>{{ booking.checkin_belongings || '未填写' }}</dd>
              </div>
            </dl>
            <p v-else class="card-empty">尚未办理入住，办理时需分配具体笼位并记录体重、健康与随身物品。</p>
          </section>

          <section class="info-card">
            <h2 class="card-title">离店与结算</h2>
            <dl v-if="booking.actual_check_out_date" class="info-grid">
              <div>
                <dt>实际离店日期</dt>
                <dd>{{ booking.actual_check_out_date }} {{ weekdayLabel(booking.actual_check_out_date) }}</dd>
              </div>
              <div>
                <dt>离店登记时间</dt>
                <dd>{{ formatDateTime(booking.checkout_at) }}</dd>
              </div>
              <div>
                <dt>超期晚数</dt>
                <dd>
                  <span :class="{ overdue: booking.overdue_nights > 0 }">{{ booking.overdue_nights || 0 }} 晚</span>
                </dd>
              </div>
              <div>
                <dt>超期加收</dt>
                <dd>{{ formatCents(booking.surcharge_cents || 0) }}</dd>
              </div>
              <div>
                <dt>尾款金额</dt>
                <dd>{{ formatCents(booking.balance_cents || 0) }}</dd>
              </div>
              <div>
                <dt>已结清</dt>
                <dd>{{ formatCents(booking.balance_paid_cents || 0) }}</dd>
              </div>
              <div>
                <dt>结清时间</dt>
                <dd>{{ formatDateTime(booking.settled_at, { fallback: '未结清' }) }}</dd>
              </div>
              <div>
                <dt>结算状态</dt>
                <dd :class="balanceDue > 0 ? 'overdue' : 'settled'">
                  {{ balanceDue > 0 ? `待结 ${formatCents(balanceDue)}` : '已结清' }}
                </dd>
              </div>
            </dl>
            <p v-else class="card-empty">尚未办理离店，离店时按实际离店日计算超期加收与尾款。</p>
          </section>

          <section v-if="booking.cage_history?.length" class="info-card">
            <h2 class="card-title">笼位占用记录</h2>
            <ul class="history-list">
              <li v-for="row in booking.cage_history" :key="row.id">
                <span class="mono cage-code">{{ row.cage_code }}</span>
                <span class="history-range">{{ row.check_in_date }} → {{ row.check_out_date }}</span>
                <span class="history-state" :class="{ 'is-active': row.status === 'active' }">
                  {{ row.status === 'active' ? '占用中' : releaseLabel[row.released_reason] || '已释放' }}
                </span>
                <span class="history-time">
                  {{ formatDateTime(row.released_at || row.assigned_at) }}
                </span>
                <span v-if="row.note" class="history-note">换笼原因：{{ row.note }}</span>
              </li>
            </ul>
          </section>

          <section class="info-card">
            <div class="report-head">
              <h2 class="card-title">每日日报</h2>
              <el-button v-if="canWriteReport" size="small" type="primary" @click="openReport">写日报</el-button>
            </div>
            <p class="card-empty">
              仅在住期间可写，每个自然日 1 条，可补写最近 3 天；照片仅接受 http/https 链接。
            </p>

            <LoadingSkeleton v-if="reportsLoading" variant="rows" :count="1" />

            <ul v-else-if="reports.length" class="report-list">
              <li v-for="report in reports" :key="report.id || report.report_date" class="report-item">
                <div class="report-item-head">
                  <span class="report-date">{{ report.report_date }}</span>
                  <span class="report-author">{{ report.creator_name || report.created_by_name || '门店店员' }}</span>
                </div>
                <p class="report-text">{{ report.content }}</p>
                <div v-if="report.photo_urls?.length" class="report-photos">
                  <el-image
                    v-for="url in report.photo_urls"
                    :key="url"
                    :src="url"
                    fit="cover"
                    class="report-photo"
                    lazy
                  >
                    <template #error>
                      <div class="report-photo-fallback">图</div>
                    </template>
                  </el-image>
                </div>
                <div v-if="REPORT_FIELDS.length" class="report-tags">
                  <span
                    v-for="field in REPORT_FIELDS"
                    v-show="report[field.key]"
                    :key="field.key"
                    class="report-tag"
                  >
                    {{ field.label }}：{{ reportFieldLabel(field.key, report[field.key]) }}
                  </span>
                </div>
              </li>
            </ul>

            <p v-else class="card-empty">还没有日报；在住期间每天可提交一条带照片的记录。</p>
          </section>
        </div>

        <aside class="action-card">
          <p class="eyebrow">Next Step</p>

          <template v-if="booking.status === 'pending_payment'">
            <p class="action-title">等待用户支付定金</p>
            <p class="action-hint">
              支付窗口 30 分钟，超时后可在后台「寄养预约」一键取消。支付前不可办理入住。
            </p>
            <p class="deadline">截止 {{ formatDateTime(booking.pay_deadline_at) }}（本地时间）</p>
            <el-button class="block-btn" type="danger" plain @click="openReject">拒单并退款</el-button>
          </template>

          <template v-else-if="booking.status === 'confirmed'">
            <p class="action-title">{{ booking.store_confirmed_at ? '已接单，待到店' : '待门店确认接单' }}</p>
            <p class="action-hint">
              入住需核验疫苗有效期覆盖至离店日，并分配具体笼位。未到店请及时标记，避免占用房态。
            </p>
            <el-button v-if="canConfirm" class="block-btn" :loading="acting" @click="confirmOrder">
              确认接单
            </el-button>
            <el-button type="primary" class="block-btn" @click="openCheckIn">办理入住</el-button>
            <div class="link-row">
              <el-button link type="danger" @click="openReject">拒单</el-button>
              <el-button link @click="openNoShow">标记未到店</el-button>
            </div>
          </template>

          <template v-else-if="booking.status === 'checked_in'">
            <p class="action-title">在住 · 笼位 {{ booking.cage_code || '—' }}</p>
            <p class="action-hint">
              离店时按实际离店日结算：超期晚数 × 最后一晚快照价，尾款 = 房费 − 定金 + 超期加收。
            </p>
            <el-button class="block-btn" @click="openChangeCage">在住换笼</el-button>
            <el-button type="primary" class="block-btn" @click="openCheckOut">办理离店</el-button>
          </template>

          <template v-else-if="booking.status === 'checked_out'">
            <p class="action-title">{{ balanceDue > 0 ? '待结清尾款' : '尾款已结清' }}</p>
            <p class="action-charge">{{ formatCents(balanceDue) }}</p>
            <p class="action-hint">未结清尾款不能完成预约；结清为模拟记账，不涉及真实打款。</p>
            <el-button v-if="canSettle" type="primary" class="block-btn" :loading="acting" @click="settle">
              结清尾款
            </el-button>
            <el-button v-if="canComplete" type="primary" class="block-btn" :loading="acting" @click="complete">
              完成预约
            </el-button>
          </template>

          <template v-else>
            <p class="action-title">预约已结束</p>
            <p class="action-hint">
              <template v-if="booking.status === 'completed'">已完成结算，笼位与房态均已处理。</template>
              <template v-else>该预约为终态，不能再推进状态。</template>
            </p>
          </template>

          <dl class="mini-summary">
            <div>
              <dt>房费合计</dt>
              <dd>{{ formatCents(booking.room_total_cents) }}</dd>
            </div>
            <div>
              <dt>定金</dt>
              <dd>{{ formatCents(booking.deposit_cents) }}</dd>
            </div>
            <div v-if="booking.surcharge_cents">
              <dt>超期加收</dt>
              <dd>{{ formatCents(booking.surcharge_cents) }}</dd>
            </div>
            <div class="strong">
              <dt>待结尾款</dt>
              <dd>{{ formatCents(balanceDue) }}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </template>

    <!-- 入住登记 -->
    <el-dialog v-model="checkInVisible" title="办理入住" width="560px" :close-on-click-modal="false">
      <div class="dialog-summary">
        <span>{{ booking?.pet_name }} · {{ booking?.room_type_name }}</span>
        <span class="mono">{{ booking?.check_in_date }} → {{ booking?.check_out_date }}</span>
      </div>
      <el-form label-position="top">
        <el-form-item label="分配笼位">
          <el-select
            v-model="checkInForm.cageId"
            :loading="cagesLoading"
            placeholder="默认选择编号最小的空闲笼位"
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="cage in cageOptions"
              :key="cage.id"
              :label="cageOptionLabel(cage)"
              :value="cage.id"
            />
          </el-select>
          <p class="field-hint">
            接口仅返回本房型在 [{{ booking?.check_in_date }}, {{ booking?.check_out_date }}) 空闲的笼位；默认选中第一个，可手动改选，提交时始终携带具体笼位。
          </p>
        </el-form-item>
        <div class="form-grid">
          <el-form-item label="入园体重（kg）">
            <el-input-number v-model="checkInForm.weightKg" :min="0" :max="120" :precision="1" :step="0.1" style="width: 100%" />
          </el-form-item>
          <el-form-item label="实际入住时间">
            <el-input :model-value="`${todayISO()} 现在`" disabled />
          </el-form-item>
        </div>
        <el-form-item label="健康备注">
          <el-input v-model="checkInForm.healthNotes" type="textarea" :rows="2" maxlength="500" show-word-limit placeholder="精神状态、皮肤、应激等需要交接的情况" />
        </el-form-item>
        <el-form-item label="随身物品">
          <el-input v-model="checkInForm.belongings" type="textarea" :rows="2" maxlength="500" show-word-limit placeholder="主粮、毛毯、玩具等，用于界定责任" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="checkInVisible = false">取消</el-button>
        <el-button type="primary" :loading="acting" @click="submitCheckIn">确认入住</el-button>
      </template>
    </el-dialog>

    <!-- 换笼 -->
    <el-dialog v-model="changeVisible" title="在住换笼" width="520px" :close-on-click-modal="false">
      <p class="dialog-note">当前笼位 {{ booking?.cage_code }}，换笼将释放旧占用并写入历史记录，不影响预约金额。</p>
      <el-form label-position="top">
        <el-form-item label="新笼位">
          <el-select v-model="changeForm.cageId" :loading="cagesLoading" placeholder="选择空闲笼位" style="width: 100%">
            <el-option
              v-for="cage in cageOptions"
              :key="cage.id"
              :label="cageOptionLabel(cage)"
              :value="cage.id"
              :disabled="cage.id === booking?.cage_id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="换笼原因（必填）">
          <el-input v-model="changeForm.reason" type="textarea" :rows="2" maxlength="200" show-word-limit placeholder="如：原笼位漏水、需单独隔音" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="changeVisible = false">取消</el-button>
        <el-button type="primary" :loading="acting" @click="submitChangeCage">确认换笼</el-button>
      </template>
    </el-dialog>

    <!-- 离店 -->
    <el-dialog v-model="checkOutVisible" title="办理离店" width="560px" :close-on-click-modal="false">
      <el-form label-position="top">
        <el-form-item label="实际离店日期">
          <el-date-picker
            v-model="checkOutForm.actualCheckOutDate"
            type="date"
            value-format="YYYY-MM-DD"
            :disabled-date="disableCheckOutDate"
            style="width: 100%"
          />
          <p class="field-hint">
            预约离店日 {{ booking?.check_out_date }}，可选范围为入住日至今天（Asia/Shanghai），不能选择未来日期；晚于预约离店日将按超期晚数加收。
          </p>
        </el-form-item>
      </el-form>
      <div class="settle-preview">
        <div class="preview-row">
          <span>房费 − 定金</span>
          <span>{{ formatCents(checkOutPreview.base) }}</span>
        </div>
        <div class="preview-row">
          <span>超期 {{ checkOutPreview.overdue }} 晚加收</span>
          <span>{{ formatCents(checkOutPreview.surcharge) }}</span>
        </div>
        <div class="preview-row total">
          <span>尾款合计</span>
          <strong>{{ formatCents(checkOutPreview.balance) }}</strong>
        </div>
      </div>
      <template #footer>
        <el-button @click="checkOutVisible = false">取消</el-button>
        <el-button type="primary" :loading="acting" @click="submitCheckOut">确认离店</el-button>
      </template>
    </el-dialog>

    <!-- 拒单 -->
    <el-dialog v-model="rejectVisible" title="拒单" width="500px" :close-on-click-modal="false">
      <p class="dialog-note">拒单会释放房态与笼位，已支付定金全额退回；必须填写原因。</p>
      <el-input v-model="rejectReason" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="如：该日期房型临时维修" />
      <template #footer>
        <el-button @click="rejectVisible = false">取消</el-button>
        <el-button type="danger" :loading="acting" @click="submitReject">确认拒单</el-button>
      </template>
    </el-dialog>

    <!-- 未到店 -->
    <el-dialog v-model="noShowVisible" title="标记未到店" width="500px" :close-on-click-modal="false">
      <p class="dialog-note">未到店不返还房态、不退定金，请确认已尝试联系用户。</p>
      <el-input v-model="noShowReason" type="textarea" :rows="2" maxlength="200" show-word-limit placeholder="备注（选填）" />
      <template #footer>
        <el-button @click="noShowVisible = false">取消</el-button>
        <el-button type="primary" :loading="acting" @click="submitNoShow">确认标记</el-button>
      </template>
    </el-dialog>

    <!-- 每日日报 -->
    <el-dialog v-model="reportVisible" title="写日报" width="600px" :close-on-click-modal="false">
      <el-form label-position="top">
        <el-form-item label="日报日期" required>
          <el-date-picker
            v-model="reportForm.reportDate"
            type="date"
            value-format="YYYY-MM-DD"
            :disabled-date="reportDateDisabled"
            style="width: 100%"
          />
          <p class="field-hint">可补写最近 3 天；同一预约同一日期只能提交 1 条。</p>
        </el-form-item>
        <el-form-item :label="`当天记录（必填，最多 ${DAILY_REPORT_CONTENT_MAX} 字）`">
          <el-input
            v-model="reportForm.content"
            type="textarea"
            :rows="3"
            :maxlength="DAILY_REPORT_CONTENT_MAX"
            show-word-limit
            placeholder="进食、饮水、排便、精神状态与互动情况"
          />
        </el-form-item>
        <div class="form-grid">
          <el-form-item v-for="field in REPORT_FIELDS" :key="field.key" :label="field.label">
            <el-select v-model="reportForm[field.key]" clearable placeholder="选填" style="width: 100%">
              <el-option
                v-for="option in field.options"
                :key="option.value"
                :label="option.label"
                :value="option.value"
              />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item :label="`照片链接（1~${DAILY_REPORT_PHOTO_MAX} 张，需 http/https）`">
          <div class="photo-fields">
            <div v-for="(url, index) in reportForm.photoUrls" :key="index" class="photo-field">
              <el-input v-model="reportForm.photoUrls[index]" maxlength="500" placeholder="https://..." />
              <el-button link type="danger" @click="removePhotoField(index)">删除</el-button>
            </div>
            <el-button
              v-if="reportForm.photoUrls.length < DAILY_REPORT_PHOTO_MAX"
              link
              type="primary"
              @click="addPhotoField"
            >
              + 添加照片链接
            </el-button>
          </div>
        </el-form-item>
      </el-form>
      <p v-if="reportError" class="form-error" role="alert">{{ reportError }}</p>
      <template #footer>
        <el-button @click="reportVisible = false">取消</el-button>
        <el-button type="primary" :loading="reportSaving" @click="submitReport">提交日报</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.staff-detail {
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

.detail-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}

.head-title-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.head-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink-soft);
}

.muted {
  color: var(--muted-2);
}

.booking-steps {
  padding: 22px 24px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.status-banner {
  padding: 16px 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface);
}

.status-banner strong {
  font-family: var(--font-display);
  font-size: 17px;
  color: var(--ink);
}

.status-banner p {
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--ink-500);
  line-height: 1.7;
}

.status-banner.tone-danger {
  border-color: var(--el-color-danger-light-7);
  background: var(--el-color-danger-light-9);
}

.status-banner.tone-neutral {
  background: var(--el-fill-color-light);
}

.detail-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 24px;
  align-items: start;
}

.detail-main {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.info-card {
  padding: 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.card-title {
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
  margin-bottom: 14px;
}

.card-empty {
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--muted);
}

.report-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.report-head .card-title {
  margin-bottom: 0;
}

.report-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
}

.report-item {
  padding: 14px 16px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
}

.report-item-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.report-date {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--brand-700);
}

.report-author {
  font-size: 11.5px;
  color: var(--muted-2);
}

.report-text {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--ink-soft);
  white-space: pre-wrap;
}

.report-photos {
  display: flex;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.report-photo {
  width: 76px;
  height: 76px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  overflow: hidden;
}

.report-photo-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--muted-2);
  background: var(--paper-2);
}

.report-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.report-tag {
  padding: 2px 8px;
  font-size: 11px;
  color: var(--ink-500);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
}

.photo-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.photo-field {
  display: flex;
  align-items: center;
  gap: 8px;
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

.info-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px 20px;
}

.info-grid .span-3 {
  grid-column: span 3;
}

.info-grid dt {
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
  margin-bottom: 4px;
}

.info-grid dd {
  font-size: 13.5px;
  color: var(--ink-soft);
  line-height: 1.7;
  font-variant-numeric: tabular-nums;
}

.overdue {
  color: var(--danger);
}

.settled {
  color: var(--moss);
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-list li {
  display: grid;
  grid-template-columns: 80px minmax(0, 1.4fr) 110px minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
  padding: 9px 12px;
  background: var(--el-fill-color-light);
  border-radius: var(--radius-control);
  font-size: 12px;
  color: var(--ink-500);
  font-variant-numeric: tabular-nums;
}

.cage-code {
  color: var(--brand-700);
}

.history-state {
  color: var(--muted);
}

.history-state.is-active {
  color: var(--brand-700);
  font-weight: 600;
}

.history-time {
  color: var(--muted-2);
  font-size: 11.5px;
}

.history-note {
  grid-column: 2 / -1;
  font-size: 11px;
  color: var(--muted-2);
}

.action-card {
  position: sticky;
  top: 100px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.action-title {
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
}

.action-charge {
  font-family: var(--font-display);
  font-size: 28px;
  color: var(--brand-700);
  font-variant-numeric: tabular-nums;
}

.action-hint {
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
}

.deadline {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--muted-2);
}

.block-btn {
  width: 100%;
}

.link-row {
  display: flex;
  justify-content: space-between;
  padding-top: 4px;
}

.mini-summary {
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mini-summary div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 12px;
  color: var(--muted);
}

.mini-summary dd {
  font-variant-numeric: tabular-nums;
}

.mini-summary .strong {
  padding-top: 6px;
  border-top: 1px solid var(--line);
  color: var(--ink-soft);
}

.mini-summary .strong dd {
  font-family: var(--font-display);
  font-size: 16px;
  color: var(--brand-700);
}

.dialog-summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  margin-bottom: 16px;
  background: var(--el-fill-color-light);
  border-radius: var(--radius-control);
  font-size: 12.5px;
  color: var(--ink-500);
}

.dialog-note {
  margin-bottom: 14px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--muted);
}

.field-hint {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted-2);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 18px;
}

.settle-preview {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  background: var(--el-fill-color-light);
  border-radius: var(--radius-control);
}

.preview-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--ink-500);
  font-variant-numeric: tabular-nums;
}

.preview-row.total {
  padding-top: 8px;
  border-top: 1px solid var(--line);
  color: var(--ink);
}

.preview-row.total strong {
  font-family: var(--font-display);
  font-size: 22px;
  color: var(--brand-700);
}

@media (max-width: 1024px) {
  .detail-layout {
    grid-template-columns: 1fr;
  }

  .action-card {
    position: static;
  }
}

@media (max-width: 720px) {
  .detail-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }

  .info-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .info-grid .span-3 {
    grid-column: span 2;
  }

  .history-list li {
    grid-template-columns: 70px minmax(0, 1fr);
    row-gap: 4px;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
