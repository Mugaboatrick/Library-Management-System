import api, { API_URL } from './api';
export { publicUrl } from './api';
export { fetchAllPages } from './pagination';

export const aiService = {
  chat: (data) => api.post('/ai/chat', data),
  // Reserved for authenticated context-backed actions that the assistant may
  // safely expose later. Read-only assistance remains the current capability.
  context: () => api.get('/ai/context'),
};

export const authService = {
  login: (data) => api.post('/auth/login', data),
  loginUsername: (data) => api.post('/auth/login', data),
  loginQR: (data) => api.post('/auth/login/qr', data),
  register: (data) => api.post('/auth/register', data),
  getMe: () => api.get('/auth/me'),
  logout: () => api.post('/auth/logout'),
  validateAdminPasswordSetup: (data) => api.post('/auth/admin-password-setup/validate', data),
  completeAdminPasswordSetup: (data) => api.post('/auth/admin-password-setup', data),
  changePassword: (data) => api.put('/auth/change-password', data),
  updateProfileImage: (file) => {
    const formData = new FormData();
    formData.append('image', file);
    return api.put('/auth/profile-image', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  removeProfileImage: () => api.delete('/auth/profile-image')
};

export const adminManagementService = {
  smtpStatus: () => api.get('/admin-management/smtp/status'),
  testSmtp: () => api.post('/admin-management/smtp/test'),
  roles: () => api.get('/admin-management/roles'),
  admins: () => api.get('/admin-management/admins'),
  invitations: (id) => api.get(`/admin-management/admins/${id}/invitations`),
  reissueInvitation: (id) => api.post(`/admin-management/admins/${id}/invitations`),
  revokeInvitation: (id, invitationId) => api.post(`/admin-management/admins/${id}/invitations/${invitationId}/revoke`),
  create: (data) => api.post('/admin-management/admins', data),
  update: (id, data) => api.patch(`/admin-management/admins/${id}`, data),
  resetPassword: (id, temporaryPassword) => api.post(
    `/admin-management/admins/${id}/password-reset`,
    { temporary_password: temporaryPassword }
  ),
  deactivate: (id, confirmation) => api.post(`/admin-management/admins/${id}/deactivate`, { confirmation }),
  remove: (id, confirmation) => api.delete(`/admin-management/admins/${id}`, { data: { confirmation } }),
  auditLogs: (params) => api.get('/admin-management/audit-logs', { params })
};

export const userService = {
  list: (params) => api.get('/users', { params }),
  limits: () => api.get('/users/limits'),
  get: (id) => api.get(`/users/${id}`),
  librarian: () => api.get('/users/librarian'),
  librarians: () => api.get('/users/librarians'),
  create: (data) => api.post('/users', data),
  bulkCreateStudents: (data) => api.post('/users/bulk-students', data),
  previewPatronImport: (file, commonPassword = '', onUploadProgress) => {
    const formData = new FormData();
    formData.append('file', file);
    if (commonPassword) formData.append('common_password', commonPassword);
    return api.post('/users/bulk-import/preview', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress
    });
  },
  importPatrons: (file, commonPassword = '', onUploadProgress) => {
    const formData = new FormData();
    formData.append('file', file);
    if (commonPassword) formData.append('common_password', commonPassword);
    return api.post('/users/bulk-import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress,
      timeout: 0
    });
  },
  bulkTransferStudents: (data) => api.post('/users/bulk-transfer', data),
  graduateStudents: (data) => api.post('/users/graduate', data),
  update: (id, data) => api.put(`/users/${id}`, data),
  block: (id, data) => api.put(`/users/${id}/block`, data),
  resetPassword: (id, temporaryPassword) => api.put(
    `/users/${id}/reset-password`,
    { temporary_password: temporaryPassword }
  ),
  remove: (id) => api.delete(`/users/${id}`),
  getQRCards: (id) => api.get(`/users/${id}/qrcards`),
  regenerateQR: (userId) => api.post(`/users/${userId}/qrcards/regenerate`),
  deleteQRCard: (userId, cardId) => api.delete(`/users/${userId}/qrcards/${cardId}`),
  updateQRCard: (userId, cardId, data) => api.put(`/users/${userId}/qrcards/${cardId}`, data)
};

