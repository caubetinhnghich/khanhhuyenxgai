const { createClient } = require('@supabase/supabase-js');

function createSupabaseClients(config) {
  const publicClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  function forUser(accessToken) {
    return createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
  }

  return { publicClient, forUser };
}

module.exports = { createSupabaseClients };
