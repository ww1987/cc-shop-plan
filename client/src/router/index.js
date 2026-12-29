import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth';

const routes = [
  { path: '/', name: 'home', component: () => import('../views/Home.vue') },
  { path: '/products/:id', name: 'product-detail', component: () => import('../views/ProductDetail.vue') },
  { path: '/login', name: 'login', component: () => import('../views/Login.vue') },
  { path: '/register', name: 'register', component: () => import('../views/Register.vue') },
  { path: '/cart', name: 'cart', component: () => import('../views/Cart.vue'), meta: { requiresAuth: true } },
  { path: '/pets', name: 'pets', component: () => import('../views/Pets.vue'), meta: { requiresAuth: true } },
  {
    path: '/boarding',
    name: 'boarding-stores',
    component: () => import('../views/boarding/StoreList.vue'),
  },
  {
    path: '/boarding/stores/:id',
    name: 'boarding-store',
    component: () => import('../views/boarding/StoreDetail.vue'),
  },
  {
    path: '/boarding/rooms/:id',
    name: 'boarding-room',
    component: () => import('../views/boarding/RoomDetail.vue'),
  },
  {
    path: '/boarding/book/:roomTypeId',
    name: 'boarding-book',
    component: () => import('../views/boarding/BookingCreate.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/boarding/bookings',
    name: 'boarding-bookings',
    component: () => import('../views/boarding/MyBookings.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/boarding/bookings/:id',
    name: 'boarding-booking-detail',
    component: () => import('../views/boarding/BookingDetail.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/staff',
    name: 'staff-workbench',
    component: () => import('../views/staff/Workbench.vue'),
    meta: { requiresAuth: true, requiresStaff: true },
  },
  {
    path: '/staff/bookings/:id',
    name: 'staff-booking-detail',
    component: () => import('../views/staff/StaffBookingDetail.vue'),
    meta: { requiresAuth: true, requiresStaff: true },
  },
  {
    path: '/checkout',
    name: 'checkout',
    component: () => import('../views/Checkout.vue'),
    meta: { requiresAuth: true },
  },
  { path: '/orders', name: 'orders', component: () => import('../views/Orders.vue'), meta: { requiresAuth: true } },
  {
    path: '/account/addresses',
    name: 'addresses',
    component: () => import('../views/Addresses.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/notifications',
    name: 'notifications',
    component: () => import('../views/Notifications.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/orders/:id',
    name: 'order-detail',
    component: () => import('../views/OrderDetail.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/after-sales',
    name: 'after-sales',
    component: () => import('../views/AfterSales.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/after-sales/:id',
    name: 'after-sale-detail',
    component: () => import('../views/AfterSaleDetail.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/admin',
    component: () => import('../views/admin/AdminLayout.vue'),
    meta: { requiresAuth: true, requiresAdmin: true },
    children: [
      { path: '', redirect: '/admin/products' },
      { path: 'products', name: 'admin-products', component: () => import('../views/admin/ProductManage.vue') },
      { path: 'categories', name: 'admin-categories', component: () => import('../views/admin/CategoryManage.vue') },
      { path: 'orders', name: 'admin-orders', component: () => import('../views/admin/OrderManage.vue') },
      {
        path: 'stores',
        name: 'admin-stores',
        component: () => import('../views/admin/StoreManage.vue'),
      },
      {
        path: 'staff',
        name: 'admin-staff',
        component: () => import('../views/admin/StaffManage.vue'),
      },
      {
        path: 'after-sales',
        name: 'admin-after-sales',
        component: () => import('../views/admin/AfterSaleManage.vue'),
      },
      {
        path: 'boarding/room-types',
        name: 'admin-boarding-room-types',
        component: () => import('../views/admin/RoomTypeManage.vue'),
      },
      {
        path: 'boarding/room-types/:id/cages',
        name: 'admin-boarding-cages',
        component: () => import('../views/admin/CageManage.vue'),
      },
      {
        path: 'boarding/room-types/:id/inventory',
        name: 'admin-boarding-inventory',
        component: () => import('../views/admin/InventoryCalendar.vue'),
      },
      {
        path: 'boarding/bookings',
        name: 'admin-boarding-bookings',
        component: () => import('../views/admin/BoardingBookings.vue'),
      },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({ history: createWebHistory(), routes });

router.beforeEach((to) => {
  const auth = useAuthStore();
  if (to.meta.requiresAuth && !auth.isLoggedIn) {
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  if (to.meta.requiresAdmin && !auth.isAdmin) {
    return { path: '/' };
  }
  if (to.meta.requiresStaff && !auth.canWorkbench) {
    return { path: '/' };
  }
});

export default router;
