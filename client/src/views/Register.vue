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
const form = reactive({ username: '', email: '', password: '', confirm: '' });
const rules = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
  email: [
    { required: true, message: '请输入邮箱', trigger: 'blur' },
    { type: 'email', message: '邮箱格式不正确', trigger: 'blur' },
  ],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 6, message: '密码至少 6 位', trigger: 'blur' },
  ],
  confirm: [
    {
      validator: (rule, value, cb) => (value === form.password ? cb() : cb(new Error('两次密码不一致'))),
      trigger: 'blur',
    },
  ],
};

async function submit() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  loading.value = true;
  try {
    await auth.register({ username: form.username, email: form.email, password: form.password });
    ElMessage.success('注册成功');
    router.push(route.query.redirect || '/');
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <AuthLayout eyebrow="Join Us" title="注册" description="创建账号，开始记录你的选品清单。">
    <template #aside-title>从一件称手的<br />小物开始。</template>
    <template #aside-desc>
      注册后购物车会自动同步到账号，下单、支付与取消都能在订单里追溯。
    </template>
    <template #aside-foot>
      <ul class="points">
        <li>购物车跨会话保存</li>
        <li>订单状态随时可查</li>
        <li>演示数据，不产生真实交易</li>
      </ul>
    </template>

    <el-form ref="formRef" :model="form" :rules="rules" label-position="top" @keyup.enter="submit">
      <el-form-item label="用户名" prop="username">
        <el-input v-model="form.username" placeholder="用户名" size="large" />
      </el-form-item>
      <el-form-item label="邮箱" prop="email">
        <el-input v-model="form.email" placeholder="邮箱" size="large" />
      </el-form-item>
      <el-form-item label="密码" prop="password">
        <el-input v-model="form.password" type="password" show-password placeholder="至少 6 位" size="large" />
      </el-form-item>
      <el-form-item label="确认密码" prop="confirm">
        <el-input v-model="form.confirm" type="password" show-password placeholder="再次输入密码" size="large" />
      </el-form-item>
      <el-button type="primary" size="large" class="full-btn" :loading="loading" @click="submit">
        注册
      </el-button>
    </el-form>

    <div class="switch-link">已有账号？<router-link to="/login">去登录</router-link></div>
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

.points {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.points li {
  padding-left: 16px;
  position: relative;
}

.points li::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  width: 5px;
  height: 5px;
  border: 1px solid rgba(255, 253, 248, 0.4);
}
</style>
