<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { cancelBooking, getBooking, getCancelQuote, listBookingReports, payBooking,
  getChangeQuote, submitChange, payBookingChange, cancelBookingChange,
  createBookingReview, listStores, getStore } from '../../api/boarding';
import {
  BOARDING_STEPS,
  REPORT_FIELDS,
  boardingStatusMap,
  boardingStep,
  refundTierHint,
  reportFieldLabel,
  weekdayLabel,
} from '../../utils/boarding';
import {
  CHANGE_STATUS_MAP,
  changeQuoteView,
  changeRouteText,
  changeSubmitErrorText,
  pendingChangeNotice,
} from '../../utils/boardingChange';
import {
  canReview,
  ratingAvgText,
  reviewBlockedReason,
  reviewStatusMap,
  reviewSubmitErrorText,
  toReviewPayload,
  validateReviewForm,
} from '../../utils/review';
import { formatCents } from '../../utils';
import { petSpeciesLabel } from '../../utils/pet';
import { formatDateTime, parseUtc } from '../../utils/datetime';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();

const booking = ref(null);
const loading = ref(false);
const notFound = ref(false);
const loadError = ref(false);
const paying = ref(false);
const now = ref(Date.now());
let timer = null;

const activeStep = computed(() => Math.max(boardingStep(booking.value?.status), 0));
const isTerminal = computed(() =>
  ['cancelled', 'rejected', 'no_show'].includes(booking.value?.status)
);
const canPay = computed(() => booking.value?.status === 'pending_payment');
const canCancel = computed(() => ['pending_payment', 'confirmed'].includes(booking.value?.status));

const deadline = computed(() => parseUtc(booking.value?.pay_deadline_at));

const payExpired = computed(() => Boolean(deadline.value) && deadline.value.getTime() <= now.value);

const remainingText = computed(() => {
  if (!deadline.value) return '';
  const diff = deadline.value.getTime() - now.value;
  if (diff <= 0) return '支付窗口已结束';
  const minutes = Math.floor(diff / 60000);
  const seconds = Math.floor((diff % 60000) / 1000);
  return `支付剩余 ${minutes}:${String(seconds).padStart(2, '0')}`;
});

const refundText = computed(() => {
  const value = booking.value;
  if (value?.refund_cents === null || value?.refund_cents === undefined) return '';
  const rate = Math.round(Number(value.refund_rate || 0) * 100);
  return `已退 ${formatCents(value.refund_cents)}（${rate}%）`;
});

const balanceDue = computed(() =>
  Math.max(
    0,
    Number(booking.value?.balance_cents || 0) - Number(booking.value?.balance_paid_cents || 0)
  )
);
const hasCheckin = computed(() => Boolean(booking.value?.checkin_at));
const hasCheckout = computed(() => Boolean(booking.value?.actual_check_out_date));

