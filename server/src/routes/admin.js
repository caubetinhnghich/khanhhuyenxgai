const express = require('express');
const { adminExamUpdateSchema } = require('../validation');

function createAdminRouter({ auth, logger }) {
  const router = express.Router();
  router.use(auth.requireAuth, auth.requireRole('admin'));

  function relatedFiles(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
  }

  router.get('/exams', async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('exams')
      .select('id, title, description, subject, grade, semester, exam_type, school_year, source, status, created_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return next(error);
    return res.json({ data });
  });

  router.get('/exams/pending', async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('exams')
      .select('id, title, description, subject, grade, semester, exam_type, school_year, source, created_at, source_files(original_name, content_type, size_bytes)')
      .eq('status', 'pending_review')
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) return next(error);
    return res.json({ data });
  });

  router.patch('/exams/:id', async (req, res, next) => {
    const parsed = adminExamUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { message: 'Thông tin cập nhật chưa hợp lệ.' } });
    }
    const update = {};
    for (const [key, value] of Object.entries(parsed.data)) {
      update[key === 'examType' ? 'exam_type' : key === 'schoolYear' ? 'school_year' : key] = value;
    }
    const { data, error } = await req.supabase
      .from('exams')
      .update(update)
      .eq('id', req.params.id)
      .select('id, title, status')
      .maybeSingle();
    if (error) return next(error);
    if (!data) return res.status(404).json({ error: { message: 'Không tìm thấy đề.' } });
    return res.json({ data });
  });

  router.post('/exams/:id/review', async (req, res, next) => {
    const actions = {
      approve: 'published',
      reject: 'rejected',
      hide: 'hidden',
    };
    const status = actions[req.body.action];
    if (!status) {
      return res.status(400).json({ error: { message: 'Thao tác phải là approve, reject hoặc hide.' } });
    }

    const { data: exam, error: examError } = await req.supabase
      .from('exams')
      .update({ status })
      .eq('id', req.params.id)
      .select('id, status')
      .maybeSingle();
    if (examError) return next(examError);
    if (!exam) return res.status(404).json({ error: { message: 'Không tìm thấy đề.' } });

    const { error: auditError } = await req.supabase.from('moderation_events').insert({
      admin_id: req.user.id,
      exam_id: exam.id,
      action: req.body.action,
      note: typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 1000) : '',
    });
    if (auditError) {
      logger.error('Moderation action succeeded but audit log insert failed', auditError);
      return res.status(500).json({ error: { message: 'Trạng thái đề đã đổi nhưng không lưu được nhật ký; hãy báo quản trị hệ thống.' } });
    }
    return res.json({ data: exam });
  });

  router.delete('/exams/:id', async (req, res, next) => {
    const { data: exam, error: lookupError } = await req.supabase
      .from('exams')
      .select('id, source_files(object_path)')
      .eq('id', req.params.id)
      .maybeSingle();
    if (lookupError) return next(lookupError);
    if (!exam) return res.status(404).json({ error: { message: 'Không tìm thấy đề.' } });

    const paths = relatedFiles(exam.source_files).map((file) => file.object_path);
    if (paths.length > 0) {
      const { error: storageError } = await req.supabase.storage.from('exam-files').remove(paths);
      if (storageError) return next(storageError);
    }

    const { error: deleteError } = await req.supabase.from('exams').delete().eq('id', exam.id);
    if (deleteError) {
      logger.error('Exam row could not be deleted after its stored file was removed', deleteError);
      return next(deleteError);
    }
    const { error: auditError } = await req.supabase.from('moderation_events').insert({
      admin_id: req.user.id,
      exam_id: exam.id,
      action: 'delete',
      note: '',
    });
    if (auditError) logger.error('Exam deleted but audit log insert failed', auditError);
    return res.json({ data: { id: exam.id, message: 'Đã xóa đề.' } });
  });

  router.get('/reports', async (req, res, next) => {
    const { data, error } = await req.supabase
      .from('reports')
      .select('id, exam_id, reporter_id, reason, status, created_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) return next(error);
    return res.json({ data });
  });

  router.patch('/reports/:id', async (req, res, next) => {
    const status = req.body.status;
    if (!['resolved', 'dismissed'].includes(status)) {
      return res.status(400).json({ error: { message: 'Trạng thái phải là resolved hoặc dismissed.' } });
    }
    const { data, error } = await req.supabase
      .from('reports')
      .update({ status, resolved_by: req.user.id, resolved_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select('id, status')
      .maybeSingle();
    if (error) return next(error);
    if (!data) return res.status(404).json({ error: { message: 'Không tìm thấy báo cáo.' } });
    return res.json({ data });
  });

  return router;
}

module.exports = { createAdminRouter };
