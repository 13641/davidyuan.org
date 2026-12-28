// Silent clips that stand among pictures (IBM5100 pico): video[data-auto] inside .clip.
// Each plays in a loop while it is in view and rests while it is not. The small button in its corner
// (or a click on the clip) pauses it. With reduced motion a clip shows its picture until it is asked to play.
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const PAUSE = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>';
  const PLAY = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M4.5 2.5v11l9-5.5z"/></svg>';
  const clips = [...document.querySelectorAll('.clip video[data-auto]')].map((video) => {
    const box = video.closest('.clip');
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'clip-b';
    box.appendChild(button);
    const c = { video, button, seen: false, held: reduced.matches };
    video.muted = true; video.controls = false;
    const show = () => {
      button.innerHTML = c.held ? PLAY : PAUSE;
      button.setAttribute('aria-label', `${c.held ? 'Play' : 'Pause'}: ${video.getAttribute('aria-label') || 'clip'}`);
      box.classList.toggle('is-held', c.held);
    };
    const flip = () => { c.held = !c.held; show(); sync(c); };
    button.addEventListener('click', (e) => { e.stopPropagation(); flip(); });
    box.addEventListener('click', flip);
    show();
    return c;
  });
  function sync(c) {
    if (c.seen && !c.held && !document.hidden) c.video.play().catch(() => {});
    else c.video.pause();
  }
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      const c = clips.find((k) => k.video === e.target); c.seen = e.isIntersecting; sync(c);
    }), { threshold: 0.2, rootMargin: '0px 0px 8% 0px' });
    clips.forEach((c) => io.observe(c.video));
  } else clips.forEach((c) => { c.seen = true; sync(c); });
  document.addEventListener('visibilitychange', () => clips.forEach(sync));
})();