export const dearBookClubService = {
  categories: () => api.get('/dear-book-club/categories'),
  searchStudents: (search) => api.get('/dear-book-club/students/search', { params: { search } }),
  studentHistory: (studentId) => api.get(`/dear-book-club/students/${studentId}/history`),
  members: (category, params) => api.get(`/dear-book-club/${category}/members`, { params }),
  addMember: (category, data) => api.post(`/dear-book-club/${category}/members`, data),
  updateMember: (category, id, data) => api.put(`/dear-book-club/${category}/members/${id}`, data),
  completeMember: (category, id) => api.post(`/dear-book-club/${category}/members/${id}/complete`),
  transferMember: (category, id, data) => api.post(`/dear-book-club/${category}/members/${id}/transfer`, data),
  removeMember: (category, id) => api.delete(`/dear-book-club/${category}/members/${id}`)
};

export const bookService = {
  list: (params) => api.get('/books', { params }),
  metadataSuggestions: (title, isbn) => api.get('/books/metadata-suggestions', { params: { title, isbn } }),
  publicCatalog: (params) => api.get('/books/public-catalog', { params }),
  get: (id) => api.get(`/books/${id}`),
  resolveScan: (code) => api.get('/books/resolve-scan', { params: { code } }),
  create: (data) => api.post('/books', data),
  createWithCopies: (data) => api.post('/books/with-copies', data),
  bulkImportBooks: (data) => api.post('/books/bulk-import', data),
  update: (id, data) => api.put(`/books/${id}`, data),
  // Cover image is multipart: a file to replace it, or { remove: true } to clear.
  updateCover: (id, formData) =>
    api.put(`/books/${id}/cover`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  removeCover: (id) => {
    const form = new FormData();
    form.append('remove', 'true');
    return api.put(`/books/${id}/cover`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  addCopies: (id, data) => api.post(`/books/${id}/copies`, data),
  previewCopyCodes: (id, count, excludeCodes = []) => api.get(`/books/${id}/copy-codes`, {
    params: { count, exclude: excludeCodes.join(',') }
  }),
  // Barcodes for a book that has not been saved yet (Add New Book step 2).
  previewNewCopyCodes: (params) => api.get('/books/copy-code-preview', { params }),
  // Pre-save validation for manually typed/scanned barcodes.
  checkCopyCodes: (codes) => api.post('/books/check-copy-codes', { codes }),
  setCopyCode: (copyId, copyCode) => api.put(`/books/copies/${copyId}/code`, { copy_code: copyCode }),
  // Record one copy's condition assessment or explicit, audited repair.
  setCopyCondition: (copyId, data) => api.put(`/books/copies/${copyId}/condition`, data),
  remove: (id) => api.delete(`/books/${id}`),
  retire: (id, data) => api.put(`/books/retire/${id}`, data),
  retireAll: (id, data) => api.put(`/books/retire-all/${id}`, data),
  retired: (params) => api.get('/books/retired', { params }),
  restore: (id) => api.put(`/books/restore/${id}`),
  categories: () => api.get('/books/categories')
};

export const languageService = {
  list: () => api.get('/languages'),
  active: () => api.get('/languages/active'),
  create: (data) => api.post('/languages', data),
  update: (id, data) => api.put(`/languages/${id}`, data),
  remove: (id) => api.delete(`/languages/${id}`)
};

export const categoryService = {
  list: () => api.get('/categories'),
  categories: () => api.get('/categories/list'),
  create: (data) => api.post('/categories', data),
  update: (id, data) => api.put(`/categories/${id}`, data),
  remove: (id) => api.delete(`/categories/${id}`),
  subjects: (categoryId) => api.get(`/categories/${categoryId}/subjects`),
  addSubject: (categoryId, data) => api.post(`/categories/${categoryId}/subjects`, data),
  updateSubject: (categoryId, subjectId, data) => api.put(`/categories/${categoryId}/subjects/${subjectId}`, data),
  removeSubject: (categoryId, subjectId) => api.delete(`/categories/${categoryId}/subjects/${subjectId}`)
};

export const borrowService = {
  borrow: (data) => api.post('/borrowings/borrow', data),
  lookupReturn: (copyCode) => api.get('/borrowings/return/scan', { params: { copy_code: copyCode } }),
  borrowerStatus: (userId) => api.get(`/borrowings/borrowers/${userId}/status`),
  searchTeachers: (q, params) => api.get('/borrowings/teachers/search', { params: { q, ...(params || {}) } }),
  searchStudents: (q, params) => api.get('/borrowings/students/search', { params: { q, ...(params || {}) } }),
  returnBook: (data) => api.post('/borrowings/return', data),
  returnMyBook: (data) => api.post('/borrowings/return-my', data),
  list: (params) => api.get('/borrowings', { params }),
  mine: () => api.get('/borrowings/mine'),
  mineStatus: () => api.get('/borrowings/mine/status'),
  approve: (id, data) => api.post(`/borrowings/${id}/approve`, data),
  reject: (id) => api.post(`/borrowings/${id}/reject`),
  // Move the return deadline of a loan that is still out (librarian only).
  updateDueDate: (id, data) => api.patch(`/borrowings/${id}/due-date`, data),
  // Fine rate / default period, so the desk never hardcodes the numbers.
  policy: () => api.get('/borrowings/policy')
};

export const fineService = {
  list: (params) => api.get('/fines', { params }),
  mine: () => api.get('/fines/mine'),
  pay: (fineId, data) => api.post(`/fines/${fineId}/pay`, data),
  payAll: (data) => api.post('/fines/mine/pay-all', data),
  waive: (fineId, data) => api.put(`/fines/${fineId}/waive`, data),
  // Correct a Lost / Severely Damaged compensation while it is still open.
  amendCompensation: (fineId, data) => api.patch(`/fines/${fineId}/compensation`, data),
  payments: (params) => api.get('/fines/payments/all', { params }),
  settings: () => api.get('/fines/settings')
};

export const shelfLocationService = {
  list: () => api.get('/shelf-locations'),
  create: (data) => api.post('/shelf-locations', data),
  update: (id, data) => api.put(`/shelf-locations/${id}`, data),
  remove: (id) => api.delete(`/shelf-locations/${id}`)
};

export const ebookService = {
  apiBase: API_URL,
  list: (params) => api.get('/ebooks', { params }),
  read: (id, token) => {
    const base = `${API_URL}/ebooks/${id}/read`;
    return token ? `${base}?rt=${encodeURIComponent(token)}` : base;
  },
  readSession: (id) => api.post(`/ebooks/${id}/read-session`),
  download: (id) => `${API_URL}/ebooks/${id}/download`,
  upload: (formData) => api.post('/ebooks', formData),
  update: (id, data) => api.put(`/ebooks/${id}`, data),
  updateCover: (id, formData) =>
    api.put(`/ebooks/${id}/cover`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  removeCover: (id) => {
    const form = new FormData();
    form.append('remove', 'true');
    return api.put(`/ebooks/${id}/cover`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
  setAccessMode: (id, data) => api.put(`/ebooks/${id}/access-mode`, data),
  remove: (id) => api.delete(`/ebooks/${id}`),
  myBookmarks: () => api.get('/ebooks/bookmarks/mine'),
  addBookmark: (data) => api.post('/ebooks/bookmarks', data),
  deleteBookmark: (id) => api.delete(`/ebooks/bookmarks/${id}`)
};

export const reportService = {
  dashboard: () => api.get('/reports/dashboard'),
  analytics: (params) => api.get('/reports/analytics', { params }),
  sectionRecords: (params) => api.get('/reports/section-records', { params }),
  publicSummary: () => api.get('/reports/public-summary'),
  mostBorrowed: (params) => api.get('/reports/most-borrowed', { params }),
  monthlyTrends: () => api.get('/reports/monthly-trends'),
  users: () => api.get('/reports/users'),
  fines: () => api.get('/reports/fines'),
  auditLogs: () => api.get('/reports/audit-logs'),
  runFineCron: () => api.post('/reports/run-fine-cron')
};

export const settingsService = {
  getEmailLogin: () => api.get('/settings/email-login'),
  setEmailLogin: (data) => api.put('/settings/email-login', data),
  sidebarNavigation: () => api.get('/settings/sidebar-navigation'),
  setSidebarNavigation: (links) => api.put('/settings/sidebar-navigation', { links })
};

export const accountRequestService = {
  create: (data) => api.post('/account-requests', data),
  list: (params) => api.get('/account-requests', { params }),
  updateStatus: (id, data) => api.put(`/account-requests/${id}`, data),
  remove: (id) => api.delete(`/account-requests/${id}`)
};

export const notificationService = {
  mine: (params) => api.get('/notifications', { params }),
  // One notification, for reopening it later. Scoped to the signed-in account
  // on the server.
  get: (id) => api.get(`/notifications/${id}`),
  markRead: (id) => api.post(`/notifications/${id}/read`),
  markUnread: (id) => api.post(`/notifications/${id}/unread`),
  markAllRead: () => api.get('/notifications/read-all'),
  // Omit `bookmarked` to flip whatever it currently is.
  bookmark: (id, bookmarked) => api.post(`/notifications/${id}/bookmark`, { bookmarked })
};

export const messageService = {
  inbox: (params) => api.get('/messages/inbox', { params }),
  sent: (params) => api.get('/messages/sent', { params }),
  send: (data) => api.post('/messages', data),
  markRead: (id) => api.post(`/messages/${id}/read`),
  markAllRead: () => api.post('/messages/read-all'),
  remove: (id) => api.delete(`/messages/${id}`)
};

export const educationService = {
  // Educational Categories
  listEducationalCategories: () => api.get('/education/educational-categories'),
  createEducationalCategory: (data) => api.post('/education/educational-categories', data),
  updateEducationalCategory: (id, data) => api.put(`/education/educational-categories/${id}`, data),
  deleteEducationalCategory: (id) => api.delete(`/education/educational-categories/${id}`),

  // Secondary Classes
  listSecondaryClasses: (params) => api.get('/education/secondary-classes', { params }),
  createSecondaryClass: (data) => api.post('/education/secondary-classes', data),
  updateSecondaryClass: (id, data) => api.put(`/education/secondary-classes/${id}`, data),
  deleteSecondaryClass: (id) => api.delete(`/education/secondary-classes/${id}`),

  // Academic Combinations
  listAcademicCombinations: (params) => api.get('/education/academic-combinations', { params }),
  createAcademicCombination: (data) => api.post('/education/academic-combinations', data),
  updateAcademicCombination: (id, data) => api.put(`/education/academic-combinations/${id}`, data),
  deleteAcademicCombination: (id) => api.delete(`/education/academic-combinations/${id}`),

  // Vocational Levels
  listVocationalLevels: (params) => api.get('/education/vocational-levels', { params }),
  createVocationalLevel: (data) => api.post('/education/vocational-levels', data),
  updateVocationalLevel: (id, data) => api.put(`/education/vocational-levels/${id}`, data),
  deleteVocationalLevel: (id) => api.delete(`/education/vocational-levels/${id}`),

  // Vocational Programs
  listVocationalPrograms: (params) => api.get('/education/vocational-programs', { params }),
  createVocationalProgram: (data) => api.post('/education/vocational-programs', data),
  updateVocationalProgram: (id, data) => api.put(`/education/vocational-programs/${id}`, data),
  deleteVocationalProgram: (id) => api.delete(`/education/vocational-programs/${id}`),

  // Student Educational Assignment
  getStudentEducation: (userId) => api.get(`/education/students/${userId}/education`),
  setStudentEducation: (userId, data) => api.put(`/education/students/${userId}/education`, data),
  deleteStudentEducation: (userId) => api.delete(`/education/students/${userId}/education`)
};
