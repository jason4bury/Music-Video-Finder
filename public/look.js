// Sets the light or dark look before the page draws, so it doesn't flash the wrong one.
// "system" (the usual) follows the device's light or dark setting. Saved per browser.
(function () {
  var look = 'system';
  try {
    look = localStorage.getItem('mvf.look') || 'system';
  } catch (e) {
    // storage blocked: keep the usual look
  }
  if (look !== 'light' && look !== 'dark') look = 'system';
  document.documentElement.setAttribute('data-look', look);
})();
