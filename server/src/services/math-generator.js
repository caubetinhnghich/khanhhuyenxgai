const { contentHash, normalizeText, numberSetHash } = require('./question-content');

const LEVELS = ['recognition', 'comprehension', 'application'];
const ALLOWED_TEMPLATE_KEYS = new Set([
  'add_within_range',
  'subtract_within_range',
  'find_missing_addend',
  'multiply_small',
  'divide_exact',
  'rectangle_perimeter',
  'rectangle_area',
  'word_problem_add',
]);

function randomInt(minimum, maximum, random = Math.random) {
  return minimum + Math.floor(random() * (maximum - minimum + 1));
}

function countByLevel(total, percentages) {
  const values = LEVELS.map((level) => {
    const exact = (total * percentages[level]) / 100;
    return { level, count: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let remaining = total - values.reduce((sum, item) => sum + item.count, 0);
  values.sort((left, right) => right.fraction - left.fraction);
  for (let index = 0; index < remaining; index += 1) values[index].count += 1;
  return Object.fromEntries(values.map(({ level, count }) => [level, count]));
}

function validateDistribution(value) {
  const percentages = value || { recognition: 50, comprehension: 30, application: 20 };
  if (LEVELS.some((level) => !Number.isInteger(percentages[level]) || percentages[level] < 0 || percentages[level] > 100)
    || LEVELS.reduce((sum, level) => sum + percentages[level], 0) !== 100) {
    throw new Error('Tỉ lệ ba mức độ phải là số nguyên và có tổng bằng 100%.');
  }
  return percentages;
}

function rangeFor(grade, semester) {
  if (grade === 1) return semester === 1 ? 10 : 100;
  if (grade === 2) return semester === 1 ? 100 : 1000;
  if (grade === 3) return semester === 1 ? 10000 : 100000;
  return 1000000;
}

function pickDifferentAnswer(answer, maximum, random) {
  const alternatives = new Set();
  for (let offset = 1; offset <= maximum && alternatives.size < 3; offset += 1) {
    for (const value of [answer - offset, answer + offset]) {
      if (value >= 0 && value <= maximum && value !== answer) alternatives.add(value);
      if (alternatives.size === 3) break;
    }
  }
  if (alternatives.size < 3) throw new Error('Không đủ phương án trắc nghiệm khác nhau trong miền số của lớp.');
  const shuffled = [...alternatives];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = randomInt(0, index, random);
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled;
}

function createParameters(templateKey, grade, semester, random) {
  const maximum = Math.max(10, Math.min(rangeFor(grade, semester), 10000));
  switch (templateKey) {
    case 'add_within_range': {
      const a = randomInt(0, Math.floor(maximum / 2), random);
      const b = randomInt(0, maximum - a, random);
      return { a, b };
    }
    case 'subtract_within_range': {
      const a = randomInt(0, maximum, random);
      return { a, b: randomInt(0, a, random) };
    }
    case 'find_missing_addend': {
      const a = randomInt(1, Math.floor(maximum / 2), random);
      const b = randomInt(1, maximum - a, random);
      return { a, total: a + b };
    }
    case 'multiply_small':
      return {
        a: randomInt(2, grade <= 3 ? 10 : 20, random),
        b: randomInt(2, grade <= 3 ? 10 : 20, random),
      };
    case 'divide_exact': {
      const divisor = randomInt(2, 10, random);
      const quotient = randomInt(2, grade <= 3 ? 10 : 20, random);
      return { divisor, dividend: divisor * quotient };
    }
    case 'rectangle_perimeter':
    case 'rectangle_area': {
      const sideMaximum = Math.max(10, Math.min(100, Math.floor(Math.sqrt(maximum))));
      const length = randomInt(2, sideMaximum, random);
      const width = randomInt(1, length - 1, random);
      return { length, width };
    }
    case 'word_problem_add': {
      const a = randomInt(2, Math.floor(maximum / 2), random);
      const b = randomInt(1, maximum - a, random);
      return { a, b };
    }
    default:
      throw new Error(`Chưa hỗ trợ mẫu câu Toán: ${templateKey}`);
  }
}

function calculateAnswer(templateKey, parameters) {
  switch (templateKey) {
    case 'add_within_range':
    case 'word_problem_add':
      return parameters.a + parameters.b;
    case 'subtract_within_range':
      return parameters.a - parameters.b;
    case 'find_missing_addend':
      return parameters.total - parameters.a;
    case 'multiply_small':
      return parameters.a * parameters.b;
    case 'divide_exact':
      if (parameters.dividend % parameters.divisor !== 0) {
        throw new Error('Mẫu chia phải tạo phép chia hết.');
      }
      return parameters.dividend / parameters.divisor;
    case 'rectangle_perimeter':
      return 2 * (parameters.length + parameters.width);
    case 'rectangle_area':
      return parameters.length * parameters.width;
    default:
      throw new Error(`Chưa có hàm tính đáp án cho mẫu: ${templateKey}`);
  }
}

function renderPrompt(template, parameters) {
  return template.prompt_template.replace(/\{([a-z]+)\}/g, (match, key) => {
    if (!Object.hasOwn(parameters, key)) throw new Error(`Thiếu tham số ${key} trong mẫu câu.`);
    return String(parameters[key]);
  });
}

function createQuestion(template, grade, semester, difficultyLevel, random = Math.random) {
  if (!ALLOWED_TEMPLATE_KEYS.has(template.template_key)) {
    throw new Error(`Mẫu câu chưa được duyệt trong code: ${template.template_key}`);
  }
  const parameters = createParameters(template.template_key, grade, semester, random);
  const numericAnswer = calculateAnswer(template.template_key, parameters);
  const prompt = renderPrompt(template, parameters);
  const questionType = template.question_type;
  let choices = [];
  let correctAnswer = String(numericAnswer);

  if (questionType === 'multiple_choice') {
    const maximum = rangeFor(grade, semester);
    const numbers = [numericAnswer, ...pickDifferentAnswer(numericAnswer, maximum, random)]
      .sort(() => random() - 0.5);
    const keys = ['A', 'B', 'C', 'D'];
    choices = numbers.map((value, index) => ({ key: keys[index], text: String(value) }));
    correctAnswer = keys[numbers.indexOf(numericAnswer)];
  }

  const topic = Array.isArray(template.topic) ? template.topic[0] : template.topic;
  const normalizedContent = normalizeText(prompt);
  return {
    topic_id: topic.id,
    topic_name: topic.name,
    template_id: template.id,
    template_key: template.template_key,
    question_type: questionType,
    difficulty_level: difficultyLevel || template.difficulty_level,
    stimulus: '',
    prompt,
    choices,
    correct_answer: correctAnswer,
    explanation: `Đáp án được tính bằng phép toán ${template.answer_handler_key}.`,
    rubric: questionType === 'written' ? { criteria: ['Đúng phép tính', 'Trình bày rõ ràng'] } : {},
    points: 0,
    parameters,
    normalized_content: normalizedContent,
    content_hash: contentHash(prompt),
    number_set_hash: numberSetHash(template.template_key, parameters),
  };
}

function allocatePoints(questions, totalPoints = 10) {
  if (questions.length === 0) throw new Error('Đề cần có ít nhất một câu hỏi.');
  const perQuestion = Math.floor((totalPoints / questions.length) * 100) / 100;
  let assigned = 0;
  return questions.map((question, index) => {
    const points = index === questions.length - 1
      ? Math.round((totalPoints - assigned) * 100) / 100
      : perQuestion;
    assigned = Math.round((assigned + points) * 100) / 100;
    return { ...question, points };
  });
}

function createQuestionPlan(total, percentages) {
  const counts = countByLevel(total, validateDistribution(percentages));
  return LEVELS.flatMap((level) => Array.from({ length: counts[level] }, () => level));
}

function createExamQuestions(templates, grade, semester, total, percentages, random = Math.random) {
  const plan = createQuestionPlan(total, percentages);
  const usedNumberSets = new Set();
  const questions = plan.map((level, index) => {
    const eligible = templates.filter((template) => template.difficulty_level === level);
    if (eligible.length === 0) {
      throw new Error(`Danh mục hiện chưa có mẫu câu mức ${level} phù hợp lớp ${grade}, học kỳ ${semester}.`);
    }
    const template = eligible[index % eligible.length];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const question = createQuestion(template, grade, semester, level, random);
      if (!usedNumberSets.has(question.number_set_hash)) {
        usedNumberSets.add(question.number_set_hash);
        return question;
      }
    }
    throw new Error('Không thể tạo đủ bộ số khác nhau cho đề này sau 5 lần thử.');
  });
  return allocatePoints(questions);
}

function buildMatrix(questions) {
  const grouped = new Map();
  for (const question of questions) {
    const key = `${question.topic_id}:${question.difficulty_level}`;
    const current = grouped.get(key) || {
      topic_id: question.topic_id,
      topic_name: question.topic_name,
      difficulty_level: question.difficulty_level,
      question_count: 0,
      points: 0,
    };
    current.question_count += 1;
    current.points = Math.round((current.points + question.points) * 100) / 100;
    grouped.set(key, current);
  }
  return [...grouped.values()];
}

module.exports = {
  LEVELS,
  allocatePoints,
  buildMatrix,
  calculateAnswer,
  countByLevel,
  createExamQuestions,
  createQuestion,
  createQuestionPlan,
  normalizeText,
  rangeFor,
  validateDistribution,
};
