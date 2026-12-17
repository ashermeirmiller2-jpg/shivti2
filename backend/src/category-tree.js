function compareCategories(left, right) {
  return (Number(left.sortOrder) || 0) - (Number(right.sortOrder) || 0)
    || String(left.name || '').localeCompare(String(right.name || ''));
}

function categoryValidationError(message) {
  const error = new Error(message);
  error.code = 'invalid_category';
  return error;
}

function getCategoryMap(categories) {
  return new Map(categories.map((category) => [category.id, category]));
}

function getCategoryPath(categories, categoryId) {
  const categoryById = getCategoryMap(categories);
  const path = [];
  const visited = new Set();
  let current = categoryById.get(categoryId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.unshift(current);
    current = current.parentId ? categoryById.get(current.parentId) : null;
  }
  return path;
}

function getDescendantCategoryIds(categories, categoryId) {
  const childrenByParent = new Map();
  for (const category of categories) {
    if (!category.parentId) continue;
    const children = childrenByParent.get(category.parentId) || [];
    children.push(category.id);
    childrenByParent.set(category.parentId, children);
  }
  const descendants = new Set();
  const pending = [categoryId];
  while (pending.length) {
    const current = pending.pop();
    if (descendants.has(current)) continue;
    descendants.add(current);
    pending.push(...(childrenByParent.get(current) || []));
  }
  return descendants;
}

function validateCategoryParent(categories, categoryId, parentId) {
  if (parentId === null || parentId === undefined || parentId === '') return null;
  if (parentId === categoryId) throw categoryValidationError('A category cannot be its own parent');
  if (!getCategoryMap(categories).has(parentId)) throw categoryValidationError('Parent category not found');
  if (categoryId && getDescendantCategoryIds(categories, categoryId).has(parentId)) {
    throw categoryValidationError('A category cannot be moved under one of its descendants');
  }
  return parentId;
}

function categoryPathLabel(categories, categoryId) {
  return getCategoryPath(categories, categoryId).map((category) => category.name).join(' / ');
}

function findCategoryForFolderPath(categories, folderPath = [], explicitCategoryId = null) {
  if (explicitCategoryId) return categories.find((category) => category.id === explicitCategoryId) || null;
  const categoryByFolderId = new Map(
    categories.flatMap((category) => (Array.isArray(category.folderIds) ? category.folderIds : []).map((folderId) => [folderId, category])),
  );
  for (const folder of [...folderPath].reverse()) {
    const category = categoryByFolderId.get(folder?.id);
    if (category) return category;
  }
  return null;
}

function normalizeCategoryCalendarSettings(input, current = {}, defaultTimeZone = 'America/New_York') {
  const date = Object.prototype.hasOwnProperty.call(input, 'calendarDate') ? input.calendarDate : current.calendarDate;
  const time = Object.prototype.hasOwnProperty.call(input, 'calendarTime') ? input.calendarTime : current.calendarTime;
  const timeZone = Object.prototype.hasOwnProperty.call(input, 'timeZone') ? input.timeZone : current.timeZone;
  const calendarDate = date === '' || date === null || date === undefined ? null : String(date);
  if (calendarDate) {
    const dateValue = /^\d{4}-\d{2}-\d{2}$/.test(calendarDate) ? new Date(`${calendarDate}T12:00:00.000Z`) : null;
    if (!dateValue || Number.isNaN(dateValue.getTime()) || dateValue.toISOString().slice(0, 10) !== calendarDate) {
      throw categoryValidationError('Calendar date must use a valid YYYY-MM-DD date');
    }
  }
  const calendarTime = time === '' || time === null || time === undefined ? null : String(time);
  if (calendarTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(calendarTime)) throw categoryValidationError('Calendar time must use HH:MM');
  const calendarTimeZone = timeZone === '' || timeZone === null || timeZone === undefined ? defaultTimeZone : String(timeZone);
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: calendarTimeZone });
  } catch {
    throw categoryValidationError('Time zone must be a valid IANA time zone');
  }
  return { calendarDate, calendarTime, timeZone: calendarTimeZone };
}

function updateCategory(categories, categoryId, patch, defaultTimeZone = 'America/New_York') {
  const category = categories.find((item) => item.id === categoryId);
  if (!category) return null;
  const parentId = Object.prototype.hasOwnProperty.call(patch, 'parentId')
    ? validateCategoryParent(categories, categoryId, patch.parentId)
    : category.parentId || null;
  const calendar = normalizeCategoryCalendarSettings(patch, category, defaultTimeZone);
  Object.assign(category, patch, calendar, { parentId, id: category.id });
  return category;
}

function deleteCategoryAndPromoteChildren(content, categoryId) {
  const category = content.categories.find((item) => item.id === categoryId);
  if (!category) return false;
  content.categories = content.categories
    .filter((item) => item.id !== categoryId)
    .map((item) => item.parentId === categoryId ? { ...item, parentId: category.parentId || null } : item);
  for (const recording of Object.values(content.recordings)) {
    if (recording.categoryId === categoryId) {
      delete recording.categoryId;
      delete recording.category;
    }
  }
  return true;
}

module.exports = {
  categoryPathLabel,
  findCategoryForFolderPath,
  categoryValidationError,
  compareCategories,
  deleteCategoryAndPromoteChildren,
  getCategoryPath,
  getDescendantCategoryIds,
  normalizeCategoryCalendarSettings,
  updateCategory,
  validateCategoryParent,
};
