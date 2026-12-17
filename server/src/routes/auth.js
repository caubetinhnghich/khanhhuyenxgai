const express = require('express');
const { loginSchema, signupSchema } = require('../validation');

function createAuthRouter({ publicClient, auth, authLimiter }) {
  const router = express.Router();

  router.post('/signup', authLimiter, async (req, res, next) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Thông tin đăng ký chưa hợp lệ.' } });
    }

    const { email, password, displayName } = parsed.data;
    const { data, error } = await publicClient.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });

    if (error) {
      return next(error);
    }
    return res.status(201).json({
      data: {
        session: data.session,
        confirmationRequired: !data.session,
        message: data.session
          ? 'Tạo tài khoản thành công.'
          : 'Hãy kiểm tra email để xác nhận tài khoản.',
      },
    });
  });

  router.post('/login', authLimiter, async (req, res, next) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Email hoặc mật khẩu chưa hợp lệ.' } });
    }

    const { data, error } = await publicClient.auth.signInWithPassword(parsed.data);
    if (error) {
      return res.status(401).json({ error: { message: 'Không thể đăng nhập bằng thông tin này.' } });
    }
    return res.json({ data: { session: data.session } });
  });

  router.get('/me', auth.requireAuth, auth.requireRole(null), (req, res) => {
    return res.json({
      data: {
        user: { id: req.user.id, email: req.user.email },
        profile: req.profile,
      },
    });
  });

  return router;
}

module.exports = { createAuthRouter };
