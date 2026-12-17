function loadConfig(env = process.env) {
  const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'];
  const missing = required.filter((name) => !env[name]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  let supabaseOrigin;
  try {
    supabaseOrigin = new URL(env.SUPABASE_URL).origin;
  } catch {
    throw new Error('SUPABASE_URL must be a valid URL');
  }

  return {
    port: Number.parseInt(env.PORT || '3000', 10),
    supabaseUrl: env.SUPABASE_URL,
    supabaseAnonKey: env.SUPABASE_ANON_KEY,
    supabaseOrigin,
    uploadLimitBytes: 10 * 1024 * 1024,
    aiBaseUrl: env.AI_BASE_URL || 'https://api.openai.com/v1',
    aiApiKey: env.AI_API_KEY || '',
    aiModel: env.AI_MODEL || '',
    ocrCachePath: env.OCR_CACHE_PATH || undefined,
  };
}

module.exports = { loadConfig };
