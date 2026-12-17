const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { exportDocument } = require('../services/document-export');
const { contentHash, normalizeText } = require('../services/question-content');
const {
  examSchema,
  practiceScoreSchema,
  questionEditSchema,
  reportSchema,
  validateFile,
} = require('../validation');

const examFields = 'id, title, description, subject, grade, semester, exam_type, school_year, source, status, generation_source, created_at';

function firstRelated(value) {
  return Array.isArray(value) ? value[0] : value;
}

function createExamRouter({ auth, uploadLimitBytes, reportLimiter, studentLimiter, logger }) {
  const router = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: uploadLimitBytes, files: 1 },
  });

  router.get('/', auth.optionalAuth, async (req, res, next) => {
    const grade = req.query.grade ? Number(req.query.grade) : null;
    const semester = req.query.semester ? Number(req.query.semester) : null;
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);

    if ((grade !== null && (!Number.isInteger(grade) || grade < 1 || grade > 5))
      || (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 2))) {
      return res.status(400).json({ error: { message: 'Bộ lọc lớp hoặc học kỳ không hợp lệ.' } });
    }

    let query = req.supabase
      .from('exams')
      .select(examFields)
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (req.query.subject) {
      if (!['math', 'vietnamese'].includes(req.query.subject)) {
        return res.status(400).json({ error: { message: 'Môn học không hợp lệ.' } });
      }
      query = query.eq('subject', req.query.subject);
    }
    if (grade !== null) query = query.eq('grade', grade);
    if (semester !== null) query = query.eq('semester', semester);
    if (req.query.q) {
      const search = String(req.query.q).trim().slice(0, 100).replace(/[%_,]/g, ' ');
      if (search) query = query.ilike('title', `%${search}%`);
    }

    const { data, error } = await query;
    if (error) return next(error);
    return res.json({ data });
  });

  router.post('/', auth.requireAuth, auth.requireRole('member'), upload.single('file'), async (req, res, next) => {
    if (!req.file) {
      return res.status(400).json({ error: { message: 'Vui lòng chọn một tệp PDF hoặc Word .docx.' } });
    }

    const parsed = examSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Thông tin đề chưa hợp lệ.' } });
    }

    const checkedFile = validateFile(req.file.buffer, req.file.originalname);
    if (!checkedFile.valid) {
      return res.status(415).json({ error: { message: checkedFile.reason } });
    }

    const supabase = req.supabase;
    const contentSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const safeExtension = checkedFile.extension;
    const objectPath = `${req.user.id}/${crypto.randomUUID()}.${safeExtension}`;
    const examValues = {
      owner_id: req.user.id,
      title: parsed.data.title,
      description: parsed.data.description,
      subject: parsed.data.subject,
      grade: parsed.data.grade,
      semester: parsed.data.semester,
      exam_type: parsed.data.examType,
      school_year: parsed.data.schoolYear,
      source: parsed.data.source,
      status: 'pending_review',
    };

    const { error: storageError } = await supabase.storage
      .from('exam-files')
      .upload(objectPath, req.file.buffer, {
        contentType: checkedFile.contentType,
        upsert: false,
      });

    if (storageError) return next(storageError);

    const { data: exam, error: examError } = await supabase
      .from('exams')
      .insert(examValues)
      .select('id')
      .single();

    if (examError) {
      const { error: cleanupError } = await supabase.storage.from('exam-files').remove([objectPath]);
      if (cleanupError) logger.error('Failed to clean up uploaded file after exam insert failure', cleanupError);
      if (examError.code === '23505') {
        return res.status(409).json({ error: { message: 'Tệp này đã có trong ngân hàng đề.' } });
      }
      return next(examError);
    }

    const { error: fileError } = await supabase.from('source_files').insert({
      exam_id: exam.id,
      owner_id: req.user.id,
      object_path: objectPath,
      original_name: req.file.originalname.slice(0, 200),
      content_type: checkedFile.contentType,
      size_bytes: req.file.size,
      content_sha256: contentSha256,
    });

    if (fileError) {
      const { error: examCleanupError } = await supabase.from('exams').delete().eq('id', exam.id);
      const { error: fileCleanupError } = await supabase.storage.from('exam-files').remove([objectPath]);
      if (examCleanupError) logger.error('Failed to clean up exam after file metadata insert failure', examCleanupError);
      if (fileCleanupError) logger.error('Failed to clean up uploaded file after file metadata insert failure', fileCleanupError);
      if (fileError.code === '23505') {
        return res.status(409).json({ error: { message: 'Tệp này đã có trong ngân hàng đề.' } });
      }
      return next(fileError);
    }

    return res.status(201).json({
      data: {
        id: exam.id,
        status: 'pending_review',
        message: 'Đề đã được gửi và đang chờ quản trị viên duyệt.',
      },
    });
  });

  router.get('/mine', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    let query = req.supabase
      .from('exams')
      .select(`${examFields}, generation_source`)
      .eq('owner_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(100);
    if (req.profile.role === 'admin') {
      query = req.supabase
        .from('exams')
        .select(`${examFields}, generation_source`)
        .order('created_at', { ascending: false })
        .limit(100);
    }
    const { data, error } = await query;
    if (error) return next(error);
    return res.json({ data });
  });

  router.get('/:id/content', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const { data: exam, error: examError } = await req.supabase
      .from('exams')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (examError) return next(examError);
    if (!exam) return res.status(404).json({ error: { message: 'Không tìm thấy đề.' } });
    if (req.profile.role !== 'admin' && exam.owner_id !== req.user.id) {
      return res.status(403).json({ error: { message: 'Chỉ chủ đề hoặc admin được xem đáp án.' } });
    }

    const [questionResult, matrixResult, generationResult] = await Promise.all([
      req.supabase.from('exam_questions').select('*').eq('exam_id', exam.id).order('sequence_number'),
      req.supabase.from('exam_matrices').select('*').eq('exam_id', exam.id).order('topic_name'),
      req.supabase.from('generation_jobs').select('id').eq('result_exam_id', exam.id).maybeSingle(),
    ]);
    if (questionResult.error) return next(questionResult.error);
    if (matrixResult.error) return next(matrixResult.error);
    if (generationResult.error) return next(generationResult.error);
    return res.json({
      data: {
        exam,
        questions: questionResult.data,
        matrix: matrixResult.data,
        generationJobId: generationResult.data ? generationResult.data.id : null,
      },
    });
  });

  router.patch('/:id/questions/:questionId', auth.requireAuth, auth.requireRole(null), async (req, res, next) => {
    const parsed = questionEditSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Thông tin câu hỏi chưa hợp lệ.' } });
    }

    const { data: exam, error: examError } = await req.supabase
      .from('exams')
      .select('id, owner_id, status')
      .eq('id', req.params.id)
      .maybeSingle();
    if (examError) return next(examError);
    if (!exam) return res.status(404).json({ error: { message: 'Không tìm thấy đề.' } });
    if (req.profile.role !== 'admin' && exam.owner_id !== req.user.id) {
      return res.status(403).json({ error: { message: 'Bạn không có quyền sửa câu hỏi này.' } });
    }
    if (exam.status !== 'draft' && req.profile.role !== 'admin') {
      return res.status(409).json({ error: { message: 'Chỉ có thể sửa câu hỏi khi đề còn ở trạng thái nháp.' } });
    }

    const { data: current, error: currentError } = await req.supabase
      .from('exam_questions')
      .select('prompt, stimulus, question_type, choices, correct_answer')
      .eq('id', req.params.questionId)
      .eq('exam_id', exam.id)
      .maybeSingle();
    if (currentError) return next(currentError);
    if (!current) return res.status(404).json({ error: { message: 'Không tìm thấy câu hỏi.' } });

    const update = { ...parsed.data };
    const updatedChoices = update.choices || current.choices;
    const updatedAnswer = Object.hasOwn(update, 'correctAnswer')
      ? update.correctAnswer
      : current.correct_answer;
    if (current.question_type === 'multiple_choice'
      && (!Array.isArray(updatedChoices)
        || updatedChoices.length < 2
        || !updatedChoices.some((choice) => choice.key === updatedAnswer))) {
      return res.status(400).json({ error: { message: 'Câu trắc nghiệm cần ít nhất hai lựa chọn và đáp án phải khớp mã lựa chọn.' } });
    }
    if (Object.hasOwn(update, 'correctAnswer')) {
      update.correct_answer = update.correctAnswer;
      delete update.correctAnswer;
    }
    if (update.prompt || update.stimulus) {
      const prompt = update.prompt || current.prompt;
      const stimulus = update.stimulus === undefined ? current.stimulus : update.stimulus;
      update.normalized_content = normalizeText(`${stimulus} ${prompt}`);
      update.content_hash = contentHash(`${stimulus} ${prompt}`);
    }

    const { data, error } = await req.supabase
      .from('exam_questions')
      .update(update)
      .eq('id', req.params.questionId)
      .eq('exam_id', exam.id)
      .select('id, sequence_number, prompt, choices, points')
      .maybeSingle();
    if (error) return next(error);
    if (!data) return res.status(404).json({ error: { message: 'Không tìm thấy câu hỏi.' } });
    return res.json({ data });
  });

  router.get('/:id/export', auth.optionalAuth, async (req, res, next) => {
    const format = req.query.format;
    const part = req.query.part || 'paper';
    if (!['pdf', 'docx'].includes(format) || !['paper', 'answers', 'matrix'].includes(part)) {
      return res.status(400).json({ error: { message: 'Định dạng hoặc phần xuất không hợp lệ.' } });
    }

    const { data: exam, error: examError } = await req.supabase
      .from('exams')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (examError) return next(examError);
    if (!exam) return res.status(404).json({ error: { message: 'Không tìm thấy đề.' } });
    let isAdmin = false;
    if (req.user) {
      const { data: profile, error: profileError } = await req.supabase
        .from('profiles')
        .select('role')
        .eq('user_id', req.user.id)
        .maybeSingle();
      if (profileError) return next(profileError);
      isAdmin = profile?.role === 'admin';
    }
    const isOwner = req.user && exam.owner_id === req.user.id;
    const isPublicPaper = exam.status === 'published' && part === 'paper';
    if (!isOwner && !isAdmin && !isPublicPaper) {
      return res.status(403).json({ error: { message: 'Chỉ chủ đề hoặc admin được xuất đề này.' } });
    }

    let questions;
    let matrix;
    if (isPublicPaper && !isOwner && !isAdmin) {
      const { data, error } = await req.supabase.rpc('get_public_exam_questions', {
        p_exam_id: exam.id,
      });
      if (error) return next(error);
      questions = data;
      matrix = [];
    } else {
      const [questionResult, matrixResult] = await Promise.all([
        req.supabase.from('exam_questions').select('*').eq('exam_id', exam.id).order('sequence_number'),
        req.supabase.from('exam_matrices').select('*').eq('exam_id', exam.id).order('topic_name'),
      ]);
      if (questionResult.error) return next(questionResult.error);
      if (matrixResult.error) return next(matrixResult.error);
      questions = questionResult.data;
      matrix = matrixResult.data;
    }

    try {
      const buffer = await exportDocument(exam, questions, matrix, format, part);
      const baseName = exam.title.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'de-tieu-hoc';
      res.setHeader('Content-Type', format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}-${part}.${format}"`);
      res.setHeader('Content-Length', buffer.length);
      return res.send(buffer);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id/practice', auth.optionalAuth, async (req, res, next) => {
    const { data: exam, error: examError } = await req.supabase
      .from('exams')
      .select('id, title, grade, duration_minutes, total_points')
      .eq('id', req.params.id)
      .eq('status', 'published')
      .maybeSingle();
    if (examError) return next(examError);
    if (!exam) return res.status(404).json({ error: { message: 'Không tìm thấy đề công khai.' } });

    const { data: questions, error } = await req.supabase.rpc('get_public_exam_questions', {
      p_exam_id: exam.id,
    });
    if (error) return next(error);
    return res.json({ data: { exam, questions } });
  });

  router.post('/:id/practice/score', studentLimiter, auth.optionalAuth, async (req, res, next) => {
    const parsed = practiceScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Câu trả lời chưa hợp lệ hoặc có câu bị gửi lặp.' } });
    }

    const { data, error } = await req.supabase.rpc('score_public_exam_practice', {
      p_exam_id: req.params.id,
      p_answers: parsed.data.answers,
    });
    if (error) {
      if (error.code === 'P0002') return res.status(404).json({ error: { message: 'Không tìm thấy đề công khai.' } });
      if (error.code === '22023') return res.status(400).json({ error: { message: 'Một hoặc nhiều câu trả lời không thuộc đề này.' } });
      return next(error);
    }
    return res.json({ data });
  });

  router.get('/:id', auth.optionalAuth, async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('exams')
      .select(`${examFields}, source_files(original_name, content_type, size_bytes)`)
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) return next(error);
    if (!data) return res.status(404).json({ error: { message: 'Không tìm thấy đề hoặc bạn không có quyền xem.' } });
    return res.json({ data });
  });

  router.get('/:id/download', auth.optionalAuth, async (req, res, next) => {
    const { data: exam, error } = await req.supabase
      .from('exams')
      .select('id, status, source_files(object_path, original_name)')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) return next(error);
    const sourceFile = exam ? firstRelated(exam.source_files) : null;
    if (!sourceFile) {
      return res.status(404).json({ error: { message: 'Không tìm thấy tệp hoặc bạn không có quyền tải.' } });
    }

    const { data, error: signError } = await req.supabase.storage
      .from('exam-files')
      .createSignedUrl(sourceFile.object_path, 60);
    if (signError) return next(signError);
    return res.json({
      data: {
        url: data.signedUrl,
        filename: sourceFile.original_name,
        expiresInSeconds: 60,
      },
    });
  });

  router.post('/:id/reports', reportLimiter, auth.optionalAuth, async (req, res, next) => {
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Nội dung báo cáo phải từ 5 đến 1000 ký tự.' } });
    }
    const { data, error } = await req.supabase
      .from('reports')
      .insert({
        exam_id: req.params.id,
        reporter_id: req.user ? req.user.id : null,
        reason: parsed.data.reason,
      })
      .select('id')
      .single();
    if (error) return next(error);
    return res.status(201).json({ data: { id: data.id, message: 'Đã gửi báo cáo.' } });
  });

  return router;
}

module.exports = { createExamRouter };
