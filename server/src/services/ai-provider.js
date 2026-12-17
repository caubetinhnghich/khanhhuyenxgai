class OpenAICompatibleProvider {
  constructor({ baseUrl, apiKey, model, timeoutMs = 90000 }) {
    if (!apiKey || !model) {
      throw new Error('AI_API_KEY và AI_MODEL cần được cấu hình ở backend để tạo đề từ PDF.');
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async generateJson(messages) {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.3,
        response_format: { type: 'json_object' },
        messages,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const status = response.status;
      await response.body?.cancel();
      const error = new Error(`Nhà cung cấp AI trả về HTTP ${status}.`);
      error.status = status === 429 ? 503 : 502;
      throw error;
    }

    const result = await response.json();
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new Error('AI không trả về nội dung JSON hợp lệ.');
    }
    try {
      return JSON.parse(content);
    } catch {
      throw new Error('Không thể đọc JSON do AI trả về.');
    }
  }
}

function createAIProvider(config) {
  if (!config.aiApiKey || !config.aiModel) return null;
  return new OpenAICompatibleProvider({
    baseUrl: config.aiBaseUrl,
    apiKey: config.aiApiKey,
    model: config.aiModel,
  });
}

module.exports = { OpenAICompatibleProvider, createAIProvider };
