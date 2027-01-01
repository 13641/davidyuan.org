// Home page. While a name in the list is pointed at (or has keyboard focus), what its own page
// opens with shows behind the list, faded. A work's picture or film fills the window. About's
// panel of text shows on the right, and a click makes it solid by opening About. It needs a
// pointer that can hover; without one, and without this script, the page is the plain list.
(() => {
  'use strict';

  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const stillsOnly = matchMedia('(prefers-reduced-motion: reduce)').matches ||
    Boolean(navigator.connection && navigator.connection.saveData);

  // What each work's page opens with, keyed by its folder under projects/.
  //   still  picture, without the -1000.jpg / -2000.jpg ending
  //   at     its object-position, the same as on the work's page
  //   film   plays silently over the still once it is ready; the same file the work's page
  //          opens with, so it is already on its way when the name is clicked
  //   disc   the film is round, on this plain ground (Recompass)
  const FRONTS = {
    'bloombeacon':         { still: 'images/bloombeacon/dog-petting', at: '50% 46%' },
    'mycotrace':           { still: 'images/mycotrace/r0008305', at: '50% 46%' },
    'recompass':           { still: 'images/recompass/still-turn', film: 'media/recompass/turn-play.mp4', disc: '#e9ebe6' },
    'ibm5100-pico':        { still: 'images/ibm5100-pico/open-poster', film: 'media/ibm5100-pico/open-1080.mp4?773749941327500020', at: '50% 50%' },
    'character-in-a-chip': { still: 'images/character-in-a-chip/zynq', at: '50% 52%' },
    'mycelial-rack':       { still: 'images/mycelial-rack/film-poster', film: 'media/mycelial-rack-1080.mp4' },
    'atlas-of-the-unseen': { still: 'images/atlas-of-the-unseen/film-poster', film: 'media/atlas/walk-1080.mp4?228c3901' },
    'cutting-stone':       { still: 'images/cutting-stone/dsc03655', at: '50% 40%' },
  };

  const build = (front) => {
    const layer = document.createElement('div');
    layer.className = 'front';
    let frame = layer;
    if (front.disc) {
      layer.style.background = front.disc;
      frame = layer.appendChild(document.createElement('div'));
      frame.className = 'front-disc';
    }

    // the lighter copy (AVIF) where the browser knows it, as on the works' pages: what is fetched here is there when the page opens
    const picture = frame.appendChild(document.createElement('picture'));
    const lighter = picture.appendChild(document.createElement('source'));
    const still = picture.appendChild(new Image());
    picture.style.display = 'contents';
    still.alt = '';
    still.decoding = 'async';
    if (front.at) still.style.objectPosition = front.at;
    // fetched when its name is pointed at, or before that in a quiet moment (below), one after the other
    let coming = null;
    const fetchStill = (now) => {
      if (now) still.fetchPriority = 'high';
      return coming || (coming = new Promise((done) => {
        const files = (type) => `${front.still}-1000.${type} 1000w, ${front.still}-2000.${type} 2000w`;
        still.onload = still.onerror = done;
        if (!now) still.fetchPriority = 'low';
        still.sizes = lighter.sizes = front.disc ? '50vw' : '100vw';
        lighter.type = 'image/avif'; lighter.srcset = files('avif');
        still.srcset = files('jpg');
        still.src = `${front.still}-2000.jpg`;
      }));
    };

    let film = null;
    let start = 0;
    if (front.film && !stillsOnly) {
      film = frame.appendChild(document.createElement('video'));
      Object.assign(film, { muted: true, loop: true, playsInline: true, preload: 'none', src: front.film });
      film.addEventListener('playing', () => film.classList.add('is-live'));
      // keep rolling while the layer fades out, stop once it has gone
      layer.addEventListener('transitionend', (e) => {
        if (e.target === layer && !layer.classList.contains('is-on')) film.pause();
      });
    }

    const show = (on) => {
      if (on === layer.classList.contains('is-on')) return;
      if (on) fetchStill(true);
      layer.classList.toggle('is-on', on);
      clearTimeout(start);
      // a pointer only passing over a name does not start a download
      if (on && film) start = setTimeout(() => film.play().catch(() => {}), 150);
    };
    return { layer, show, fetchStill };
  };

  const stage = document.createElement('div');
  stage.className = 'fronts';
  stage.setAttribute('aria-hidden', 'true');

  // Keeps what a name shows in step with the pointer and the keyboard, from now on.
  const syncs = [];
  const follow = (sync, ...targets) => {
    for (const target of targets) {
      for (const type of ['pointerenter', 'pointerleave', 'focus', 'blur']) target.addEventListener(type, sync);
    }
    syncs.push(sync);
    sync();
  };

  const stills = [];
  for (const link of document.querySelectorAll('body > header nav a[href^="projects/"]')) {
    const front = FRONTS[link.getAttribute('href').split('/')[1]];
    if (!front) continue;
    const { layer, show, fetchStill } = build(front);
    stage.append(layer);
    stills.push(fetchStill);
    // the same test styles.css uses to step the other names back
    follow(() => show(link.matches(':hover, :focus-visible')), link);
  }
  document.body.prepend(stage);

  // once the page is up and the computer has nothing else to do, the stills come one by one, in the order of the list
  const quiet = window.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 2000 }) : (fn) => setTimeout(fn, 200);
  const nextStill = () => { const fetchStill = stills.shift(); if (fetchStill) quiet(() => fetchStill(false).then(nextStill)); };
  if (!(navigator.connection && navigator.connection.saveData)) {
    if (document.readyState === 'complete') nextStill(); else addEventListener('load', nextStill, { once: true });
  }

  // About has no picture: its page opens with a panel of text on the right. A copy of that
  // panel, read from the page itself, shows faded in the same place. It stays while the pointer
  // is on it, and a click on it does what a click on the name does.
  const ghostOf = async (link) => {
    const reply = await fetch(link.href, { priority: 'low' });
    if (!reply.ok) return;
    const page = new DOMParser().parseFromString(await reply.text(), 'text/html');
    const panel = page.querySelector('body > article');
    if (!panel) return;

    const ghost = document.adoptNode(panel);
    ghost.classList.add('ghost');
    ghost.setAttribute('aria-hidden', 'true');
    // a picture of the text: nothing in it can be focused, selected or followed
    for (const part of ghost.children) part.inert = true;
    ghost.addEventListener('click', () => link.click());
    document.body.append(ghost);

    follow(() => {
      const held = ghost.matches(':hover');
      link.classList.toggle('is-lit', held);   // the name stays lit while the pointer is on its text
      ghost.classList.toggle('is-on', held || link.matches(':hover, :focus-visible'));
    }, link, ghost);
  };
  const about = document.querySelector('body > header nav a[href="about/"]');
  if (about) ghostOf(about).catch(() => {});   // without the copy, About is a plain link

  // a page restored by the Back button comes back as it was left, mid-hover
  addEventListener('pageshow', (e) => { if (e.persisted) syncs.forEach((sync) => sync()); });
})();
