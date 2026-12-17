const assert = require('node:assert/strict');
const {
  categoryPathLabel,
  deleteCategoryAndPromoteChildren,
  findCategoryForFolderPath,
  getDescendantCategoryIds,
  normalizeCategoryCalendarSettings,
  updateCategory,
  validateCategoryParent,
} = require('./category-tree');

const categories = [
  { id: 'halacha', name: 'Halacha', sortOrder: 0 },
  { id: 'shabbos', name: 'Shabbos', parentId: 'halacha', sortOrder: 0 },
  { id: 'bishul', name: 'Hilchos Bishul', parentId: 'shabbos', sortOrder: 1 },
  { id: 'parsha', name: 'Parsha', sortOrder: 1 },
];

assert.equal(categoryPathLabel(categories, 'bishul'), 'Halacha / Shabbos / Hilchos Bishul');
assert.equal(findCategoryForFolderPath([
  { id: 'parent-category', name: 'Parent', folderIds: ['parent-folder'] },
  { id: 'nested-category', name: 'Nested', folderIds: ['nested-folder'] },
], [{ id: 'parent-folder' }, { id: 'nested-folder' }]).id, 'nested-category');
assert.equal(findCategoryForFolderPath([
  { id: 'parent-category', name: 'Parent', folderIds: ['parent-folder'] },
], [{ id: 'sibling-folder' }]), null);
assert.deepEqual([...getDescendantCategoryIds(categories, 'shabbos')].sort(), ['bishul', 'shabbos']);
assert.throws(() => validateCategoryParent(categories, 'halacha', 'bishul'), /descendants/);
assert.throws(() => validateCategoryParent(categories, 'parsha', 'missing'), /not found/);
assert.equal(validateCategoryParent(categories, 'bishul', ''), null);

const firstSchedule = normalizeCategoryCalendarSettings({
  calendarDate: '2026-10-20',
  calendarTime: '19:30',
  timeZone: 'America/New_York',
});
const secondSchedule = normalizeCategoryCalendarSettings({
  calendarDate: '2026-10-21',
  calendarTime: '20:00',
  timeZone: 'Asia/Jerusalem',
});
const categoryRecords = [
  { id: 'first', name: 'First', ...firstSchedule },
  { id: 'second', name: 'Second', ...secondSchedule },
];
updateCategory(categoryRecords, 'first', { calendarTime: '21:15' }, 'America/New_York');
assert.deepEqual(
  { date: categoryRecords[0].calendarDate, time: categoryRecords[0].calendarTime, zone: categoryRecords[0].timeZone },
  { date: '2026-10-20', time: '21:15', zone: 'America/New_York' },
);
assert.deepEqual(
  { date: categoryRecords[1].calendarDate, time: categoryRecords[1].calendarTime, zone: categoryRecords[1].timeZone },
  { date: '2026-10-21', time: '20:00', zone: 'Asia/Jerusalem' },
);
assert.throws(() => normalizeCategoryCalendarSettings({ calendarDate: '2026-02-30' }), /valid YYYY-MM-DD/);
assert.throws(() => normalizeCategoryCalendarSettings({ calendarTime: '24:00' }), /HH:MM/);
assert.throws(() => normalizeCategoryCalendarSettings({ timeZone: 'not/a-zone' }), /IANA/);

const content = {
  categories: [...categories],
  recordings: { assigned: { categoryId: 'shabbos', category: 'Shabbos' } },
};
assert.equal(deleteCategoryAndPromoteChildren(content, 'shabbos'), true);
assert.equal(content.categories.find((category) => category.id === 'bishul').parentId, 'halacha');
assert.equal(content.recordings.assigned.categoryId, undefined);
assert.equal(deleteCategoryAndPromoteChildren(content, 'missing'), false);
console.log('category hierarchy and per-category calendar tests passed');
