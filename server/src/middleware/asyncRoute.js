const express = require('express');

// Express 4 不捕获异步异常：统一包装，把 reject 交给错误中间件
function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

// 路由工厂：自动包装 async handler，避免逐个手写 asyncRoute
function createRouter() {
  const router = express.Router();
  for (const method of ['use', 'get', 'post', 'put', 'delete', 'patch']) {
    const original = router[method].bind(router);
    router[method] = (path, ...handlers) =>
      original(
        path,
        ...handlers.map((handler) =>
          typeof handler === 'function' && handler.length < 4 ? asyncRoute(handler) : handler
        )
      );
  }
  return router;
}

module.exports = { asyncRoute, createRouter };
