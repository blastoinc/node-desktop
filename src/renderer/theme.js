(function () {
  var current = document.documentElement.getAttribute('data-theme')
  if (current === 'light' || current === 'dark') return
  var preference = 'system'
  try {
    preference = localStorage.getItem('blasto.theme_preference') || preference
  } catch (err) {}
  if (preference !== 'light' && preference !== 'dark') preference = 'system'
  document.documentElement.setAttribute('data-theme', preference)
})()
