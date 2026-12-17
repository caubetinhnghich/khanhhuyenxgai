function createAuthMiddleware({ publicClient, forUser }) {
  async function optionalAuth(req, res, next) {
    const header = req.get('authorization');
    if (!header) {
      req.supabase = publicClient;
      return next();
    }

    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: { message: 'Token đăng nhập không hợp lệ.' } });
    }

    const { data, error } = await publicClient.auth.getUser(token);
    if (error || !data.user) {
      return res.status(401).json({ error: { message: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' } });
    }

    req.user = data.user;
    req.supabase = forUser(token);
    return next();
  }

  async function requireAuth(req, res, next) {
    await optionalAuth(req, res, () => {
      if (!req.user) {
        return res.status(401).json({ error: { message: 'Vui lòng đăng nhập để tiếp tục.' } });
      }
      return next();
    });
  }

  function requireRole(role) {
    return async (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: { message: 'Vui lòng đăng nhập để tiếp tục.' } });
      }

      const { data, error } = await req.supabase
        .from('profiles')
        .select('role, display_name')
        .eq('user_id', req.user.id)
        .maybeSingle();

      if (error) {
        return next(error);
      }
      if (!data || (role && data.role !== role)) {
        return res.status(403).json({ error: { message: 'Bạn không có quyền thực hiện thao tác này.' } });
      }

      req.profile = data;
      return next();
    };
  }

  return { optionalAuth, requireAuth, requireRole };
}

module.exports = { createAuthMiddleware };