async function fetchBooking() {
  loading.value = true;
  loadError.value = false;
  notFound.value = false;
  try {
    booking.value = await getBooking(route.params.id);
    document.title = `${booking.value.booking_no} · 预约详情 · CC Shop`;
    await loadReports();
  } catch (e) {
    booking.value = null;
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

// 日报时间轴（B-17）：详情已聚合 daily_reports，缺失时回退独立接口，失败不影响详情
const reports = ref([]);

function sortReports(list) {
  return [...(list || [])].sort((a, b) => (a.report_date < b.report_date ? 1 : -1));
}

async function loadReports() {
  const aggregated = booking.value?.daily_reports;
  if (Array.isArray(aggregated)) {
    reports.value = sortReports(aggregated);
    return;
  }
  try {
    const data = await listBookingReports(booking.value.id);
    reports.value = sortReports(Array.isArray(data) ? data : data.list || data.reports || []);
  } catch (e) {
    reports.value = [];
  }
}

async function pay() {
  if (payExpired.value) {
    ElMessage.warning('支付已超时，预约已取消');
    await fetchBooking();
    return;
  }
  const confirmed = await ElMessageBox.confirm(
    `需支付定金 ${formatCents(booking.value.deposit_cents)}，支付成功后房态锁定。`,
    '支付定金',
    { type: 'warning', confirmButtonText: '确认支付', cancelButtonText: '稍后支付' }
  ).catch(() => false);
  if (!confirmed) return;
  paying.value = true;
  try {
    booking.value = await payBooking(booking.value.id);
    ElMessage.success('定金支付成功，预约已确认');
  } catch (e) {
    // 支付窗口过期时后端会惰性取消，统一按契约文案提示
    const timedOut = deadline.value && deadline.value.getTime() <= Date.now();
    await fetchBooking();
    if (e.response?.status === 400 && timedOut) {
      ElMessage.error('支付已超时，预约已取消');
    }
  } finally {
    paying.value = false;
  }
}

// ---- 取消预约 ----
const cancelVisible = ref(false);
const quote = ref(null);
const quoteLoading = ref(false);
const reason = ref('');
const ackNoRefund = ref(false);
const cancelling = ref(false);

const tierHint = computed(() => refundTierHint(quote.value?.tier));
const needAck = computed(() => quote.value?.cancelable && quote.value?.tier === 'none');

async function openCancel() {
  cancelVisible.value = true;
  quote.value = null;
  reason.value = '';
  ackNoRefund.value = false;
  quoteLoading.value = true;
  try {
    quote.value = await getCancelQuote(booking.value.id);
  } catch (e) {
    quote.value = null;
  } finally {
    quoteLoading.value = false;
  }
}

async function confirmCancel() {
  if (!quote.value?.cancelable) return;
  if (needAck.value && !ackNoRefund.value) {
    ElMessage.warning('请先确认已了解当日取消不退款');
    return;
  }
  cancelling.value = true;
  try {
    await cancelBooking(booking.value.id, reason.value.trim());
    cancelVisible.value = false;
    ElMessage.success('预约已取消，房态已释放');
    await fetchBooking();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    cancelling.value = false;
  }
}

// ---- 跨店改签（B-20）----
const pendingChange = computed(
  () => (booking.value?.changes || []).find((change) => change.status === 'pending_payment') || null
);
const pendingNotice = computed(() => pendingChangeNotice(pendingChange.value));
const appliedChanges = computed(() => (booking.value?.changes || []).filter((c) => c.status !== 'pending_payment'));

const changeVisible = ref(false);
const changeStores = ref([]);
const changeRoomTypes = ref([]);
const changeRoomsLoading = ref(false);
const changeQuoteLoading = ref(false);
const changeQuote = ref(null);
const changeQuoteViewData = ref(null);
const changeSubmitting = ref(false);
const changePaying = ref(false);
const changeForm = reactive({ targetStoreId: null, targetRoomTypeId: null, dateRange: [] });

async function openChangeDialog() {
  changeVisible.value = true;
  changeQuote.value = null;
  changeQuoteViewData.value = null;
  changeForm.targetStoreId = null;
  changeForm.targetRoomTypeId = null;
  changeForm.dateRange = [];
  if (!changeStores.value.length) {
    try {
      changeStores.value = await listStores();
    } catch (e) {
      // 拦截器已提示
    }
  }
}

async function onChangeStoreChange() {
  changeForm.targetRoomTypeId = null;
  changeRoomTypes.value = [];
  changeQuote.value = null;
  changeQuoteViewData.value = null;
  if (!changeForm.targetStoreId) return;
  changeRoomsLoading.value = true;
  try {
    const store = await getStore(changeForm.targetStoreId);
    changeRoomTypes.value = (store.room_types || []).filter((room) => room.status === 'active');
  } catch (e) {
    changeRoomTypes.value = [];
  } finally {
    changeRoomsLoading.value = false;
  }
}

function validateChangeForm() {
  if (!changeForm.targetStoreId) return '请选择目标门店';
  if (!changeForm.targetRoomTypeId) return '请选择目标房型';
  const [checkIn, checkOut] = changeForm.dateRange || [];
  if (!checkIn || !checkOut) return '请选择新的入住与离店日期';
  return '';
}

async function fetchChangeQuote() {
  changeQuote.value = null;
  changeQuoteViewData.value = null;
  const error = validateChangeForm();
  if (error) {
    ElMessage.warning(error);
    return;
  }
  changeQuoteLoading.value = true;
  try {
    const quote = await getChangeQuote(booking.value.id, {
      targetStoreId: changeForm.targetStoreId,
      targetRoomTypeId: changeForm.targetRoomTypeId,
      checkInDate: changeForm.dateRange[0],
      checkOutDate: changeForm.dateRange[1],
    });
    changeQuote.value = quote;
    changeQuoteViewData.value = changeQuoteView(quote);
  } catch (e) {
    // 报价结构性错误（400）由拦截器提示
  } finally {
    changeQuoteLoading.value = false;
  }
}

async function confirmChange() {
  if (!changeQuote.value) return;
  changeSubmitting.value = true;
  try {
    const result = await submitChange(booking.value.id, {
      targetStoreId: changeForm.targetStoreId,
      targetRoomTypeId: changeForm.targetRoomTypeId,
      checkInDate: changeForm.dateRange[0],
      checkOutDate: changeForm.dateRange[1],
    });
    changeVisible.value = false;
    if (result.status === 'applied') {
      ElMessage.success('改签已生效，预约信息已更新');
    } else {
      ElMessage.warning('改签单已创建，补齐差价前预约不会变更');
    }
    await fetchBooking();
  } catch (e) {
    ElMessage.error(changeSubmitErrorText(e));
  } finally {
    changeSubmitting.value = false;
  }
}

async function payPendingChange() {
  const change = pendingChange.value;
  if (!change) return;
  const confirmed = await ElMessageBox.confirm(
    `模拟支付差价 ${formatCents(Math.max(0, change.diff_cents))}，支付成功后改签立即生效。`,
    '补差价',
    { type: 'warning', confirmButtonText: '确认支付', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  changePaying.value = true;
  try {
    await payBookingChange(booking.value.id, change.id);
    ElMessage.success('差价支付成功，改签已生效');
    await fetchBooking();
  } catch (e) {
    ElMessage.error(changeSubmitErrorText(e));
    await fetchBooking();
  } finally {
    changePaying.value = false;
  }
}

async function cancelPendingChange() {
  const change = pendingChange.value;
  if (!change) return;
  const confirmed = await ElMessageBox.confirm(
    '取消后该改签单作废，预约与房态保持不变。确定取消？',
    '取消改签',
    { type: 'warning', confirmButtonText: '确认取消', cancelButtonText: '保留' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await cancelBookingChange(booking.value.id, change.id);
    ElMessage.success('改签单已取消');
    await fetchBooking();
  } catch (e) {
    ElMessage.error(changeSubmitErrorText(e));
  }
}

// ---- 离店评价（B-21）----
const reviewVisible = ref(false);
const reviewSubmitting = ref(false);
const reviewForm = reactive({ rating: 0, content: '', photoUrls: ['', '', ''] });
const reviewError = ref('');

const reviewEntry = computed(() => booking.value?.review || null);

function openReviewDialog() {
  reviewForm.rating = 0;
  reviewForm.content = '';
  reviewForm.photoUrls = ['', '', ''];
  reviewError.value = '';
  reviewVisible.value = true;
}

async function submitReview() {
  reviewError.value = validateReviewForm({
    rating: reviewForm.rating,
    content: reviewForm.content,
    photoUrls: reviewForm.photoUrls,
  });
  if (reviewError.value) return;
  reviewSubmitting.value = true;
  try {
    await createBookingReview(booking.value.id, toReviewPayload(reviewForm));
    reviewVisible.value = false;
    ElMessage.success('评价提交成功，感谢反馈');
    await fetchBooking();
  } catch (e) {
    ElMessage.error(reviewSubmitErrorText(e));
  } finally {
    reviewSubmitting.value = false;
  }
}

onMounted(async () => {
  await fetchBooking();
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div class="booking-detail">
    <router-link to="/boarding/bookings" class="back-link">← 我的预约</router-link>

    <LoadingSkeleton v-if="loading && !booking" variant="detail" />

    <EmptyState
      v-else-if="notFound"
      mark="约"
      title="预约不存在"
      hint="该预约可能不属于当前账号，或已被删除。"
    >
      <el-button type="primary" @click="router.push('/boarding/bookings')">返回我的预约</el-button>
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
        <div class="head-text">
          <p class="eyebrow">Booking</p>
          <div class="head-title-row">
            <h1 class="page-title">预约详情</h1>
            <StatusTag :status="booking.status" :map="boardingStatusMap" />
          </div>
          <p class="page-sub">
            预约号 <span class="mono">{{ booking.booking_no }}</span> · 创建于
            {{ formatDateTime(booking.created_at) }}
          </p>
        </div>
        <div class="head-actions">
          <el-button v-if="canPay" type="primary" :loading="paying" :disabled="payExpired" @click="pay">
            {{ payExpired ? '支付窗口已结束' : '支付定金' }}
          </el-button>
          <el-button v-if="booking.can_change" @click="openChangeDialog">申请改签</el-button>
          <el-button v-if="canCancel" @click="openCancel">取消预约</el-button>
        </div>
      </header>

      <!-- Q-09：差价未补不生效 -->
      <el-alert
        v-if="pendingChange"
        type="warning"
        :closable="false"
        class="pending-alert"
      >
        <template #title>
          {{ pendingNotice }}
        </template>
        <div class="pending-actions">
          <el-button size="small" type="primary" :loading="changePaying" @click="payPendingChange">
            补差价（{{ formatCents(Math.max(0, pendingChange.diff_cents)) }}）
          </el-button>
          <el-button size="small" @click="cancelPendingChange">取消改签</el-button>
        </div>
      </el-alert>

      <div v-if="isTerminal" class="status-banner" :class="`tone-${boardingStatusMap[booking.status]?.tone}`">
        <div>
          <strong>{{ boardingStatusMap[booking.status]?.label }}</strong>
          <p v-if="booking.status === 'cancelled'">
            取消时间 {{ formatDateTime(booking.cancelled_at) }}
            <template v-if="booking.cancel_reason"> · 原因：{{ booking.cancel_reason }}</template>
            <template v-if="refundText"> · {{ refundText }}</template>
          </p>
        </div>
      </div>

      <el-steps v-else :active="activeStep" finish-status="success" class="booking-steps" align-center>
        <el-step v-for="step in BOARDING_STEPS" :key="step.key" :title="step.label" />
      </el-steps>

      <div class="detail-layout">
        <div class="detail-main">
          <section class="info-card">
            <h2 class="card-title">入住信息</h2>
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
                <dt>门店接单</dt>
                <dd>{{ formatDateTime(booking.store_confirmed_at, { fallback: '待门店接单' }) }}</dd>
              </div>
            </dl>
          </section>

          <section v-if="hasCheckin" class="info-card">
            <h2 class="card-title">入住登记</h2>
            <dl class="info-grid">
              <div>
                <dt>笼位编号</dt>
                <dd class="mono">{{ booking.cage_code || '—' }}</dd>
              </div>
              <div>
                <dt>实际入住时间</dt>
                <dd>{{ formatDateTime(booking.checkin_at) }}</dd>
              </div>
              <div>
                <dt>入住体重</dt>
                <dd>
                  {{
                    booking.checkin_weight_kg !== null && booking.checkin_weight_kg !== undefined
                      ? `${booking.checkin_weight_kg} kg`
                      : '未称重'
                  }}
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
          </section>

          <section v-if="hasCheckout" class="info-card">
            <h2 class="card-title">离店报告</h2>
            <dl class="info-grid">
              <div>
                <dt>实际离店日期</dt>
                <dd>{{ booking.actual_check_out_date }} {{ weekdayLabel(booking.actual_check_out_date) }}</dd>
              </div>
              <div>
                <dt>超期晚数</dt>
                <dd>
                  <span :class="{ 'is-overdue': booking.overdue_nights > 0 }">
                    {{ booking.overdue_nights || 0 }} 晚
                  </span>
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
                <dt>尾款已结清</dt>
                <dd>{{ formatCents(booking.balance_paid_cents || 0) }}</dd>
              </div>
              <div>
                <dt>结清时间</dt>
                <dd>{{ formatDateTime(booking.settled_at, { fallback: '未结清' }) }}</dd>
              </div>
            </dl>
            <p class="report-hint" :class="{ 'is-due': balanceDue > 0 }">
              <template v-if="balanceDue > 0">
                尾款 {{ formatCents(balanceDue) }} 待门店结清，结清后预约会标记为已完成。
              </template>
              <template v-else>
                尾款已结清，寄养服务已完成；笼位占用已在离店时释放。
              </template>
            </p>
          </section>

          <section class="info-card">
            <h2 class="card-title">费用明细</h2>
            <ul class="nightly-list">
              <li v-for="night in booking.nightly" :key="night.date">
                <span>{{ night.date }} {{ weekdayLabel(night.date) }}</span>
                <span>{{ formatCents(night.price_cents) }}</span>
              </li>
            </ul>
            <dl class="amount-list">
              <div>
                <dt>房费合计 · {{ booking.nights }} 晚</dt>
                <dd>{{ formatCents(booking.room_total_cents) }}</dd>
              </div>
              <div>
                <dt>定金（{{ Math.round(Number(booking.deposit_rate || 0) * 100) }}%）</dt>
                <dd>{{ formatCents(booking.deposit_cents) }}</dd>
              </div>
              <div>
                <dt>已支付</dt>
                <dd>{{ formatCents(booking.paid_cents) }}</dd>
              </div>
              <div v-if="booking.surcharge_cents">
                <dt>超期加收（{{ booking.overdue_nights }} 晚）</dt>
                <dd>{{ formatCents(booking.surcharge_cents) }}</dd>
              </div>
              <div v-if="booking.balance_cents">
                <dt>尾款</dt>
                <dd>{{ formatCents(booking.balance_cents) }}</dd>
              </div>
              <div v-if="booking.balance_paid_cents" class="refund-row">
                <dt>尾款已结清</dt>
                <dd>{{ formatCents(booking.balance_paid_cents) }}</dd>
              </div>
              <div v-if="booking.refund_cents !== null && booking.refund_cents !== undefined" class="refund-row">
                <dt>已退定金</dt>
                <dd>{{ formatCents(booking.refund_cents) }}</dd>
              </div>
            </dl>
            <p class="amount-note">金额为下单时快照，后续调价不影响本单。</p>
          </section>

          <section v-if="appliedChanges.length || pendingChange" class="info-card">
            <h2 class="card-title">改签记录</h2>
            <ul class="change-list">
              <li v-for="change in (pendingChange ? [pendingChange, ...appliedChanges] : appliedChanges)" :key="change.id" class="change-item">
                <div class="change-head">
                  <span class="change-no mono">{{ change.change_no }}</span>
                  <StatusTag :status="change.status" :map="CHANGE_STATUS_MAP" />
                </div>
                <p class="change-route">{{ changeRouteText(change) }}</p>
                <p class="change-meta">
                  <span :class="{ 'is-diff-negative': change.diff_cents < 0 }">
                    {{ change.diff_cents > 0 ? `补差价 ${formatCents(change.diff_cents)}` : change.diff_cents < 0 ? `退差价 ${formatCents(-change.diff_cents)}` : '无差价' }}
                  </span>
                  <template v-if="change.reason"> · 原因：{{ change.reason }}</template>
                  <template v-if="change.applied_at"> · 生效于 {{ formatDateTime(change.applied_at) }}</template>
                </p>
              </li>
            </ul>
            <p class="change-note">改签总额 = 房费 + 附加服务；待补差价期间预约信息与房态均保持不变。</p>
          </section>

          <section v-if="reports.length" class="info-card">
            <h2 class="card-title">每日日报</h2>
            <ul class="report-timeline">
              <li v-for="report in reports" :key="report.id || report.report_date" class="report-item">
                <div class="report-head">
                  <span class="report-date">{{ report.report_date }}</span>
                  <span class="report-author">
                    {{ report.creator_name || report.created_by_name || '门店店员' }}
                  </span>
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
                <div class="report-tags">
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
          </section>

          <section class="info-card">
            <h2 class="card-title">到店与联系</h2>
            <dl class="info-grid">
              <div>
                <dt>联系人</dt>
                <dd>{{ booking.contact_name }}</dd>
              </div>
              <div>
                <dt>联系电话</dt>
                <dd>{{ booking.contact_phone }}</dd>
              </div>
              <div class="span-2">
                <dt>备注</dt>
                <dd>{{ booking.notes || '未填写' }}</dd>
              </div>
            </dl>
          </section>
        </div>

        <aside class="action-card">
          <p class="eyebrow">Next Step</p>
          <template v-if="canPay">
            <p class="action-title">等待支付定金</p>
            <p class="countdown" :class="{ expired: remainingText.includes('结束') }">{{ remainingText }}</p>
            <p v-if="deadline" class="action-hint">
              支付截止 {{ formatDateTime(booking.pay_deadline_at) }}（本地时间）
            </p>
            <p class="action-hint">
              定金 {{ formatCents(booking.deposit_cents) }}，支付成功后预约转为已确认；超时未支付会自动取消并释放房态。
            </p>
            <el-button
              type="primary"
              size="large"
              class="block-btn"
              :loading="paying"
              :disabled="payExpired"
              @click="pay"
            >
              {{ payExpired ? '支付窗口已结束' : '支付定金' }}
            </el-button>
            <p v-if="payExpired" class="action-hint">支付已超时，无法继续支付；取消预约后会释放房态，可重新选择日期预约。</p>
          </template>

          <template v-else-if="booking.status === 'confirmed'">
            <p class="action-title">已支付定金</p>
            <p class="action-hint">
              到店后向门店出示预约号即可办理入住。如需取消，请先查看退款档位再确认。
            </p>
          </template>

          <template v-else-if="booking.status === 'checked_in'">
            <p class="action-title">已入住</p>
            <p class="action-hint">
              笼位 <span class="mono">{{ booking.cage_code || '—' }}</span>。离店时门店会按实际离店日结算超期加收与尾款，
              进度会同步到本页，入住期间不支持在线取消。
            </p>
          </template>

          <template v-else-if="booking.status === 'checked_out'">
            <p class="action-title">{{ balanceDue > 0 ? '已离店，待结算' : '尾款已结清' }}</p>
            <p v-if="balanceDue > 0" class="action-charge">{{ formatCents(balanceDue) }}</p>
            <p class="action-hint">
              <template v-if="balanceDue > 0">
                尾款 = 房费 − 定金 + 超期加收（{{ booking.overdue_nights || 0 }} 晚），门店结清后预约完成。
              </template>
              <template v-else>尾款已结清，等待门店完成预约即可结束流程。</template>
            </p>
          </template>

          <template v-else-if="booking.status === 'completed'">
            <p class="action-title">已完成</p>
            <template v-if="reviewEntry">
              <div class="review-block">
                <div class="review-rating-row">
                  <el-rate :model-value="reviewEntry.rating" disabled />
                  <span class="review-status-tag" :class="reviewEntry.status === 'hidden' ? 'is-hidden' : ''">
                    {{ reviewStatusMap[reviewEntry.status]?.label }}
                  </span>
                </div>
                <p v-if="reviewEntry.content" class="review-content">{{ reviewEntry.content }}</p>
                <p v-if="reviewEntry.status === 'hidden'" class="review-hidden-hint">
                  该评价已被平台隐藏，仅自己可见，不计入门店评分。
                </p>
              </div>
            </template>
            <template v-else>
              <el-button type="primary" size="large" class="block-btn" @click="openReviewDialog">
                写评价
              </el-button>
              <p class="action-hint">本次寄养已完成，欢迎评价本次服务；评价提交后不可修改，每单仅限一次。</p>
            </template>
          </template>

          <template v-else>
            <p class="action-title">预约已结束</p>
            <p class="action-hint">
              <template v-if="refundText">{{ refundText }}，房态已释放。</template>
              <template v-else>该预约已结束，无需进一步操作。</template>
            </p>
          </template>

          <div v-if="canCancel" class="cancel-block">
            <el-button class="block-btn" @click="openCancel">取消预约</el-button>
            <p class="cancel-hint">取消前会展示退款金额与扣除项，需再次确认。</p>
          </div>

          <ul v-if="canPay || canCancel" class="policy-list">
            <li>距入住超过 48 小时：全额退定金</li>
            <li>48 小时内且非入住当日：退 50%</li>
            <li>入住当日取消：定金不退</li>
          </ul>
        </aside>
      </div>
    </template>

    <el-dialog
      v-model="cancelVisible"
      title="取消预约"
      width="520px"
      :close-on-click-modal="false"
    >
      <div v-if="quoteLoading" class="quote-loading">正在计算退款金额…</div>

      <template v-else-if="quote">
        <div class="quote-head">
          <div>
            <p class="quote-label">本次取消预计退款</p>
            <p class="quote-amount">{{ formatCents(quote.refund_cents) }}</p>
          </div>
          <span class="quote-tier" :class="`tier-${tierHint.tone}`">{{ quote.tier_label }}</span>
        </div>

        <p class="quote-message">{{ quote.message }}</p>

        <dl class="quote-facts">
          <div>
            <dt>定金</dt>
            <dd>{{ formatCents(quote.deposit_cents) }}</dd>
          </div>
          <div>
            <dt>退款比例</dt>
            <dd>{{ quote.tier === 'unpaid' ? '—' : `${Math.round(Number(quote.refund_rate || 0) * 100)}%` }}</dd>
          </div>
          <div>
            <dt>距入住</dt>
            <dd>{{ Number(quote.hours_to_check_in) > 0 ? `${quote.hours_to_check_in} 小时` : '已到入住日' }}</dd>
          </div>
          <div>
            <dt>扣除</dt>
            <dd>{{ quote.tier === 'unpaid' ? '—' : formatCents(quote.deduct_cents) }}</dd>
          </div>
        </dl>

        <div class="quote-rules">
          <p>退款规则</p>
          <ul>
            <li v-for="rule in quote.rules" :key="rule">{{ rule }}</li>
          </ul>
        </div>

        <el-input
          v-model="reason"
          type="textarea"
          :rows="2"
          maxlength="200"
          show-word-limit
          placeholder="取消原因（选填，最多 200 字）"
          class="quote-reason"
        />

        <el-checkbox v-if="needAck" v-model="ackNoRefund" class="quote-ack">
          我已了解：入住当日取消，定金不退还
        </el-checkbox>

        <p v-if="!quote.cancelable" class="quote-blocked">{{ quote.message }}</p>
      </template>

      <template #footer>
        <el-button @click="cancelVisible = false">保留预约</el-button>
        <el-button
          type="danger"
          :loading="cancelling"
          :disabled="!quote?.cancelable || quoteLoading"
          @click="confirmCancel"
        >
          确认取消
        </el-button>
      </template>
    </el-dialog>

    <!-- 申请改签：门店/房型/日期 → 报价 → 提交（差价 > 0 待补差，≤ 0 直生效） -->
    <el-dialog
      v-model="changeVisible"
      title="申请改签"
      width="560px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="目标门店" required>
          <el-select
            v-model="changeForm.targetStoreId"
            placeholder="选择目标门店"
            style="width: 100%"
            @change="onChangeStoreChange"
          >
            <el-option
              v-for="store in changeStores"
              :key="store.id"
              :label="store.name"
              :value="store.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="目标房型" required>
          <el-select
            v-model="changeForm.targetRoomTypeId"
            placeholder="选择目标房型"
            style="width: 100%"
            :loading="changeRoomsLoading"
            :disabled="!changeForm.targetStoreId"
          >
            <el-option
              v-for="room in changeRoomTypes"
              :key="room.id"
              :label="`${room.name} · ${formatCents(room.daily_price_cents)}/晚`"
              :value="room.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="新的入住 / 离店日期" required>
          <el-date-picker
            v-model="changeForm.dateRange"
            type="daterange"
            value-format="YYYY-MM-DD"
            start-placeholder="入住日期"
            end-placeholder="离店日期"
            style="width: 100%"
            @change="changeQuote = null; changeQuoteViewData = null"
          />
        </el-form-item>
      </el-form>

      <div v-if="changeQuoteLoading" class="quote-loading">正在计算改签报价…</div>
      <template v-else-if="changeQuoteViewData">
        <div v-if="changeQuoteViewData.blocked" class="change-blocked" role="alert">
          {{ changeQuoteViewData.message }}
        </div>
        <div v-else class="change-quote-panel">
          <dl class="change-quote-facts">
            <div>
              <dt>当前总额</dt>
              <dd>{{ formatCents(changeQuote.from_total_cents) }}</dd>
            </div>
            <div>
              <dt>改签后总额</dt>
              <dd>{{ formatCents(changeQuote.to_total_cents) }}</dd>
            </div>
            <div>
              <dt>差价</dt>
              <dd>{{ changeQuoteViewData.diffText }}</dd>
            </div>
            <div v-if="changeQuoteViewData.payText">
              <dt>需补差价</dt>
              <dd class="is-pay">{{ changeQuoteViewData.payText }}</dd>
            </div>
            <div v-if="changeQuoteViewData.refundText">
              <dt>将退差价</dt>
              <dd class="is-refund">{{ changeQuoteViewData.refundText }}</dd>
            </div>
          </dl>
          <p class="change-quote-note">
            {{ changeQuote.pay_cents > 0 ? '提交后需在 30 分钟内补齐差价，补差完成前预约与房态不会变更。' : '差价无需补付，提交后改签直接生效（差价部分原路退回）。' }}
          </p>
        </div>
      </template>

      <template #footer>
        <el-button @click="changeVisible = false">取消</el-button>
        <el-button
          v-if="!changeQuote"
          type="primary"
          :loading="changeQuoteLoading"
          @click="fetchChangeQuote"
        >
          查询报价
        </el-button>
        <el-button
          v-else
          type="primary"
          :loading="changeSubmitting"
          :disabled="changeQuoteViewData?.blocked"
          @click="confirmChange"
        >
          提交改签
        </el-button>
      </template>
    </el-dialog>

    <!-- 写评价：一单一评、不可修改（Q-10） -->
    <el-dialog
      v-model="reviewVisible"
      title="评价本次寄养"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="总体评分" required>
          <el-rate v-model="reviewForm.rating" show-text />
        </el-form-item>
        <el-form-item label="评价内容（可选）">
          <el-input
            v-model="reviewForm.content"
            type="textarea"
            :rows="3"
            maxlength="500"
            show-word-limit
            placeholder="说说这次寄养的体验（最多 500 字）"
          />
        </el-form-item>
        <el-form-item label="照片（可选，最多 3 张）">
          <el-input
            v-for="(_, index) in reviewForm.photoUrls"
            :key="index"
            v-model="reviewForm.photoUrls[index]"
            maxlength="500"
            placeholder="https://... 图片地址"
            class="review-photo-input"
          />
        </el-form-item>
      </el-form>
      <p v-if="reviewError" class="review-error" role="alert">{{ reviewError }}</p>
      <p class="review-note">提交后不可修改；平台审核不通过会隐藏评价，仅自己可见。</p>
      <template #footer>
        <el-button @click="reviewVisible = false">取消</el-button>
        <el-button type="primary" :loading="reviewSubmitting" @click="submitReview">提交评价</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.booking-detail {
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
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink-soft);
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

.info-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px 20px;
}

.info-grid .span-2 {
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

.nightly-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  background: var(--el-fill-color-light);
  border-radius: var(--radius-control);
  font-size: 12.5px;
  color: var(--ink-500);
  font-variant-numeric: tabular-nums;
}

.nightly-list li {
  display: flex;
  justify-content: space-between;
}

.amount-list {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.amount-list div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 13px;
  color: var(--ink-soft);
}

.amount-list dd {
  font-variant-numeric: tabular-nums;
}

.amount-list .refund-row dd {
  color: var(--el-color-success-dark-2);
}

.amount-note {
  margin-top: 10px;
  font-size: 11.5px;
  color: var(--muted-2);
}

/* 每日日报时间轴 */
.report-timeline {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.report-item {
  position: relative;
  padding: 14px 16px 14px 20px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
}

.report-item::before {
  content: '';
  position: absolute;
  left: 8px;
  top: 20px;
  bottom: 20px;
  width: 2px;
  background: var(--brand-100);
}

.report-head {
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
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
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

.is-overdue {
  color: var(--danger);
}

.report-hint {
  margin-top: 14px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--moss);
  background: var(--el-color-success-light-9);
  border: 1px solid var(--el-color-success-light-7);
  border-radius: var(--radius-control);
}

.report-hint.is-due {
  color: var(--brand-700);
  background: var(--brand-100);
  border-color: var(--el-color-primary-light-7);
}

.countdown {
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--brand-700);
  letter-spacing: 0.04em;
}

.countdown.expired {
  color: var(--danger);
}

.action-hint {
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
}

.block-btn {
  width: 100%;
}

.cancel-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.cancel-hint {
  font-size: 11px;
  color: var(--muted-2);
  line-height: 1.6;
}

.policy-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 12px;
  border-top: 1px dashed var(--line);
  font-size: 11.5px;
  color: var(--muted-2);
  line-height: 1.6;
}

.policy-list li::before {
  content: '·';
  margin-right: 5px;
}

.quote-loading {
  padding: 30px 0;
  text-align: center;
  font-size: 13px;
  color: var(--muted);
}

.quote-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--line);
}

.quote-label {
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
}

.quote-amount {
  font-family: var(--font-display);
  font-size: 30px;
  color: var(--brand-700);
  line-height: 1.3;
}

.quote-tier {
  padding: 4px 10px;
  font-size: 11.5px;
  border-radius: var(--radius-pill);
  border: 1px solid transparent;
  white-space: nowrap;
}

.tier-green {
  color: var(--el-color-success-dark-2);
  background: var(--el-color-success-light-9);
  border-color: var(--el-color-success-light-7);
}

.tier-warn {
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border-color: var(--el-color-warning-light-7);
}

.tier-danger {
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border-color: var(--el-color-danger-light-7);
}

.tier-neutral {
  color: var(--ink-500);
  background: var(--el-fill-color);
  border-color: var(--line);
}

.quote-message {
  margin: 12px 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft);
}

.quote-facts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  padding: 12px 0;
  border-top: 1px dashed var(--line);
  border-bottom: 1px dashed var(--line);
}

.quote-facts dt {
  font-size: 10.5px;
  color: var(--muted-2);
  margin-bottom: 3px;
}

.quote-facts dd {
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.quote-rules {
  margin-top: 12px;
  font-size: 12px;
  color: var(--muted);
}

.quote-rules p {
  margin-bottom: 6px;
  color: var(--ink-500);
}

.quote-rules ul {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.quote-reason {
  margin-top: 14px;
}

.quote-ack {
  margin-top: 12px;
  height: auto;
  white-space: normal;
  align-items: flex-start;
}

.quote-ack :deep(.el-checkbox__label) {
  font-size: 12.5px;
  color: var(--danger);
  line-height: 1.6;
  white-space: normal;
}

.quote-blocked {
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--danger);
}

/* 改签记录与对话框 */
.pending-alert {
  margin-top: 4px;
}

.pending-alert :deep(.el-alert__content) {
  width: 100%;
}

.pending-actions {
  display: flex;
  gap: 10px;
  margin-top: 8px;
}

.change-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.change-item {
  padding: 12px 14px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
}

.change-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.change-no {
  font-size: 12px;
  color: var(--ink-500);
}

.change-route {
  margin: 8px 0 4px;
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.7;
}

.change-meta {
  margin: 0;
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.change-meta .is-diff-negative {
  color: var(--el-color-success-dark-2);
}

.change-note {
  margin: 12px 0 0;
  font-size: 11.5px;
  color: var(--muted-2);
}

.change-blocked {
  padding: 12px 14px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-7);
  border-radius: var(--radius-control);
}

.change-quote-facts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
}

.change-quote-facts dt {
  font-size: 10.5px;
  color: var(--muted-2);
  margin-bottom: 4px;
}

.change-quote-facts dd {
  margin: 0;
  font-size: 14px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.change-quote-facts .is-pay {
  color: var(--brand-700);
}

.change-quote-facts .is-refund {
  color: var(--el-color-success-dark-2);
}

.change-quote-note {
  margin: 12px 0 0;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted-2);
}

/* 评价 */
.review-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.review-rating-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.review-status-tag {
  font-size: 11px;
  color: var(--muted-2);
}

.review-status-tag.is-hidden {
  color: var(--danger);
}

.review-content {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-soft);
}

.review-hidden-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--danger);
}

.review-photo-input {
  margin-bottom: 8px;
}

.review-error {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-7);
  border-radius: var(--radius-control);
}

.review-note {
  margin: 10px 0 0;
  font-size: 11.5px;
  color: var(--muted-2);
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

  .info-grid .span-2 {
    grid-column: span 2;
  }

  .quote-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
