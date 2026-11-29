'use strict';

const express = require('express');
const { createHealthRouter } = require('./health');
const { createAuthRouter } = require('./auth');
const { createDocumentsRouter } = require('./documents');
const { createPaymentsRouter } = require('./payments');
const { createAdminRouter } = require('./admin');

function createApiRouter(deps) {
  const router = express.Router();

  router.use(createHealthRouter(deps));
  router.use(createAuthRouter(deps));
  router.use(createDocumentsRouter(deps));
  router.use(createPaymentsRouter(deps));
  router.use(createAdminRouter(deps));

  return router;
}

module.exports = { createApiRouter };
