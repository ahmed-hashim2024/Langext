/* LangExt — Netflix page-world bridge.
 * Netflix crashes (error M7375) if <video>.currentTime is set directly,
 * so seeking goes through Netflix's own player API, which is only
 * reachable from the page's main world.
 */
(() => {
  'use strict';
  try { document.documentElement.dataset.langextBridge = '1'; } catch (_) {}

  window.addEventListener('langext-seek', (e) => {
    const ms = Number(e.detail);
    if (!Number.isFinite(ms) || ms < 0) return;
    try {
      const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
      const ids = vp.getAllPlayerSessionIds();
      const id = ids.find(i => String(i).startsWith('watch')) || ids[ids.length - 1];
      vp.getVideoPlayerBySessionId(id).seek(ms);
    } catch (_) {
      const v = document.querySelector('video');
      if (v) v.currentTime = ms / 1000;
    }
  });
})();
