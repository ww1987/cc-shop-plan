<script setup>
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '../stores/auth';
import AuthLayout from '../components/AuthLayout.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const formRef = ref();
const loading = ref(false);
const form = reactive({ username: '', password: '' });
const rules = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
};

async function submit() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  loading.value = true;
  try {
    await auth.login({ ...form });
    ElMessage.success('登录成功');
    router.push(route.query.redirect || '/');
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <AuthLayout eyebrow="Sign In" title="登录" description="登录后同步购物车与订单记录。">
    <template #aside-title>好东西，<br />值得被认真挑选。</template>
    <template #aside-desc>
      登录后可以同步购物车、提交订单，并在「我的订单」中跟踪支付与发货状态。
    </template>
    <template #aside-foot>
      <p class="demo-title">演示账号</p>
      <div class="demo-row">
        <span>普通用户</span>
        <code>demo / demo123</code>
      </div>
      <div class="demo-row">
        <span>管理员</span>
        <code>admin / admin123</code>
      </div>
      <div class="demo-row">
        <span>门店店员</span>
        <code>staff / staff123</code>
      </div>
    </template>

    <el-form ref="formRef" :model="form" :rules="rules" label-position="top" @keyup.enter="submit">
      <el-form-item label="用户名" prop="username">
        <el-input v-model="form.username" placeholder="用户名或邮箱" size="large" />
      </el-form-item>
      <el-form-item label="密码" prop="password">
        <el-input v-model="form.password" type="password" show-password placeholder="密码" size="large" />
      </el-form-item>
      <el-button type="primary" size="large" class="full-btn" :loading="loading" @click="submit">
        登录
      </el-button>
    </el-form>

    <div class="switch-link">还没有账号？<router-link to="/register">立即注册</router-link></div>
  </AuthLayout>
</template>

<style scoped>
.full-btn {
  width: 100%;
  margin-top: 6px;
}

.switch-link {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  font-size: 13px;
  color: var(--muted);
}

.switch-link a {
  color: var(--ink);
  border-bottom: 1px solid var(--ink);
  padding-bottom: 1px;
  transition: color 0.18s ease, border-color 0.18s ease;
}

.switch-link a:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.demo-title {
  margin-bottom: 10px;
  font-size: 10px;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--on-ink-faint);
}

.demo-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
  font-size: 12px;
}

.demo-row code {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.03em;
  color: var(--on-ink);
}
</style>
