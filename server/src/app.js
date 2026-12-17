const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { createAuthMiddleware } = require('./middleware/auth');
const { createAdminRouter } = require('./routes/admin');
const { createAuthRouter } = require('./routes/auth');
const { createExamRouter } = require('./routes/exams');
const { createAiGenerationRouter } = require('./routes/ai-generation');
const { createCurriculumRouter } = require('./routes/curriculum');
const { createGenerationRouter } = require('./routes/generation');
const { createClassAssignmentRouter } = require('./routes/classes-assignments');
const { createSupabaseClients } = require('./supabase');
const { createAIProvider } = require('./services/ai-provider');

function createApp({ config, logger = console }) {
  const app = express();
  const clients = createSupabaseClients(config);
  const auth = createAuthMiddleware(clients);
  const provider = createAIProvider(config);
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { message: 'Thử đăng nhập/đăng ký quá nhiều lần. Vui lòng thử lại sau.' } },
  });
  const reportLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { message: 'Bạn đã gửi quá nhiều báo cáo. Vui lòng thử lại sau.' } },
  });
  const generationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { message: 'Bạn đã tạo quá nhiều đề trong giờ vừa qua. Vui lòng thử lại sau.' } },
  });
  const studentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { message: 'Thử lại quá nhiều lần. Vui lòng chờ trước khi tiếp tục.' } },
  });

  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'", config.supabaseOrigin],
        fontSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
  }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/v1/auth', createAuthRouter({
    publicClient: clients.publicClient,
    auth,
    authLimiter,
  }));
  app.use('/api/v1/curriculum', createCurriculumRouter(clients));
  app.use('/api/v1/exams', createExamRouter({
    auth,
    uploadLimitBytes: config.uploadLimitBytes,
    reportLimiter,
    studentLimiter,
    logger,
  }));
  app.use('/api/v1/generation', createAiGenerationRouter({
    auth,
    provider,
    generationLimiter,
    uploadLimitBytes: config.uploadLimitBytes,
    logger,
    ocrCachePath: config.ocrCachePath,
  }));
  app.use('/api/v1/generation', createGenerationRouter({ auth, generationLimiter, logger }));
  app.use('/api/v1/admin', createAdminRouter({ auth, logger }));
  app.use('/api/v1', createClassAssignmentRouter({
    auth,
    publicClient: clients.publicClient,
    provider,
    studentLimiter,
    logger,
  }));
  app.get('/api/v1/health', (req, res) => res.json({ data: { status: 'ok' } }));
  app.use(express.static(path.resolve(__dirname, '../../public')));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.name === 'MulterError' && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: { message: 'Tệp vượt quá giới hạn 10 MB.' } });
    }
    if (err.name === 'MulterError') {
      return res.status(400).json({ error: { message: 'Không thể nhận tệp đã gửi.' } });
    }
    logger.error('Request failed', {
      message: err.message,
      code: err.code,
      path: req.path,
    });
    return res.status(500).json({ error: { message: 'Có lỗi hệ thống. Vui lòng thử lại sau.' } });
  });

  return app;
}

module.exports = { createApp };
