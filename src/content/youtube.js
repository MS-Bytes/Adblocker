/* AdBlocker — YouTube (isolated world): skips any video ad that still gets through, removes ad slots */
(() => {
  'use strict';
  if (window.__adblockerYTIso) return;
  window.__adblockerYTIso = true;

  const SKIP_BUTTONS = [
    '.ytp-ad-skip-button', '.ytp-ad-skip-button-modern', '.ytp-skip-ad-button',
    '.ytp-ad-skip-button-slot button', '.ytp-ad-skip-button-container button',
    'button[id^="skip-button"]', '.videoAdUiSkipButton',
  ].join(',');
  const AD_SLOTS = [
    'ytd-ad-slot-renderer', 'ytd-in-feed-ad-layout-renderer', 'ytd-promoted-sparkles-web-renderer',
    'ytd-display-ad-renderer', 'ytd-companion-slot-renderer', 'ytd-action-companion-ad-renderer',
    'ytd-player-legacy-desktop-watch-ads-renderer', 'ytd-banner-promo-renderer', '#masthead-ad',
    '#player-ads', 'ytd-promoted-video-renderer', 'ytd-search-pyv-renderer',
  ].join(',');

  let mutedByUs = false;

  function handlePlayer() {
    const player = document.querySelector('#movie_player, .html5-video-player');
    if (!player) return;
    const video = player.querySelector('video');
    const adShowing = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');

    if (adShowing && video) {
      if (!video.muted) { video.muted = true; mutedByUs = true; }
      try { video.playbackRate = 16; } catch (_) {}
      if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.2) {
        try { video.currentTime = video.duration - 0.1; } catch (_) {}
      }
      document.querySelectorAll(SKIP_BUTTONS).forEach((b) => b.click());
    } else if (video && mutedByUs) {
      video.muted = false;
      mutedByUs = false;
      if (video.playbackRate === 16) video.playbackRate = 1;
    }

    // overlay / banner ads inside the player
    player.querySelectorAll('.ytp-ad-overlay-close-button, .ytp-ad-overlay-close-container').forEach((b) => b.click());
  }

  function handleEnforcement() {
    // "Ad blockers are not allowed" dialog
    const msg = document.querySelector('ytd-enforcement-message-view-model');
    if (!msg) return;
    const dialog = msg.closest('tp-yt-paper-dialog, ytd-popup-container') || msg;
    dialog.remove();
    document.querySelectorAll('tp-yt-iron-overlay-backdrop').forEach((b) => b.remove());
    const v = document.querySelector('#movie_player video');
    if (v && v.paused) v.play().catch(() => {});
  }

  function removeSlots() {
    document.querySelectorAll(AD_SLOTS).forEach((el) => {
      const wrapper = el.closest('ytd-rich-item-renderer, ytd-rich-section-renderer');
      (wrapper || el).remove();
    });
  }

  let scheduled = false;
  function tick() {
    scheduled = false;
    handlePlayer();
    handleEnforcement();
    removeSlots();
  }
  const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(tick); } };

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(handlePlayer, 250);
  setInterval(tick, 1000);
  document.addEventListener('yt-navigate-finish', schedule);
})();
