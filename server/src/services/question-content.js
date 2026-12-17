const crypto = require('node:crypto');

function normalizeText(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function contentHash(prompt) {
  return sha256(normalizeText(prompt));
}

function numberSetHash(templateKey, parameters) {
  const sortedParameters = Object.fromEntries(
    Object.entries(parameters).sort(([left], [right]) => left.localeCompare(right)),
  );
  return sha256(`${templateKey}:${JSON.stringify(sortedParameters)}`);
}

function diceSimilarity(left, right) {
  const a = normalizeText(left);
  const b = normalizeText(right);
  if (a === b) return 1;
  if (a.length < 3 || b.length < 3) return 0;

  const grams = (text) => {
    const values = new Set();
    for (let index = 0; index <= text.length - 3; index += 1) {
      values.add(text.slice(index, index + 3));
    }
    return values;
  };
  const leftGrams = grams(a);
  const rightGrams = grams(b);
  let intersection = 0;
  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) intersection += 1;
  }
  return (2 * intersection) / (leftGrams.size + rightGrams.size);
}

function isRepeatedQuestion(candidate, history, threshold = 0.8) {
  for (const previous of history) {
    if (candidate.content_hash === previous.content_hash) return true;
    if (candidate.number_set_hash && candidate.number_set_hash === previous.number_set_hash) return true;
    if (candidate.template_key && candidate.template_key === previous.template_key
      && candidate.number_set_hash && previous.number_set_hash) {
      continue;
    }
    if (diceSimilarity(candidate.normalized_content, previous.normalized_content) >= threshold) return true;
  }
  return false;
}

module.exports = {
  contentHash,
  diceSimilarity,
  isRepeatedQuestion,
  normalizeText,
  numberSetHash,
  sha256,
};
