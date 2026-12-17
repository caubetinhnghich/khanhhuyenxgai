const tokenKey = 'exam-bank-access-token';
const statusMessage = document.querySelector('#status-message');
let currentRole = null;
let ownedExams = [];
let currentPreview = null;
let studentSession = null;
let practiceExam = null;

function showMessage(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle('error', isError);
}

function getToken() {
  return sessionStorage.getItem(tokenKey);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(`/api/v1${path}`, { ...options, headers });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error?.message || 'Yêu cầu không thành công.');
  }
  return result.data;
}

function setSignedIn(profile) {
  currentRole = profile.role;
  document.querySelector('#auth-open').classList.add('hidden');
  document.querySelector('#logout').classList.remove('hidden');
  document.querySelector('#auth-panel').classList.add('hidden');
  document.querySelector('#member-panel').classList.remove('hidden');
  document.querySelector('#generation-panel').classList.remove('hidden');
  document.querySelector('#ai-generation-panel').classList.remove('hidden');
  document.querySelector('#my-exams-panel').classList.remove('hidden');
  document.querySelector('#classes-panel').classList.remove('hidden');
  document.querySelector('#member-greeting').textContent = `Xin chào ${profile.display_name || ''}`;
  Promise.all([loadMyExams(), loadClasses()]);
  if (profile.role === 'admin') {
    document.querySelector('#admin-panel').classList.remove('hidden');
    Promise.all([loadPending(), loadReports(), loadAdminExams()]);
  }
  loadExams();
}

