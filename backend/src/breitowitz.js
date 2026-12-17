const { matchesHolidayRecording } = require('./holiday-matching');

const breitowitzProfile = {
  id: 'torahanytime-rabbi-414',
  name: 'Rabbi Yitzchak Breitowitz',
  description: 'Parsha, questions and answers, and the Jewish holidays.',
  biography: 'Rabbi Yitzchak Breitowitz is the Rav of Kehillas Ohr Somayach in Jerusalem.',
  photoUrl: 'https://files.torahanytime.com/flash/speakers/r-yitzchak-breitowitz_photo_5041f0c04f4364ff2876a9ec5d383a6a',
  enabled: true,
  sortOrder: 0,
};
const sections = { parsha: 'Parsha', qa: 'Q&A', holidays: 'Holidays' };
const holidayNames = ['Chanukah', 'Purim', 'Pesach', 'Shavuot', 'Rosh Hashanah', 'Yom Kippur', 'Sukkot', 'Shemini Atzeret & Simchat Torah', 'Tu Bishvat', 'Lag BaOmer', 'Tisha B’Av'];

function classifyBreitowitzLecture(lecture) {
  if (lecture?.has_password || lecture?.is_torahanytime_plus || lecture?.display_active === false) return null;
  const title = String(lecture?.title || '');
  const categoryIds = [lecture?.category, ...(lecture?.categories || []).map((item) => item.id)].map(Number);
  const categories = (lecture?.categories || []).map((item) => item.name || '').join(' ');
  if (/\bq\s*(?:&|and|n)\s*a\b|\bquestions?\s*(?:&|and)\s*answers?\b|\bask the rabbi\b|שאלות\s*ותשובות/i.test(title)) return 'qa';
  if (categoryIds.includes(8) || /\bholidays?\b|מועדים|חגים/i.test(categories) || holidayNames.some((name) => matchesHolidayRecording({ title }, name))) return 'holidays';
  if (categoryIds.includes(23) || /parash?a|parsh[ai]os|פרש[הת]/i.test(categories) || /\bpar(?:a)?sh(?:a[st]?|ah|iyos|ios)\b|פרשת/i.test(title)) return 'parsha';
  return null;
}

function breitowitzFolderPath(lecture, year) {
  const section = classifyBreitowitzLecture(lecture);
  if (!section) return null;
  const root = { id: breitowitzProfile.id, name: breitowitzProfile.name };
  const parent = { id: `breitowitz-${section}`, name: sections[section] };
  const topic = section === 'qa' ? year && String(year)
    : lecture.subcategories?.find((item) => item.name)?.name
      || (section === 'holidays' && holidayNames.find((name) => matchesHolidayRecording({ title: lecture.title }, name)));
  const child = topic ? { id: `breitowitz-${section}-${Buffer.from(String(topic)).toString('base64url')}`, name: String(topic) } : null;
  return [root, parent, ...(child ? [child] : [])];
}

module.exports = { breitowitzProfile, classifyBreitowitzLecture, breitowitzFolderPath, sections };
