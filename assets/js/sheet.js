// Behaviour shared by every project page:
//   - fits the big hero title to the width of the page
//   - YouTube poster that becomes the player on click; local hero video controls
//   - highlights the current section in the top bar
//   - links numbered dots on a drawing with their legend
//   - fades figures in as they scroll into view
//   - lets endless movement rest while it is out of view
(() => {
  const doc = document.documentElement;
  doc.classList.add('js');
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---- fit titles: size each .fit so it spans its parent's width exactly
  function fit() {
    $$('.fit').forEach((el) => {
      const box = el.parentElement.clientWidth;
      const own = el.getBoundingClientRect().width;
      if (!box || !own || Math.abs(box - own) < 0.75) return;
      el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * (box / own)}px`;
    });
  }
  fit();
  if (document.fonts) {
    if (document.fonts.ready) document.fonts.ready.then(fit);
    document.fonts.addEventListener('loadingdone', fit);
  }
  window.addEventListener('load', fit);
  if ('ResizeObserver' in window) {
    // re-fit when the window changes size or the webfont swaps in
    const ro = new ResizeObserver(() => requestAnimationFrame(fit));
    $$('.fit').forEach((el) => { ro.observe(el); ro.observe(el.parentElement); });
  } else {
    window.addEventListener('resize', fit);
  }

  // ---- YouTube film in the hero, with two views: the front page (photo and title) and the film.
  // The page opens on the front page. "Play film" slides to the film, which plays from 0:00;
  // a small "Front page" button brings the photo and title back, and so does the film ending.
  // Nothing is loaded from YouTube until the film is asked for.
  $$('[data-youtube]').forEach((hero) => {
    const id = hero.dataset.youtube;
    const ORIGIN = 'https://www.youtube-nocookie.com';
    const stage = hero.querySelector('.hero-stage') || hero;
    const playBtn = hero.querySelector('.play');
    const soundBtn = hero.querySelector('[data-sound]');
    const frontBtn = hero.querySelector('[data-front]');
    let frame = null;
    let view = 'front';        // 'film' or 'front'
    let muted = true;
    let state = -1;            // YouTube's player state: 1 playing, 2 paused, 0 ended
    let begun = false;
    let checkStart = false;    // it has just begun: make sure it began at 0:00
    let pausedByScroll = false;
    let askTimer = 0;

    const tell = (message) => { if (frame && frame.contentWindow) frame.contentWindow.postMessage(JSON.stringify(message), ORIGIN); };
    const command = (func, args = []) => tell({ event: 'command', func, args });

    function sync() {
      const film = view === 'film';
      hero.classList.toggle('is-film', film);
      if (soundBtn) soundBtn.hidden = !(film && begun && muted && state !== 0);
      if (frontBtn) frontBtn.hidden = !film;
    }

    function load(withSound) {
      if (frame) return;
      muted = !withSound;
      const params = new URLSearchParams({ autoplay: '1', mute: withSound ? '0' : '1', playsinline: '1', rel: '0', iv_load_policy: '3', enablejsapi: '1' });
      if (/^https?:/.test(location.origin)) params.set('origin', location.origin);
      frame = document.createElement('iframe');
      frame.src = `${ORIGIN}/embed/${id}?${params}`;
      frame.title = hero.dataset.title || 'Video';
      frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.addEventListener('load', () => {
        // ask the player to report what it is doing, until it answers
        let tries = 0;
        askTimer = setInterval(() => {
          tell({ event: 'listening', id: 1, channel: 'widget' });
          command('addEventListener', ['onStateChange']);
          if (++tries > 40) clearInterval(askTimer);
        }, 250);
      });
      stage.insertBefore(frame, stage.firstChild);
    }

    function restart(withSound) {
      command('seekTo', [0, true]);
      if (withSound) { command('unMute'); muted = false; }
      command('playVideo');
    }

    function showFilm({ fromStart = false, withSound = false } = {}) {
      view = 'film';
      pausedByScroll = false;
      if (!frame) load(withSound);
      else if (fromStart || state === 0) restart(withSound);
      else command('playVideo');
      sync();
    }

    function showFront() {
      view = 'front';
      if (frame && state !== 0) command('pauseVideo');
      sync();
    }

    function onState(next) {
      state = next;
      if (next === 1) {
        if (!begun) { begun = true; checkStart = true; }
        if (view === 'front') command('pauseVideo');       // the front page was brought back while it was still loading
      } else if (next === 0) {                             // finished: back to the front page
        if (playBtn) playBtn.querySelector('span').textContent = 'Play again';
        view = 'front';
      }
    }

    window.addEventListener('message', (e) => {
      if (!frame || e.source !== frame.contentWindow || e.origin !== ORIGIN) return;
      let data;
      try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (err) { return; }
      if (!data) return;
      clearInterval(askTimer);
      const info = data.info;
      if (info && typeof info === 'object') {
        if (typeof info.muted === 'boolean') muted = info.muted;      // also follows the player's own volume button
        if (typeof info.playerState === 'number' && info.playerState !== state) onState(info.playerState);
        if (checkStart && typeof info.currentTime === 'number') {
          checkStart = false;
          if (info.currentTime > 2) command('seekTo', [0, true]);     // a signed-in viewer's player may pick up where they left off
        }
      } else if (data.event === 'onStateChange' && typeof info === 'number' && info !== state) {
        onState(info);
      }
      sync();
    });

    if (frontBtn) frontBtn.addEventListener('click', showFront);
    if (playBtn) playBtn.addEventListener('click', () => showFilm({ fromStart: true, withSound: true }));   // pressed by hand: from 0:00, with sound
    if (soundBtn) soundBtn.addEventListener('click', () => { restart(true); sync(); });

    // while silent, the film pauses when scrolled out of view and picks up again when it comes back
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => {
        if (!frame || view !== 'film') return;
        if (!e.isIntersecting && state === 1 && muted) { pausedByScroll = true; command('pauseVideo'); }
        else if (e.isIntersecting && pausedByScroll) { pausedByScroll = false; command('playVideo'); }
      }, { threshold: 0.2 }).observe(stage);
    }

    sync();
  });

  // Films begin once the page itself is up, so that they do not share the line with what a visitor sees first.
  const up = new Promise((go) => {
    if (document.readyState === 'complete') go();
    else { window.addEventListener('load', () => setTimeout(go), { once: true }); setTimeout(go, 8000); }
  });

  // ---- local hero video: plays muted while on screen; buttons for sound and pause
  $$('[data-film]').forEach((wrap) => {
    const video = wrap.querySelector('video');
    if (!video) return;
    const sound = wrap.querySelector('[data-sound]');
    const toggle = wrap.querySelector('[data-toggle]');
    const full = wrap.querySelector('[data-full]');
    const clock = wrap.querySelector('[data-clock]');
    video.controls = false;          // our own buttons take over from the browser's
    const hero = wrap.closest('.hero') || wrap;
    // data-ask: the film waits behind its title photograph until its Play button is pressed, runs once,
    // and gives the photograph back when it ends
    const ask = wrap.hasAttribute('data-ask');
    const start = wrap.querySelector('[data-play]');
    let wanted = !reduced.matches && !ask;   // the viewer wants it running (and has not paused it)
    const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    const sync = () => {
      if (toggle) { toggle.setAttribute('aria-pressed', String(!video.paused)); toggle.querySelector('span').textContent = video.paused ? 'Play' : 'Pause'; }
      if (sound) { sound.setAttribute('aria-pressed', String(!video.muted)); sound.querySelector('span').textContent = video.muted ? 'Sound off' : 'Sound on'; }
    };
    video.addEventListener('play', sync); video.addEventListener('pause', sync); video.addEventListener('volumechange', sync);
    video.addEventListener('timeupdate', () => {
      if (clock) clock.textContent = `${fmt(video.currentTime)} / ${fmt(Math.round(video.duration || 0))}`;
      // the title sits over the opening seconds like a title card, then gets out of the way
      hero.classList.toggle('is-rolling', !video.paused && video.currentTime > 3.5);
    });
    video.addEventListener('pause', () => hero.classList.remove('is-rolling'));
    if (toggle) toggle.addEventListener('click', () => { wanted = video.paused; if (video.paused) video.play().catch(() => {}); else video.pause(); });
    if (sound) sound.addEventListener('click', () => { video.muted = !video.muted; if (!video.muted && video.paused) { wanted = true; video.play().catch(() => {}); } });
    if (full) full.addEventListener('click', () => { (video.requestFullscreen || video.webkitEnterFullscreen || (() => {})).call(video); });
    // a film that lies over the title photograph shows itself once it has a frame to show
    video.addEventListener('playing', () => hero.classList.add('is-live'));
    if (ask && start) {
      const front = () => {            // back to the photograph and its Play button
        const inside = hero.contains(document.activeElement) && document.activeElement !== start;
        wanted = false;
        hero.classList.remove('is-open', 'is-live', 'is-rolling');
        if (inside) start.focus({ preventScroll: true });
      };
      // the film is fetched when somebody reaches for its button, not before
      const fetchIt = () => { if (video.preload === 'none' && !video.readyState) { video.preload = 'auto'; video.load(); } };
      ['pointerenter', 'pointerdown', 'focus'].forEach((type) => start.addEventListener(type, fetchIt, { once: true }));
      start.addEventListener('click', () => {
        wanted = true;
        hero.classList.add('is-open');             // its own controls take the button's place
        if (video.ended || video.currentTime > 0) { try { video.currentTime = 0; } catch (e) { /* not seekable yet */ } }
        video.play().catch(front);
        if (toggle) toggle.focus({ preventScroll: true });
      });
      video.addEventListener('ended', front);
      video.addEventListener('error', front);
    }
    // speed buttons (a time-lapse): each sets how fast the film runs; the line beside them says it in the film's own terms
    const rates = $$('[data-rate]', wrap);
    if (rates.length) {
      const out = wrap.querySelector('[data-rate-out]');
      const per = Number(wrap.dataset.per) || 0;     // hours of the recording that pass in a second at normal speed
      const setRate = (r) => {
        video.defaultPlaybackRate = r; video.playbackRate = r;
        rates.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === r)));
        if (out && per) { const n = per * r; out.textContent = `${Number.isInteger(n) ? n : n.toFixed(1)} hours a second`; }
      };
      rates.forEach((b) => b.addEventListener('click', () => {
        setRate(Number(b.dataset.rate));
        if (video.paused) { wanted = true; video.play().catch(() => {}); }
      }));
      video.addEventListener('loadedmetadata', () => { video.playbackRate = video.defaultPlaybackRate; });   // a browser may reset the speed when it picks its source
      setRate(Number((rates.find((b) => b.getAttribute('aria-pressed') === 'true') || rates[0]).dataset.rate));
    }
    if ('IntersectionObserver' in window) {
      let inView = false;
      new IntersectionObserver(([e]) => {
        inView = e.isIntersecting;
        if (inView) up.then(() => { if (inView && wanted) video.play().catch(() => {}); });
        else video.pause();
      }, { threshold: 0.25 }).observe(video);
    }
    sync();
  });

  // ---- top bar: mark the section being read: the last one whose top has passed the upper third of the window
  const links = $$('.bar-nav a');
  if (links.length) {
    const pairs = links.map((a) => [a, document.getElementById(a.getAttribute('href').slice(1))]).filter((pair) => pair[1]);
    let queued = false; let at;
    const mark = () => {
      queued = false;
      const line = window.innerHeight * 0.34;
      let cur = null;
      pairs.forEach((pair) => { if (pair[1].getBoundingClientRect().top <= line) cur = pair[0]; });
      if (cur === at) return;
      at = cur;
      links.forEach((a) => { if (a === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    };
    const ask = () => { if (!queued) { queued = true; requestAnimationFrame(mark); } };
    window.addEventListener('scroll', ask, { passive: true });
    window.addEventListener('resize', ask);
    mark();
  }

  // ---- numbered dots <-> legend
  $$('[data-keys]').forEach((group) => {
    const set = (k, on) => $$(`[data-k="${k}"]`, group).forEach((el) => el.classList.toggle('is-on', on));
    $$('[data-k]', group).forEach((el) => {
      const k = el.dataset.k;
      el.addEventListener('pointerenter', () => set(k, true));
      el.addEventListener('pointerleave', () => set(k, false));
      el.addEventListener('focus', () => set(k, true));
      el.addEventListener('blur', () => set(k, false));
    });
  });

  // ---- figures fade up as they arrive
  const rises = $$('.rise');
  if (rises.length && 'IntersectionObserver' in window && !reduced.matches) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    rises.forEach((el) => io.observe(el));
  } else {
    rises.forEach((el) => el.classList.add('is-in'));
  }

  // ---- movement without an end (the running strip, two title pictures in turn, the current on the boards) rests while it is out
  // of view: otherwise the browser draws it sixty times a second for as long as the page is open
  const endless = $$('.ticker, .hero--swap, [data-pcb]');
  if (endless.length && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('is-away', !e.isIntersecting)), { rootMargin: '40px 0px' });
    endless.forEach((el) => io.observe(el));
  }
})();
