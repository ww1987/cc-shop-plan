<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../../api';

const categories = ref([]);
const loading = ref(false);
const dialogVisible = ref(false);
const editingId = ref(null);
const formRef = ref();
const form = reactive({ name: '', slug: '' });
const rules = {
  name: [{ required: true, message: '请输入分类名称', trigger: 'blur' }],
  slug: [{ required: true, message: '请输入英文标识', trigger: 'blur' }],
};

async function fetchCategories() {
  loading.value = true;
  try {
    categories.value = await api.get('/categories');
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, { name: '', slug: '' });
  dialogVisible.value = true;
}

function openEdit(row) {
  editingId.value = row.id;
  Object.assign(form, { name: row.name, slug: row.slug });
  dialogVisible.value = true;
}

async function save() {
  const valid = await formRef.value.validate().catch(() => false);
  if (!valid) return;
  if (editingId.value) {
    await api.put(`/admin/categories/${editingId.value}`, { ...form });
    ElMessage.success('分类已更新');
  } else {
    await api.post('/admin/categories', { ...form });
    ElMessage.success('分类已创建');
  }
  dialogVisible.value = false;
  fetchCategories();
}

async function remove(row) {
  await ElMessageBox.confirm(`确定删除分类「${row.name}」？该分类下的商品将变为未分类。`, '删除分类', {
    type: 'warning',
  });
  await api.delete(`/admin/categories/${row.id}`);
  ElMessage.success('已删除');
  fetchCategories();
}

onMounted(fetchCategories);
</script>

<template>
  <div>
    <div class="toolbar">
      <h2>分类管理</h2>
      <el-button type="primary" @click="openCreate">新增分类</el-button>
    </div>

    <el-table v-loading="loading" :data="categories">
      <el-table-column prop="id" label="ID" width="60" />
      <el-table-column prop="name" label="名称" min-width="160" />
      <el-table-column prop="slug" label="标识" width="160" />
      <el-table-column prop="product_count" label="商品数" width="100" />
      <el-table-column label="操作" width="150">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dialogVisible" :title="editingId ? '编辑分类' : '新增分类'" width="420px">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="70px">
        <el-form-item label="名称" prop="name">
          <el-input v-model="form.name" />
        </el-form-item>
        <el-form-item label="标识" prop="slug">
          <el-input v-model="form.slug" placeholder="如 digital" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.toolbar h2 {
  margin: 0;
}
</style>
