import { config } from '@vue/test-utils';

// jsdom 缺失的浏览器 API：Element Plus 的浮层与尺寸监听会用到
if (!window.matchMedia) {
  window.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  });
}

if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Element Plus 组件统一 stub：单测只关心组件状态与接口调用，不渲染真实浮层
const elementStubs = {};
for (const name of [
  'el-button',
  'el-checkbox',
  'el-date-picker',
  'el-dialog',
  'el-form',
  'el-form-item',
  'el-input',
  'el-input-number',
  'el-image',
  'el-option',
  'el-pagination',
  'el-radio',
  'el-radio-group',
  'el-select',
  'el-step',
  'el-steps',
  'el-switch',
  'el-table',
  'el-table-column',
  'el-tag',
]) {
  elementStubs[name] = true;
}

// 路由链接只做占位，测试不涉及真实跳转
elementStubs['router-link'] = true;

config.global.stubs = elementStubs;
