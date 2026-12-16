<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  approveAfterSale,
  listAdminAfterSales,
  refundAfterSale,
  rejectAfterSale,
} from '../../api/afterSales';
import { formatCents } from '../../utils';
import { AFTER_SALE_FILTERS, afterSaleStatusMap } from '../../utils/afterSale';
import { formatDateTime, formatMonthDayTime } from '../../utils/datetime';
import { safeExternalUrl } from '../../utils/url';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const records = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const status = ref('');
const loading = ref(false);
const loadError = ref(false);

const hasFilter = computed(() => Boolean(status.value));
const pendingCount = computed(() => records.value.filter((item) => item.status === 'applied').length);

const detailVisible = ref(false);
const detailRecord = ref(null);

const reviewVisible = ref(false);
const reviewMode = ref('approve');
const reviewRecord = ref(null);
const reviewForm = reactive({ refundAmount: null, reason: '' });
const reviewError = ref('');
const submitting = ref(false);

async function fetchRecords() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listAdminAfterSales({
      page: page.value,
      pageSize,
      ...(status.value ? { status: status.value } : {}),
    });
    records.value = data.list || [];
    total.value = data.total || 0;
  } catch (e) {
    records.value = [];
    total.value = 0;
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function selectStatus(value) {
  if (status.value === value) return;
  status.value = value;
  page.value = 1;
  fetchRecords();
}

function changePage(value) {
  page.value = value;
  fetchRecords();
}

function openDetail(record) {
  detailRecord.value = record;
  detailVisible.value = true;
}

function openReview(record, mode) {
  reviewRecord.value = record;
  reviewMode.value = mode;
  reviewForm.refundAmount = mode === 'approve' ? Number((record.item_amount_cents / 100).toFixed(2)) : null;
  reviewForm.reason = '';
  reviewError.value = '';
  reviewVisible.value = true;
}

async function submitReview() {
  reviewError.value = '';
  const record = reviewRecord.value;
  if (!record) return;

  let refundCents = 0;
  if (reviewMode.value === 'approve') {
    const amount = Number(reviewForm.refundAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      reviewError.value = '退款金额必须大于 0';
      return;
    }
    // 表单仍按元填写，提交前四舍五入到整数分（契约 v2 只接收分）
    refundCents = Math.round(amount * 100);
    if (refundCents > record.item_amount_cents) {
      reviewError.value = `退款金额不能超过该行实付 ${formatCents(record.item_amount_cents)}`;
      return;
    }
  } else {
    const reason = reviewForm.reason.trim();
    if (!reason) {
      reviewError.value = '请填写拒绝原因（最多 200 字）';
      return;
    }
  }

  submitting.value = true;
  try {
    if (reviewMode.value === 'approve') {
      await approveAfterSale(record.id, refundCents);
      ElMessage.success('已同意售后，等待执行退款');
    } else {
      await rejectAfterSale(record.id, reviewForm.reason.trim());
      ElMessage.success('已拒绝该售后申请');
    }
    reviewVisible.value = false;
    await fetchRecords();
  } catch (e) {
    reviewError.value = e.response?.data?.message || '操作失败，请稍后重试';
  } finally {
    submitting.value = false;
  }
}

async function executeRefund(record) {
  const confirmed = await ElMessageBox.confirm(
    `确认对「${record.product_name}」执行模拟退款 ${formatCents(record.refund_amount_cents)}？（演示环境不产生真实打款）`,
    '执行退款',
    { type: 'warning', confirmButtonText: '确认退款', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  try {
    await refundAfterSale(record.id);
    ElMessage.success('已执行模拟退款');
    await fetchRecords();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  }
}

onMounted(fetchRecords);
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">After Sales</p>
        <h1 class="admin-title">售后管理</h1>
        <p class="page-sub">
          共 {{ total }} 笔 · 当前页待处理 {{ pendingCount }} 笔 · 退款金额不超过该行实付
        </p>
      </div>
      <el-button @click="fetchRecords">刷新列表</el-button>
    </header>

    <div class="toolbar">
      <div class="filter-bar" role="group" aria-label="按状态筛选售后">
        <button
          v-for="item in AFTER_SALE_FILTERS"
          :key="item.value"
          type="button"
          class="chip"
          :class="{ 'is-active': status === item.value }"
          :aria-pressed="status === item.value"
          @click="selectStatus(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <LoadingSkeleton v-if="loading && !records.length" variant="rows" :count="4" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="售后列表加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchRecords">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!records.length && hasFilter"
      mark="筛"
      title="没有符合条件的售后"
      hint="换一个状态筛选，或查看全部售后单。"
    >
      <el-button @click="selectStatus('')">查看全部</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!records.length"
      mark="售"
      title="还没有售后单"
      hint="用户在订单商品行提交售后申请后，会汇总到这里审批。"
    />

    <template v-else>
      <el-table :data="records" row-key="id">
        <el-table-column label="售后号 / 用户" min-width="176">
          <template #default="{ row }">
            <div class="cell-stack">
              <button
                type="button"
                class="as-no-btn"
                :title="`查看 ${row.after_sale_no} 详情`"
                @click="openDetail(row)"
              >
                {{ row.after_sale_no }}
              </button>
              <span class="cell-meta">{{ row.username }} · {{ formatMonthDayTime(row.applied_at) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="商品行 / 订单" min-width="180">
          <template #default="{ row }">
            <div class="cell-stack">
              <span class="cell-name">{{ row.product_name }} × {{ row.quantity }}</span>
              <span class="cell-meta">{{ row.order_no }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="type_label" label="类型" width="80" />
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <StatusTag :status="row.status" :map="afterSaleStatusMap" />
          </template>
        </el-table-column>
        <el-table-column label="行实付 / 退款" width="112">
          <template #default="{ row }">
            <div class="cell-stack">
              <span class="cell-amount">{{ formatCents(row.item_amount_cents) }}</span>
              <span v-if="row.refund_amount_cents" class="cell-refund">退 {{ formatCents(row.refund_amount_cents) }}</span>
              <span v-else class="cell-meta">未录入退款</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="128" align="right">
          <template #default="{ row }">
            <div class="row-actions">
              <el-button v-if="row.status === 'applied'" link type="primary" @click="openReview(row, 'approve')">
                同意
              </el-button>
              <el-button v-if="row.status === 'applied'" link type="danger" @click="openReview(row, 'reject')">
                拒绝
              </el-button>
              <el-button
                v-if="row.status === 'approved'"
                link
                type="primary"
                @click="executeRefund(row)"
              >
                执行退款
              </el-button>
              <el-button v-if="!['applied', 'approved'].includes(row.status)" link @click="openDetail(row)">
                详情
              </el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination
        v-if="total > pageSize"
        class="pager"
        layout="prev, pager, next"
        :current-page="page"
        :page-size="pageSize"
        :total="total"
        background
        @current-change="changePage"
      />
    </template>

    <el-dialog v-model="reviewVisible" :title="reviewMode === 'approve' ? '同意售后' : '拒绝售后'" width="480px" :close-on-click-modal="false">
      <div v-if="reviewRecord" class="review-body">
        <p class="review-item">{{ reviewRecord.product_name }} × {{ reviewRecord.quantity }}</p>
        <p class="review-meta">
          行实付 {{ formatCents(reviewRecord.item_amount_cents) }} · {{ reviewRecord.type_label }} ·
          申请原因：{{ reviewRecord.reason }}
        </p>
        <el-form label-position="top" @submit.prevent>
          <el-form-item v-if="reviewMode === 'approve'" label="退款金额（元）" required>
            <el-input-number
              v-model="reviewForm.refundAmount"
              :min="0.01"
              :max="reviewRecord.item_amount_cents / 100"
              :precision="2"
              :step="1"
              style="width: 100%"
            />
            <p class="review-hint">最多可退 {{ formatCents(reviewRecord.item_amount_cents) }}，按该行实付计算。</p>
          </el-form-item>
          <el-form-item v-else label="拒绝原因" required>
            <el-input
              v-model="reviewForm.reason"
              type="textarea"
              :rows="3"
              maxlength="200"
              show-word-limit
              placeholder="例如：凭证不足，请补充拍摄包裹面单与实物"
            />
          </el-form-item>
        </el-form>
        <p v-if="reviewError" class="review-error" role="alert">{{ reviewError }}</p>
      </div>
      <template #footer>
        <el-button @click="reviewVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitReview">
          {{ reviewMode === 'approve' ? '确认同意' : '确认拒绝' }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="detailVisible" title="售后详情" width="520px">
      <div v-if="detailRecord" class="detail-body">
        <p class="review-item">{{ detailRecord.after_sale_no }}</p>
        <dl class="detail-grid">
          <div>
            <dt>商品行</dt>
            <dd>{{ detailRecord.product_name }} × {{ detailRecord.quantity }}</dd>
          </div>
          <div>
            <dt>订单号</dt>
            <dd>{{ detailRecord.order_no }}</dd>
          </div>
          <div>
            <dt>类型 / 状态</dt>
            <dd>{{ detailRecord.type_label }} · {{ detailRecord.status_label }}</dd>
          </div>
          <div>
            <dt>行实付</dt>
            <dd>{{ formatCents(detailRecord.item_amount_cents) }}</dd>
          </div>
          <div>
            <dt>退款金额</dt>
            <dd>{{ detailRecord.refund_amount_cents ? formatCents(detailRecord.refund_amount_cents) : '—' }}</dd>
          </div>
          <div>
            <dt>申请时间</dt>
            <dd>{{ formatDateTime(detailRecord.applied_at) }}</dd>
          </div>
          <div v-if="detailRecord.reviewed_at">
            <dt>审批</dt>
            <dd>
              {{ detailRecord.approver_name || '—' }} ·
              {{ formatDateTime(detailRecord.reviewed_at) }}
            </dd>
          </div>
          <div v-if="detailRecord.refunded_at">
            <dt>退款时间</dt>
            <dd>{{ formatDateTime(detailRecord.refunded_at) }}</dd>
          </div>
        </dl>
        <p class="detail-label">申请原因</p>
        <p class="detail-reason">{{ detailRecord.reason }}</p>
        <p v-if="detailRecord.reject_reason" class="detail-label">拒绝原因</p>
        <p v-if="detailRecord.reject_reason" class="detail-reason is-reject">
          {{ detailRecord.reject_reason }}
        </p>
        <p v-if="detailRecord.evidence_url" class="detail-label">凭证</p>
        <a
          v-if="detailRecord.evidence_url && safeExternalUrl(detailRecord.evidence_url)"
          :href="safeExternalUrl(detailRecord.evidence_url)"
          target="_blank"
          rel="noopener noreferrer"
          referrerpolicy="no-referrer"
          class="detail-evidence"
        >
          {{ detailRecord.evidence_url }}
        </a>
        <span v-else-if="detailRecord.evidence_url" class="detail-evidence is-unsafe">
          链接不可访问（仅支持 http/https）：{{ detailRecord.evidence_url }}
        </span>
      </div>
      <template #footer>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  min-height: 34px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--ink-soft);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.chip:hover {
  border-color: var(--brand-600);
  color: var(--brand-700);
}

.chip.is-active {
  color: var(--surface);
  background: var(--ink);
  border-color: var(--ink);
}

.as-no-btn {
  padding: 0;
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--ink-soft);
  text-align: left;
  background: transparent;
  border: 0;
  border-bottom: 1px dashed var(--line-strong);
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.16s ease, border-color 0.16s ease;
}

.as-no-btn:hover {
  color: var(--brand-700);
  border-color: var(--brand-600);
}

.as-no-btn:focus-visible {
  outline: 2px solid var(--brand-600);
  outline-offset: 2px;
}

.cell-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cell-name {
  font-family: var(--font-display);
  font-size: 13.5px;
  color: var(--ink);
}

.cell-meta {
  font-size: 11px;
  color: var(--muted-2);
}

.cell-amount {
  font-family: var(--font-display);
  font-size: 13.5px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.cell-refund {
  font-size: 11px;
  color: var(--brand-700);
  font-variant-numeric: tabular-nums;
}

.row-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 2px;
}

.pager {
  margin-top: 16px;
  justify-content: flex-end;
}

.review-item {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.review-meta {
  margin: 0 0 18px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.review-hint {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: var(--muted-2);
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

.detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 20px;
  margin: 14px 0 18px;
  padding: 14px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.detail-grid dt {
  margin-bottom: 3px;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
}

.detail-grid dd {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.detail-label {
  margin: 12px 0 4px;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
}

.detail-reason {
  margin: 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft);
  overflow-wrap: anywhere;
}

.detail-reason.is-reject {
  color: var(--danger);
}

.detail-evidence {
  font-size: 12px;
  color: var(--brand-700);
  border-bottom: 1px solid var(--brand-100);
  overflow-wrap: anywhere;
}

.detail-evidence.is-unsafe {
  color: var(--danger);
  border-bottom: 0;
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }
}
</style>