function setSignedOut() {
  currentRole = null;
  sessionStorage.removeItem(tokenKey);
  document.querySelector('#auth-open').classList.remove('hidden');
  document.querySelector('#logout').classList.add('hidden');
  document.querySelector('#member-panel').classList.add('hidden');
  document.querySelector('#generation-panel').classList.add('hidden');
  document.querySelector('#ai-generation-panel').classList.add('hidden');
  document.querySelector('#my-exams-panel').classList.add('hidden');
  document.querySelector('#classes-panel').classList.add('hidden');
  document.querySelector('#admin-panel').classList.add('hidden');
  loadExams();
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function createButton(text, handler, outline = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = outline ? 'button button-outline' : 'button';
  button.textContent = text;
  button.addEventListener('click', handler);
  return button;
}

function examCard(exam, isPending = false) {
  const card = document.createElement('article');
  card.className = 'exam-card';
  const title = document.createElement('h3');
  title.textContent = exam.title;
  card.append(title);

  const meta = document.createElement('div');
  meta.className = 'exam-meta';
  for (const value of [
    exam.subject === 'math' ? 'Toán' : 'Tiếng Việt',
    `Lớp ${exam.grade}`,
    `Học kỳ ${exam.semester}`,
    exam.exam_type,
    exam.school_year,
    isPending ? 'Chờ duyệt' : '',
  ].filter(Boolean)) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = value;
    meta.append(badge);
  }
  card.append(meta);

  if (exam.description) {
    const description = document.createElement('p');
    description.textContent = exam.description;
    card.append(description);
  }

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  if (exam.status === 'published' || (currentRole === 'admin' && exam.status === 'pending_review')) {
    if (exam.status === 'published' && exam.generation_source && exam.generation_source !== 'manual') {
      const downloadPublicExam = async (format) => {
        try {
          await downloadExamPart(format, 'paper', exam.id, exam.title);
          showMessage(`Đã tải đề ${format.toUpperCase()}.`);
        } catch (error) {
          showMessage(error.message, true);
        }
      };
      actions.append(createButton('PDF đề', () => downloadPublicExam('pdf')));
      actions.append(createButton('Word đề', () => downloadPublicExam('docx'), true));
    } else {
      actions.append(createButton('Xem / tải đề', async () => {
        const previewWindow = window.open('about:blank', '_blank');
        try {
          const file = await api(`/exams/${encodeURIComponent(exam.id)}/download`);
          if (previewWindow) {
            previewWindow.opener = null;
            previewWindow.location = file.url;
          } else {
            window.location.assign(file.url);
          }
        } catch (error) {
          if (previewWindow) previewWindow.close();
          showMessage(error.message, true);
        }
      }));
    }
  }
  if (exam.status === 'published') {
    actions.append(createButton('Làm thử trực tuyến', () => openPractice(exam.id), true));
    actions.append(createButton('Báo cáo', async () => {
      const reason = window.prompt('Lý do báo cáo (5–1000 ký tự):');
      if (!reason) return;
      try {
        await api(`/exams/${encodeURIComponent(exam.id)}/reports`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
        showMessage('Đã gửi báo cáo.');
      } catch (error) {
        showMessage(error.message, true);
      }
    }, true));
  }
  if (currentRole === 'admin' && exam.status === 'pending_review') {
    actions.append(createButton('Duyệt', () => reviewExam(exam.id, 'approve')));
    actions.append(createButton('Từ chối', () => reviewExam(exam.id, 'reject'), true));
  }
  if (currentRole === 'admin') {
    actions.append(createButton('Sửa thông tin', () => editExam(exam), true));
    actions.append(createButton('Ẩn đề', () => reviewExam(exam.id, 'hide'), true));
    actions.append(createButton('Xóa', () => deleteExam(exam.id), true));
  }
  card.append(actions);
  return card;
}

async function loadExams(event) {
  if (event) event.preventDefault();
  const params = new URLSearchParams(new FormData(document.querySelector('#search-form')));
  for (const [key, value] of [...params.entries()]) {
    if (!value) params.delete(key);
  }
  try {
    const exams = await api(`/exams?${params.toString()}`);
    const list = document.querySelector('#exam-list');
    list.replaceChildren();
    if (exams.length === 0) {
      list.textContent = 'Chưa có đề phù hợp. Bạn có thể thử đổi bộ lọc.';
      return;
    }
    exams.forEach((exam) => list.append(examCard(exam)));
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function loadPending() {
  const list = document.querySelector('#pending-list');
  try {
    const exams = await api('/admin/exams/pending');
    list.replaceChildren();
    if (exams.length === 0) {
      list.textContent = 'Không có đề đang chờ duyệt.';
      return;
    }
    exams.forEach((exam) => list.append(examCard(exam, true)));
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function loadAdminExams() {
  const list = document.querySelector('#admin-exam-list');
  try {
    const exams = await api('/admin/exams');
    list.replaceChildren();
    if (exams.length === 0) {
      list.textContent = 'Chưa có đề trong hệ thống.';
      return;
    }
    exams.forEach((exam) => {
      const card = examCard(exam, exam.status === 'pending_review');
      const status = document.createElement('span');
      status.className = 'badge';
      status.textContent = `Trạng thái: ${exam.status}`;
      card.querySelector('.exam-meta').append(status);
      list.append(card);
    });
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function loadReports() {
  const list = document.querySelector('#report-list');
  try {
    const reports = await api('/admin/reports');
    list.replaceChildren();
    if (reports.length === 0) {
      list.textContent = 'Chưa có báo cáo.';
      return;
    }
    reports.forEach((report) => {
      const card = document.createElement('article');
      card.className = 'exam-card';
      const reason = document.createElement('p');
      reason.textContent = report.reason;
      const meta = document.createElement('p');
      meta.className = 'exam-meta';
      meta.textContent = `Đề: ${report.exam_id} · Trạng thái: ${report.status}`;
      card.append(reason, meta);
      if (report.status === 'open') {
        const actions = document.createElement('div');
        actions.className = 'card-actions';
        actions.append(createButton('Đã xử lý', () => updateReport(report.id, 'resolved')));
        actions.append(createButton('Bỏ qua', () => updateReport(report.id, 'dismissed'), true));
        card.append(actions);
      }
      list.append(card);
    });
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function reviewExam(id, action) {
  try {
    await api(`/admin/exams/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const messages = {
      approve: 'Đã duyệt đề.',
      reject: 'Đã từ chối đề.',
      hide: 'Đã ẩn đề.',
    };
    showMessage(messages[action]);
    await Promise.all([loadPending(), loadAdminExams(), loadExams()]);
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function editExam(exam) {
  const title = window.prompt('Tên đề:', exam.title);
  if (title === null) return;
  const description = window.prompt('Mô tả:', exam.description || '');
  if (description === null) return;
  try {
    await api(`/admin/exams/${encodeURIComponent(exam.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, description }),
    });
    showMessage('Đã cập nhật thông tin đề.');
    await Promise.all([loadPending(), loadAdminExams(), loadExams()]);
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function deleteExam(id) {
  if (!window.confirm('Xóa đề này vĩnh viễn?')) return;
  try {
    await api(`/admin/exams/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showMessage('Đã xóa đề.');
    await Promise.all([loadPending(), loadAdminExams(), loadExams(), loadReports()]);
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function updateReport(id, status) {
  try {
    await api(`/admin/reports/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    showMessage('Đã cập nhật báo cáo.');
    await loadReports();
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function openPreview(examId) {
  try {
    const data = await api(`/exams/${encodeURIComponent(examId)}/content`);
    currentPreview = data;
    document.querySelector('#preview-title').textContent = data.exam.title;
    const meta = document.querySelector('#preview-meta');
    meta.replaceChildren();
    for (const value of [
      data.exam.subject === 'math' ? 'Toán' : 'Tiếng Việt',
      `Lớp ${data.exam.grade}`,
      `Học kỳ ${data.exam.semester}`,
      `Thời gian ${data.exam.duration_minutes || 40} phút`,
      `Trạng thái ${data.exam.status}`,
    ]) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = value;
      meta.append(badge);
    }

    const list = document.querySelector('#preview-questions');
    list.replaceChildren();
    if (data.questions.length === 0) {
      list.textContent = 'Đây là tệp đề tải lên, chưa có cấu trúc câu hỏi để chỉnh sửa hoặc xuất tách đáp án.';
    }
    data.questions.forEach((question) => {
      const card = document.createElement('article');
      card.className = 'exam-card';
      if (question.stimulus) {
        const stimulus = document.createElement('p');
        stimulus.className = 'notice';
        stimulus.textContent = question.stimulus;
        card.append(stimulus);
      }
      const heading = document.createElement('h3');
      heading.textContent = `Câu ${question.sequence_number} · ${question.difficulty_level} · ${Number(question.points).toFixed(2)} điểm`;
      const editor = document.createElement('div');
      editor.className = 'question-editor';
      const prompt = document.createElement('label');
      prompt.textContent = 'Nội dung câu hỏi';
      const promptInput = document.createElement('textarea');
      promptInput.value = question.prompt;
      promptInput.rows = 3;
      prompt.append(promptInput);

      const choices = document.createElement('p');
      choices.className = 'muted';
      choices.textContent = (question.choices || []).map((choice) => `${choice.key}. ${choice.text}`).join(' · ');
      const choicesEditor = document.createElement('div');
      choicesEditor.className = 'question-editor';
      const choiceRows = document.createElement('div');
      choiceRows.className = 'choice-editor-list';
      const addChoiceRow = (choice = { key: '', text: '' }) => {
        const row = document.createElement('div');
        row.className = 'choice-editor-row';
        const keyLabel = document.createElement('label');
        keyLabel.textContent = 'Mã lựa chọn';
        const keyInput = document.createElement('input');
        keyInput.value = choice.key;
        keyInput.maxLength = 8;
        keyLabel.append(keyInput);
        const textLabel = document.createElement('label');
        textLabel.textContent = 'Nội dung lựa chọn';
        const textInput = document.createElement('input');
        textInput.value = choice.text;
        textInput.maxLength = 200;
        textLabel.append(textInput);
        const remove = createButton('Xóa', () => row.remove(), true);
        row.append(keyLabel, textLabel, remove);
        choiceRows.append(row);
      };
      (question.choices || []).forEach(addChoiceRow);
      const addChoice = createButton('Thêm lựa chọn', () => {
        if (choiceRows.children.length < 8) addChoiceRow();
      }, true);
      choicesEditor.append(choiceRows, addChoice);
      const answerLabel = document.createElement('label');
      answerLabel.className = 'answer-field';
      answerLabel.textContent = 'Đáp án chuẩn';
      const answerInput = document.createElement('input');
      answerInput.value = question.correct_answer ?? '';
      answerLabel.append(answerInput);
      const explanationLabel = document.createElement('label');
      explanationLabel.textContent = 'Lời giải / hướng dẫn chấm';
      const explanationInput = document.createElement('textarea');
      explanationInput.value = question.explanation || '';
      explanationInput.rows = 2;
      explanationLabel.append(explanationInput);
      const actions = document.createElement('div');
      actions.className = 'card-actions';
      actions.append(createButton('Lưu câu hỏi', async () => {
        try {
          await api(`/exams/${encodeURIComponent(data.exam.id)}/questions/${encodeURIComponent(question.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: promptInput.value,
              choices: [...choiceRows.querySelectorAll('.choice-editor-row')].map((row) => ({
                key: row.children[0].querySelector('input').value,
                text: row.children[1].querySelector('input').value,
              })),
              correctAnswer: answerInput.value || null,
              explanation: explanationInput.value,
            }),
          });
          showMessage(`Đã lưu câu ${question.sequence_number}.`);
          await openPreview(data.exam.id);
        } catch (error) {
          showMessage(error.message, true);
        }
      }));
      if (data.generationJobId) {
        actions.append(createButton('Tạo lại câu này', async () => {
          try {
            await api(`/generation/jobs/${encodeURIComponent(data.generationJobId)}/questions/${encodeURIComponent(question.id)}/regenerate`, { method: 'POST' });
            showMessage(`Đã tạo lại câu ${question.sequence_number}.`);
            await openPreview(data.exam.id);
          } catch (error) {
            showMessage(error.message, true);
          }
        }, true));
      }
      editor.append(prompt);
      if (question.question_type === 'multiple_choice') editor.append(choices, choicesEditor);
      editor.append(answerLabel, explanationLabel, actions);
      card.append(heading, editor);
      list.append(card);
    });

    const hasQuestions = data.questions.length > 0;
    document.querySelectorAll('[data-export]').forEach((button) => {
      button.disabled = !hasQuestions;
    });
    const dialog = document.querySelector('#exam-preview-dialog');
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function loadMyExams() {
  try {
    ownedExams = await api('/exams/mine');
    const list = document.querySelector('#my-exam-list');
    list.replaceChildren();
    refreshClassExamOptions();
    if (ownedExams.length === 0) {
      list.textContent = 'Chưa có đề của bạn.';
      return;
    }
    ownedExams.forEach((exam) => {
      const card = examCard(exam, exam.status === 'pending_review');
      const status = document.createElement('span');
      status.className = 'badge';
      status.textContent = `Trạng thái: ${exam.status}`;
      card.querySelector('.exam-meta').append(status);
      if (exam.generation_source && exam.generation_source !== 'manual') {
        card.append(createButton('Xem / sửa / xuất', () => openPreview(exam.id), true));
      }
      list.append(card);
    });
    refreshClassExamOptions();
  } catch (error) {
    showMessage(error.message, true);
  }
}

function refreshClassExamOptions() {
  document.querySelectorAll('.class-exam-select').forEach((select) => {
    const currentValue = select.value;
    select.replaceChildren();
    refreshClassExamOptionsForSelect(select, ownedExams);
    if ([...select.options].some((option) => option.value === currentValue)) select.value = currentValue;
  });
}

async function loadClasses() {
  try {
    const classes = await api('/classes');
    const list = document.querySelector('#class-list');
    list.replaceChildren();
    if (classes.length === 0) {
      list.textContent = 'Bạn chưa tạo lớp hoặc nhóm.';
      return;
    }
    classes.forEach((classItem) => {
      const card = document.createElement('article');
      card.className = 'exam-card';
      const heading = document.createElement('h3');
      heading.textContent = `${classItem.name} · ${classItem.school_year}`;
      const form = document.createElement('form');
      form.className = 'upload-grid';
      form.innerHTML = '<label>Đề nháp<select class="class-exam-select" name="examId" required></select></label><label>Hạn nộp<input name="dueAt" type="datetime-local"></label><label class="wide check-label"><input name="showScoreOnSubmit" type="checkbox"> Hiện điểm ngay sau khi nộp (chỉ khi không có câu tự luận)</label><div class="wide"><button class="button" type="submit">Giao đề</button></div>';
      refreshClassExamOptionsForSelect(form.querySelector('select'), ownedExams);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const values = formValues(form);
        if (!values.examId) {
          showMessage('Hãy tạo đề có cấu trúc câu hỏi trước khi giao.', true);
          return;
        }
        const dueAt = values.dueAt ? new Date(values.dueAt).toISOString() : null;
        try {
          await api(`/classes/${encodeURIComponent(classItem.id)}/assignments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              examId: values.examId,
              dueAt,
              showScoreOnSubmit: form.querySelector('[name="showScoreOnSubmit"]').checked,
            }),
          });
          showMessage(`Đã giao đề cho ${classItem.name}.`);
          await loadClassAssignments(classItem, card);
        } catch (error) {
          showMessage(error.message, true);
        }
      });
      card.append(heading, form);
      const submissionsButton = createButton('Xem bài nộp', () => loadClassAssignments(classItem, card), true);
      card.append(submissionsButton);
      list.append(card);
      loadClassAssignments(classItem, card, true);
    });
  } catch (error) {
    showMessage(error.message, true);
  }
}

function refreshClassExamOptionsForSelect(select, exams) {
  const eligible = exams.filter((exam) => exam.status === 'draft'
    && exam.generation_source && exam.generation_source !== 'manual');
  if (eligible.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Tạo đề trước';
    select.append(option);
    return;
  }
  eligible.forEach((exam) => {
    const option = document.createElement('option');
    option.value = exam.id;
    option.textContent = `${exam.title} · lớp ${exam.grade}`;
    select.append(option);
  });
}

async function loadClassAssignments(classItem, card, quiet = false) {
  try {
    const assignments = await api(`/classes/${encodeURIComponent(classItem.id)}/assignments`);
    let container = card.querySelector('.assignment-results');
    if (!container) {
      container = document.createElement('div');
      container.className = 'assignment-results';
      card.append(container);
    }
    container.replaceChildren();
    assignments.forEach((assignment) => {
      const row = document.createElement('p');
      row.textContent = `${assignment.exam?.title || 'Đề'} · mã ${assignment.access_code} · ${assignment.status}`;
      const link = document.createElement('a');
      link.href = `${window.location.origin}/?assignment=${encodeURIComponent(assignment.access_code)}`;
      link.textContent = 'Mở bài làm';
      link.target = '_blank';
      link.rel = 'noopener';
      row.append(document.createTextNode(' · '), link);
      const submissions = createButton('Bài nộp', () => loadSubmissions(assignment.id, container), true);
      const close = createButton(assignment.status === 'active' ? 'Đóng mã' : 'Đã đóng', () => closeAssignment(assignment.id, classItem, card), true);
      if (assignment.status !== 'active') close.disabled = true;
      const actions = document.createElement('div');
      actions.className = 'card-actions';
      actions.append(submissions, close);
      container.append(row, actions);
    });
    if (assignments.length === 0 && !quiet) container.textContent = 'Lớp này chưa được giao đề.';
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function closeAssignment(assignmentId, classItem, card) {
  try {
    await api(`/assignments/${encodeURIComponent(assignmentId)}/close`, { method: 'POST' });
    await loadClassAssignments(classItem, card);
    showMessage('Đã đóng bài giao.');
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function loadSubmissions(assignmentId, container) {
  try {
    const submissions = await api(`/assignments/${encodeURIComponent(assignmentId)}/submissions`);
    let list = container.querySelector('.submission-list');
    if (!list) {
      list = document.createElement('div');
      list.className = 'submission-list exam-list';
      container.append(list);
    }
    list.replaceChildren();
    if (submissions.length === 0) {
      list.textContent = 'Chưa có học sinh nộp bài.';
      return;
    }
    submissions.forEach((submission) => {
      const row = document.createElement('article');
      row.className = 'exam-card';
      const label = document.createElement('p');
      label.textContent = `${submission.student_label} · ${submission.status} · điểm trắc nghiệm: ${submission.auto_score ?? '—'} · tự luận: ${submission.manual_score ?? '—'}`;
      row.append(label, createButton('Xem bài và chấm', () => openSubmission(submission.id, row), true));
      list.append(row);
    });
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function openSubmission(submissionId, row) {
  try {
    const result = await api(`/submissions/${encodeURIComponent(submissionId)}`);
    const answerByQuestion = new Map(result.answers.map((answer) => [answer.assignment_question_id, answer]));
    let details = row.querySelector('.submission-details');
    if (!details) {
      details = document.createElement('div');
      details.className = 'submission-details exam-list';
      row.append(details);
    }
    details.replaceChildren();
    result.questions.forEach((question) => {
      const answer = answerByQuestion.get(question.id);
      const card = document.createElement('article');
      card.className = 'exam-card';
      const heading = document.createElement('h3');
      heading.textContent = `${question.sequence_number}. ${question.prompt}`;
      const studentAnswer = document.createElement('p');
      const submittedAnswer = answer?.answer_payload;
      studentAnswer.textContent = `Học sinh trả lời: ${submittedAnswer === undefined || submittedAnswer === null
        ? 'Chưa có câu trả lời'
        : typeof submittedAnswer === 'string' ? submittedAnswer : JSON.stringify(submittedAnswer)}`;
      const key = document.createElement('p');
      key.textContent = `Đáp án / hướng dẫn: ${question.correct_answer ?? 'Giáo viên chấm theo rubric'}`;
      card.append(heading, studentAnswer, key);
      if (question.question_type !== 'multiple_choice') {
        const form = document.createElement('form');
        form.className = 'upload-grid';
        form.innerHTML = `<label>Điểm tối đa ${Number(question.points)}<input name="points" type="number" min="0" max="${Number(question.points)}" step="0.25" required></label><label>Nhận xét<input name="feedback" maxlength="1000"></label><div class="wide"><button class="button" type="submit">Lưu điểm</button></div>`;
        if (answer?.manual_points !== null && answer?.manual_points !== undefined) form.elements.points.value = answer.manual_points;
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          try {
            await api(`/submissions/${encodeURIComponent(submissionId)}/answers/${encodeURIComponent(question.id)}/grade`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(formValues(form)),
            });
            showMessage('Đã lưu điểm tự luận.');
            await openSubmission(submissionId, row);
          } catch (error) {
            showMessage(error.message, true);
          }
        });
        card.append(form);
      }
      details.append(card);
    });
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function downloadExamPart(format, part, examId = currentPreview?.exam.id, title = currentPreview?.exam.title) {
  if (!examId) return;
  const headers = new Headers();
  if (getToken()) headers.set('Authorization', `Bearer ${getToken()}`);
  const response = await fetch(`/api/v1/exams/${encodeURIComponent(examId)}/export?format=${format}&part=${part}`, { headers });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error?.message || 'Không thể xuất tệp.');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title || 'de-tieu-hoc'}-${part}.${format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function addStudentQuestions(questions) {
  const form = document.querySelector('#student-exam-form');
  const list = document.querySelector('#student-question-list');
  list.replaceChildren();
  let lastStimulus = '';
  questions.forEach((question, index) => {
    const card = document.createElement('article');
    card.className = 'exam-card student-question';
    if (question.stimulus && question.stimulus !== lastStimulus) {
      const stimulus = document.createElement('p');
      stimulus.className = 'notice';
      stimulus.textContent = question.stimulus;
      card.append(stimulus);
      lastStimulus = question.stimulus;
    }
    const prompt = document.createElement('h3');
    prompt.textContent = `${index + 1}. ${question.prompt}`;
    card.append(prompt);
    if (question.question_type === 'multiple_choice') {
      question.choices.forEach((choice) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `answer-${question.question_id}`;
        input.value = choice.key;
        label.append(input, document.createTextNode(`${choice.key}. ${choice.text}`));
        card.append(label);
      });
    } else {
      const answer = question.question_type === 'written'
        ? document.createElement('textarea')
        : document.createElement('input');
      answer.name = `answer-${question.question_id}`;
      answer.rows = 4;
      answer.maxLength = 2000;
      answer.placeholder = 'Nhập câu trả lời';
      card.append(answer);
    }
    list.append(card);
  });
  form.classList.remove('hidden');
}

async function openPractice(examId) {
  try {
    practiceExam = await api(`/exams/${encodeURIComponent(examId)}/practice`);
    const dialog = document.querySelector('#practice-dialog');
    const form = document.querySelector('#practice-form');
    const list = document.querySelector('#practice-question-list');
    document.querySelector('#practice-title').textContent = practiceExam.exam.title;
    document.querySelector('#practice-meta').textContent = `Lớp ${practiceExam.exam.grade} · ${practiceExam.exam.duration_minutes} phút · Thang điểm ${practiceExam.exam.total_points}. Không cần nhập tên hoặc đăng nhập.`;
    document.querySelector('#practice-status').textContent = 'Đáp án chỉ được chấm ở máy chủ; trình duyệt không nhận đáp án chuẩn.';
    form.querySelector('button[type="submit"]').disabled = false;
    list.replaceChildren();
    practiceExam.questions.forEach((question) => {
      const card = document.createElement('article');
      card.className = 'exam-card student-question';
      if (question.stimulus) {
        const stimulus = document.createElement('p');
        stimulus.className = 'notice';
        stimulus.textContent = question.stimulus;
        card.append(stimulus);
      }
      const prompt = document.createElement('h3');
      prompt.textContent = `${question.sequence_number}. ${question.prompt}`;
      card.append(prompt);
      if (question.question_type === 'multiple_choice') {
        question.choices.forEach((choice) => {
          const label = document.createElement('label');
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = `practice-${question.question_id}`;
          input.value = choice.key;
          label.append(input, document.createTextNode(`${choice.key}. ${choice.text}`));
          card.append(label);
        });
      } else {
        const answer = question.question_type === 'written'
          ? document.createElement('textarea')
          : document.createElement('input');
        answer.name = `practice-${question.question_id}`;
        answer.maxLength = 2000;
        answer.placeholder = 'Câu trả lời (câu này cần giáo viên chấm)';
        card.append(answer);
      }
      list.append(card);
    });
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    showMessage(error.message, true);
  }
}

document.querySelector('#practice-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!practiceExam) return;
  const form = event.currentTarget;
  const answers = practiceExam.questions.map((question) => {
    const controls = [...form.querySelectorAll('[name]')].filter((control) => control.name === `practice-${question.question_id}`);
    const selected = controls.find((control) => control.type === 'radio' && control.checked);
    return {
      question_id: question.question_id,
      answer: selected ? selected.value : (controls[0]?.value || ''),
    };
  });
  try {
    const result = await api(`/exams/${encodeURIComponent(practiceExam.exam.id)}/practice/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers }),
    });
    const scoreText = result.multipleChoiceCount > 0
      ? `Điểm trắc nghiệm: ${result.autoScore}/${result.maxAutoPoints} (${result.correctCount}/${result.multipleChoiceCount} câu đúng).`
      : 'Đề không có câu trắc nghiệm để chấm tự động.';
    const manualText = result.manualQuestions > 0
      ? ` Còn ${result.manualQuestions} câu tự luận cần giáo viên chấm.`
      : '';
    document.querySelector('#practice-status').textContent = `${scoreText}${manualText}`;
    form.querySelector('button[type="submit"]').disabled = true;
  } catch (error) {
    document.querySelector('#practice-status').textContent = error.message;
  }
});
document.querySelector('#practice-close').addEventListener('click', () => {
  document.querySelector('#practice-dialog').close();
  practiceExam = null;
});

function makeGenerationPayload(values) {
  return {
    title: values.title,
    grade: Number(values.grade),
    semester: Number(values.semester),
    questionCount: Number(values.questionCount),
    durationMinutes: Number(values.durationMinutes),
    levelDistribution: {
      recognition: Number(values.recognition),
      comprehension: Number(values.comprehension),
      application: Number(values.application),
    },
    header: {
      schoolName: values.schoolName || '',
      className: values.className || '',
      timeLimit: `${values.durationMinutes} phút`,
      teacherComment: values.teacherComment || '',
    },
  };
}

document.querySelector('#math-generation-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const result = await api('/generation/math', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeGenerationPayload(formValues(form))),
    });
    form.reset();
    showMessage(result.message);
    await loadMyExams();
    await openPreview(result.examId);
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector('#ai-generation-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const file = formData.get('file');
  if (!file || file.size === 0) {
    showMessage('Hãy chọn một tệp PDF.', true);
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showMessage('Tệp PDF vượt quá giới hạn 10 MB.', true);
    return;
  }
  const values = formValues(form);
  for (const field of ['recognition', 'comprehension', 'application', 'schoolName', 'className']) {
    formData.delete(field);
  }
  formData.set('levelDistribution', JSON.stringify({
    recognition: Number(values.recognition),
    comprehension: Number(values.comprehension),
    application: Number(values.application),
  }));
  formData.set('header', JSON.stringify({
    schoolName: values.schoolName || '',
    className: values.className || '',
    timeLimit: `${values.durationMinutes} phút`,
  }));
  try {
    const result = await api('/generation/jobs', { method: 'POST', body: formData });
    form.reset();
    showMessage(`${result.message} Đã đọc ${result.sourcePages} trang, OCR ${result.ocrPages} trang.`);
    await loadMyExams();
    await openPreview(result.examId);
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector('#reload-my-exams').addEventListener('click', loadMyExams);
document.querySelector('#class-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const classItem = await api('/classes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formValues(form)),
    });
    form.reset();
    showMessage(`Đã tạo lớp/nhóm ${classItem.name}.`);
    await loadClasses();
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector('#preview-close').addEventListener('click', () => {
  document.querySelector('#exam-preview-dialog').close();
});
document.querySelectorAll('[data-export]').forEach((button) => {
  button.addEventListener('click', async () => {
    const [format, part] = button.dataset.export.split(':');
    try {
      await downloadExamPart(format, part);
      showMessage(`Đã xuất ${format.toUpperCase()} (${part}).`);
    } catch (error) {
      showMessage(error.message, true);
    }
  });
});

const assignmentCode = new URLSearchParams(window.location.search).get('assignment');
if (assignmentCode) {
  const studentPanel = document.querySelector('#student-panel');
  studentPanel.classList.remove('hidden');
  document.querySelector('#student-start-form').elements.code.value = assignmentCode;
  studentPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

document.querySelector('#student-start-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  const code = String(values.code || '').trim().toUpperCase();
  try {
    const result = await api(`/assignments/${encodeURIComponent(code)}/submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentLabel: values.studentLabel }),
    });
    studentSession = {
      code,
      submissionId: result.submissionId,
      accessToken: result.accessToken,
      questions: result.questions,
    };
    addStudentQuestions(result.questions);
    form.classList.add('hidden');
    document.querySelector('#student-status').textContent = 'Bài làm đã bắt đầu. Câu trả lời chưa được lưu cho đến khi bạn nộp bài; hãy không tải lại trang.';
  } catch (error) {
    document.querySelector('#student-status').textContent = error.message;
  }
});

document.querySelector('#student-exam-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!studentSession) return;
  const form = event.currentTarget;
  const answers = studentSession.questions.map((question) => {
    const controls = [...form.querySelectorAll('[name]')].filter((control) => control.name === `answer-${question.question_id}`);
    const selected = controls.find((control) => control.type === 'radio' && control.checked);
    return {
      question_id: question.question_id,
      answer: selected ? selected.value : (controls[0]?.value || ''),
    };
  });
  try {
    const result = await api(`/assignments/${encodeURIComponent(studentSession.code)}/submissions/${encodeURIComponent(studentSession.submissionId)}/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-submission-token': studentSession.accessToken,
      },
      body: JSON.stringify({ answers }),
    });
    form.querySelector('button[type="submit"]').disabled = true;
    const score = result.score === null ? '' : ` Điểm trắc nghiệm: ${result.score}/10.`;
    const manual = result.manual_grading_pending ? ' Câu tự luận sẽ do giáo viên chấm.' : '';
    document.querySelector('#student-status').textContent = `Đã nộp bài.${score}${manual}`;
    studentSession = null;
  } catch (error) {
    document.querySelector('#student-status').textContent = error.message;
  }
});

document.querySelector('#auth-open').addEventListener('click', () => {
  document.querySelector('#auth-panel').classList.remove('hidden');
});
document.querySelector('#auth-close').addEventListener('click', () => {
  document.querySelector('#auth-panel').classList.add('hidden');
});
document.querySelector('#search-form').addEventListener('submit', loadExams);
document.querySelector('#reload-pending').addEventListener('click', loadPending);
document.querySelector('#reload-reports').addEventListener('click', loadReports);
document.querySelector('#reload-all-exams').addEventListener('click', loadAdminExams);

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await api('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formValues(event.currentTarget)),
    });
    sessionStorage.setItem(tokenKey, result.session.access_token);
    const current = await api('/auth/me');
    setSignedIn(current.profile);
    showMessage('Đăng nhập thành công.');
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector('#signup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await api('/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formValues(event.currentTarget)),
    });
    if (result.session) {
      sessionStorage.setItem(tokenKey, result.session.access_token);
      const current = await api('/auth/me');
      setSignedIn(current.profile);
    }
    showMessage(result.message);
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector('#logout').addEventListener('click', async () => {
  setSignedOut();
  showMessage('Đã đăng xuất trên trình duyệt này.');
});

document.querySelector('#upload-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  const file = formData.get('file');
  if (file && file.size > 10 * 1024 * 1024) {
    showMessage('Tệp vượt quá giới hạn 10 MB.', true);
    return;
  }
  try {
    const result = await api('/exams', { method: 'POST', body: formData });
    showMessage(result.message);
    event.currentTarget.reset();
  } catch (error) {
    showMessage(error.message, true);
  }
});

async function restoreSession() {
  if (!getToken()) return;
  try {
    const current = await api('/auth/me');
    setSignedIn(current.profile);
  } catch {
    setSignedOut();
    showMessage('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', true);
  }
}

loadExams();
restoreSession();
