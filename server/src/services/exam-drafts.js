const { buildMatrix } = require('./math-generator');

async function createDraftExam({ supabase, ownerId, metadata, questions, logger }) {
  const { data: exam, error: examError } = await supabase
    .from('exams')
    .insert({
      owner_id: ownerId,
      title: metadata.title,
      description: metadata.description || '',
      subject: metadata.subject,
      grade: metadata.grade,
      semester: metadata.semester,
      exam_type: metadata.examType || 'practice',
      school_year: metadata.schoolYear,
      source: metadata.source || '',
      status: 'draft',
      duration_minutes: metadata.durationMinutes,
      total_points: 10,
      level_distribution: metadata.levelDistribution,
      header: metadata.header || {},
      generation_source: metadata.generationSource,
    })
    .select('id')
    .single();
  if (examError) throw examError;

  const questionRows = questions.map((question, index) => ({
    exam_id: exam.id,
    topic_id: question.topic_id,
    template_id: question.template_id || null,
    template_key: question.template_key || null,
    sequence_number: index + 1,
    question_type: question.question_type,
    difficulty_level: question.difficulty_level,
    stimulus: question.stimulus || '',
    prompt: question.prompt,
    choices: question.choices || [],
    correct_answer: question.correct_answer,
    explanation: question.explanation || '',
    rubric: question.rubric || {},
    points: question.points,
    parameters: question.parameters || {},
    normalized_content: question.normalized_content,
    content_hash: question.content_hash,
    number_set_hash: question.number_set_hash || null,
  }));
  const { error: questionError } = await supabase.from('exam_questions').insert(questionRows);
  if (questionError) {
    const { error: cleanupError } = await supabase.from('exams').delete().eq('id', exam.id);
    if (cleanupError) logger.error('Failed to clean up draft after question insert failure', cleanupError);
    throw questionError;
  }

  const matrixRows = buildMatrix(questions).map((row) => ({
    exam_id: exam.id,
    topic_id: row.topic_id,
    topic_name: row.topic_name,
    difficulty_level: row.difficulty_level,
    question_count: row.question_count,
    points: row.points,
  }));
  const { error: matrixError } = await supabase.from('exam_matrices').insert(matrixRows);
  if (matrixError) {
    const { error: cleanupError } = await supabase.from('exams').delete().eq('id', exam.id);
    if (cleanupError) logger.error('Failed to clean up draft after matrix insert failure', cleanupError);
    throw matrixError;
  }

  return exam;
}

module.exports = { createDraftExam };
