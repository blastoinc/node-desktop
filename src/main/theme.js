const PREFERENCES = ['system','light','dark']

function normalizePreference(value, legacyTheme) {
  if (PREFERENCES.includes(value)) return value
  if (legacyTheme === 'light' || legacyTheme === 'dark') return legacyTheme
  return 'system'
}

function resolveTheme(preference, dark) {
  if (preference === 'light' || preference === 'dark') return preference
  return dark ? 'dark' : 'light'
}

function canvasColor(theme) {
  return theme === 'dark' ? '#141318' : '#F8F7FC'
}

module.exports = {PREFERENCES,normalizePreference,resolveTheme,canvasColor}
