// Full-screen image viewer for project galleries.
// Markup: <div data-gallery> <figure class="gallery-item"><img data-full data-srcset alt></figure> ... </div>
// Desktop: images cross-fade, arrow keys or buttons to move, Esc to close.
// Phones/tablets: swipe sideways between images.
document.addEventListener('DOMContentLoaded', () => {
  const figures = [...document.querySelectorAll('[data-gallery] .gallery-item')]
    .filter((fig) => fig.querySelector('img'));
  if (!figures.length) return;

  const desktop = window.matchMedia('(hover: hover) and (min-width: 800px)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const FADE_MS = 200; // matches the transition in lightbox.css

  const images = figures.map((fig) => {
    const img = fig.querySelector('img');
    const light = img.parentNode.querySelector(':scope > source:not([media])');      // lighter copies, offered first here as on the page
    return { src: img.dataset.full || img.src, srcset: img.dataset.srcset || '', alt: img.alt, light: light && light.srcset, type: light && light.type };
  });

  const svg = (d) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${d}"/></svg>`;
  const make = (tag, className, attrs = {}) => {
    const el = document.createElement(tag);
    el.className = className;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };

  // ---- build the viewer once
  const lb = make('div', 'lightbox', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Image viewer', tabindex: '-1' });
  lb.hidden = true;
  const track = make('div', 'lightbox-track');
  const slides = images.map((data) => {
    const slide = make('div', 'lightbox-slide');
    const img = document.createElement('img');
    img.alt = data.alt;
    img.decoding = 'async';
    if (data.light) {
      const pic = make('picture', 'lightbox-pic');
      pic.append(make('source', '', { type: data.type, sizes: '100vw' }), img);
      slide.append(pic);
    } else slide.append(img);
    slide.addEventListener('click', (e) => { if (e.target === slide) close(); });
    track.appendChild(slide);
    return slide;
  });
  const btnClose = make('button', 'lightbox-close', { type: 'button', 'aria-label': 'Close' });
  const btnPrev = make('button', 'lightbox-prev', { type: 'button', 'aria-label': 'Previous image' });
  const btnNext = make('button', 'lightbox-next', { type: 'button', 'aria-label': 'Next image' });
  btnClose.innerHTML = svg('M6 6l12 12M18 6L6 18');
  btnPrev.innerHTML = svg('M15 5l-7 7 7 7');
  btnNext.innerHTML = svg('M9 5l7 7-7 7');
  const pips = make('div', 'lightbox-pips');
  const pipEls = images.map((_, i) => {
    const pip = make('button', 'lightbox-pip', { type: 'button', 'aria-label': `Image ${i + 1} of ${images.length}` });
    pip.addEventListener('click', () => go(i));
    pips.appendChild(pip);
    return pip;
  });
  if (images.length < 2) { btnPrev.hidden = true; btnNext.hidden = true; pips.hidden = true; }
  lb.append(track, btnClose, btnPrev, btnNext, pips);
  document.body.appendChild(lb);

  // ---- state
  let current = 0;
  let isOpen = false;
  let closeTimer = null;
  let returnFocus = null;

  const wrap = (i) => ((i % images.length) + images.length) % images.length;

  // Load the full-size image only when it (or a neighbor) is shown.
  function load(i) {
    const img = slides[i].querySelector('img');
    if (img.getAttribute('src')) return;
    const data = images[i];
    if (data.light) img.previousSibling.srcset = data.light;
    if (data.srcset) { img.sizes = '100vw'; img.srcset = data.srcset; }
    img.src = data.src;
  }

  function setActive(i) {
    current = i;
    slides.forEach((s, k) => {
      s.classList.toggle('is-active', k === i);
      s.setAttribute('aria-hidden', k === i ? 'false' : 'true');
    });
    pipEls.forEach((p, k) => {
      p.classList.toggle('is-current', k === i);
      if (k === i) p.setAttribute('aria-current', 'true'); else p.removeAttribute('aria-current');
    });
    [i, wrap(i + 1), wrap(i - 1)].forEach(load);
  }

  function scrollToCurrent(smooth) {
    if (desktop.matches) return;
    track.scrollTo({ left: current * track.clientWidth, behavior: smooth && !reducedMotion.matches ? 'smooth' : 'auto' });
  }

  function go(i) {
    setActive(wrap(i));
    scrollToCurrent(true);
  }

  function open(i, trigger) {
    clearTimeout(closeTimer);
    if (!isOpen) returnFocus = trigger || document.activeElement;
    isOpen = true;
    lb.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    setActive(wrap(i));
    scrollToCurrent(false);
    requestAnimationFrame(() => lb.classList.add('is-open'));
    lb.focus({ preventScroll: true }); // Tab then reaches the buttons
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    lb.classList.remove('is-open');
    const finish = () => {
      lb.hidden = true;
      document.documentElement.style.overflow = '';
      if (returnFocus && returnFocus.focus) returnFocus.focus({ preventScroll: true });
    };
    if (reducedMotion.matches) finish();
    else closeTimer = setTimeout(finish, FADE_MS);
  }

  // ---- open from the page (mouse or keyboard)
  figures.forEach((fig, i) => {
    fig.tabIndex = 0;
    fig.setAttribute('role', 'button');
    fig.setAttribute('aria-haspopup', 'dialog');
    fig.addEventListener('click', () => open(i, fig));
    fig.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(i, fig); }
    });
  });

  btnClose.addEventListener('click', close);
  btnPrev.addEventListener('click', () => go(current - 1));
  btnNext.addEventListener('click', () => go(current + 1));

  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1); }
    else if (e.key === 'Tab') {
      // keep keyboard focus inside the viewer
      const stops = [btnClose, btnPrev, btnNext, ...pipEls].filter((el) => el.offsetParent !== null);
      const at = stops.indexOf(document.activeElement);
      const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at === stops.length - 1 ? 0 : at + 1);
      e.preventDefault();
      stops[next].focus();
    }
  });

  // ---- swiping (phones/tablets): follow the scroll position
  const settle = () => {
    if (!isOpen || desktop.matches) return;
    const i = Math.round(track.scrollLeft / track.clientWidth);
    if (i !== current) setActive(wrap(i));
  };
  if ('onscrollend' in window) {
    track.addEventListener('scrollend', settle);
  } else {
    let t;
    track.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(settle, 80); }, { passive: true });
  }

  // Keep the right image in view when the window is resized or rotated.
  const realign = () => { if (isOpen) scrollToCurrent(false); };
  window.addEventListener('resize', realign);
  desktop.addEventListener('change', realign);
});
