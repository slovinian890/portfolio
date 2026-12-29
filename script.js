// ---------- Smooth in-page nav + active link ----------
const links = document.querySelectorAll('[data-link]');
const navEl = document.getElementById('siteNav');
const mobileMenu = document.getElementById('mobileMenu');
const navToggle = document.getElementById('navToggle');

links.forEach((link) => {
  link.addEventListener('click', (e) => {
    const href = link.getAttribute('href');
    if (!href || !href.startsWith('#')) return;
    const target = document.querySelector(href);
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    closeMobileMenu();
    history.replaceState(null, '', href);
  });
});

function closeMobileMenu() {
  mobileMenu.classList.remove('is-open');
  navToggle.classList.remove('is-open');
  navToggle.setAttribute('aria-expanded', 'false');
}

navToggle.addEventListener('click', () => {
  const open = mobileMenu.classList.toggle('is-open');
  navToggle.classList.toggle('is-open', open);
  navToggle.setAttribute('aria-expanded', String(open));
});

// ---------- Scroll state: nav bg, progress bar, active section ----------
const progressFill = document.getElementById('progressFill');
const sections = document.querySelectorAll('main section[id]');
const navAnchors = document.querySelectorAll('.nav-links a[data-link]');

function onScroll() {
  const scrollY = window.scrollY;
  navEl.classList.toggle('is-scrolled', scrollY > 20);

  const docHeight = document.documentElement.scrollHeight - window.innerHeight;
  const pct = docHeight > 0 ? (scrollY / docHeight) * 100 : 0;
  progressFill.style.width = pct + '%';

  let currentId = sections[0]?.id;
  sections.forEach((section) => {
    const rect = section.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.35) {
      currentId = section.id;
    }
  });
  navAnchors.forEach((a) => {
    a.classList.toggle('is-active', a.getAttribute('href') === `#${currentId}`);
  });
}
document.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// ---------- Reveal on scroll (IntersectionObserver) ----------
const revealEls = document.querySelectorAll('.reveal, .reveal-up, .hero-title');

const io = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in-view');
        entry.target.querySelectorAll('.reveal-line').forEach((el) => el.classList.add('in-view'));
        io.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.15, rootMargin: '0px 0px -60px 0px' }
);
revealEls.forEach((el) => io.observe(el));

// hero title reveals immediately on load, not on scroll
requestAnimationFrame(() => {
  document.querySelector('.hero-title')?.classList.add('in-view');
});

// ---------- Custom cursor ----------
const cursorDot = document.querySelector('.cursor-dot');
const cursorRing = document.querySelector('.cursor-ring');
const isFinePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

if (isFinePointer && cursorDot && cursorRing) {
  let mouseX = window.innerWidth / 2;
  let mouseY = window.innerHeight / 2;
  let ringX = mouseX;
  let ringY = mouseY;

  window.addEventListener('mousemove', (e) => {
    mouseX = e.clientX;
    mouseY = e.clientY;
    cursorDot.style.transform = `translate(${mouseX}px, ${mouseY}px) translate(-50%, -50%)`;
  });

  function animateRing() {
    ringX += (mouseX - ringX) * 0.18;
    ringY += (mouseY - ringY) * 0.18;
    cursorRing.style.transform = `translate(${ringX}px, ${ringY}px) translate(-50%, -50%)`;
    requestAnimationFrame(animateRing);
  }
  animateRing();

  document.querySelectorAll('a, button, .magnetic').forEach((el) => {
    el.addEventListener('mouseenter', () => cursorRing.classList.add('is-active'));
    el.addEventListener('mouseleave', () => cursorRing.classList.remove('is-active'));
  });
}

// ---------- Magnetic buttons ----------
if (isFinePointer) {
  document.querySelectorAll('.magnetic').forEach((el) => {
    el.addEventListener('mousemove', (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left - rect.width / 2;
      const y = e.clientY - rect.top - rect.height / 2;
      el.style.transform = `translate(${x * 0.25}px, ${y * 0.35}px)`;
    });
    el.addEventListener('mouseleave', () => {
      el.style.transform = 'translate(0, 0)';
    });
  });
}

// ---------- Live stats panel ----------
const statsEl = document.getElementById('stats');
const statsUpdated = document.getElementById('statsUpdated');
const heatTip = document.getElementById('heatTip');
const STATS_POLL_MS = 5 * 60 * 1000;
let statsUpdatedAt = null;

function timeAgo(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (minutes < 1) return 'just now';
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (minutes < 60) return format.format(-minutes, 'minute');
  if (minutes < 60 * 24) return format.format(-Math.round(minutes / 60), 'hour');
  return format.format(-Math.round(minutes / 1440), 'day');
}

function showUpdated() {
  if (statsUpdatedAt) statsUpdated.textContent = `Live numbers, updated ${timeAgo(statsUpdatedAt)}`;
}

function fillSplit(root, pairs) {
  root.querySelector('.stat-split').replaceChildren(
    ...pairs.filter(([, value]) => value != null).map(([label, value]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    })
  );
}

function fillCommon(root, { total, profile, latest }) {
  const figure = root.querySelector('[data-field="total"]');
  if (figure && total != null) figure.textContent = total.toLocaleString('en');
  if (profile) root.querySelector('[data-profile]').href = profile;
  const line = root.querySelector('.stat-latest');
  if (!line) return;
  line.hidden = !latest;
  if (!latest) return;
  const link = line.querySelector('[data-latest]');
  link.textContent = latest.name;
  link.href = latest.url;
  line.querySelector('time').dateTime = latest.at;
  line.querySelector('time').textContent = timeAgo(latest.at);
}

const easeOut = (t) => 1 - (1 - t) ** 3;
const linear = (t) => t;

// Rolls a number from what it currently shows to its new value.
function countTo(el, value, duration, { delay = 0, ease = easeOut } = {}) {
  cancelAnimationFrame(el.countFrame);
  const from = Number(el.dataset.shown || 0);
  const show = (n) => { el.dataset.shown = n; el.textContent = n.toLocaleString('en'); };
  if (from === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return show(value);
  const start = performance.now() + delay;
  const step = (now) => {
    const t = Math.min(Math.max((now - start) / duration, 0), 1);
    show(Math.round(from + (value - from) * ease(t)));
    if (t < 1) el.countFrame = requestAnimationFrame(step);
  };
  el.countFrame = requestAnimationFrame(step);
}

// LeetCode ring: segments are each difficulty's share of solved problems.
const solvedRing = (() => {
  const root = document.querySelector('.solved');
  const ring = root.querySelector('.solved-ring');
  const svg = ring.querySelector('svg');
  const figure = ring.querySelector('strong');
  const caption = ring.querySelector('span');
  const buttons = [...root.querySelectorAll('button')];
  const RADIUS = 44;
  const LENGTH = 2 * Math.PI * RADIUS;
  const GAP = 2;
  let solved = null;
  let seen = false;

  const arcs = buttons.map((button) => {
    const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    Object.entries({ cx: 50, cy: 50, r: RADIUS, 'data-level': button.dataset.level, 'stroke-dasharray': `0 ${LENGTH}` })
      .forEach(([name, value]) => arc.setAttribute(name, value));
    svg.append(arc);
    return arc;
  });

  function pick(level) {
    if (!solved || !seen) return;
    ring.classList.toggle('has-pick', Boolean(level));
    [...arcs, ...buttons].forEach((el) => el.classList.toggle('is-picked', el.dataset.level === level));
    caption.textContent = level || 'solved';
    countTo(figure, level ? solved[level] : solved.all, 350);
  }

  function draw() {
    if (!solved || !seen) return;
    let offset = 0;
    arcs.forEach((arc, i) => {
      const share = (solved[arc.dataset.level] / solved.all) * LENGTH || 0;
      arc.setAttribute('stroke-dasharray', `${Math.max(share - GAP, 0)} ${LENGTH}`);
      arc.setAttribute('stroke-dashoffset', -offset);
      offset += share;
      countTo(buttons[i].querySelector('strong'), solved[arc.dataset.level], 1100);
    });
    if (ring.classList.contains('has-pick')) return;
    caption.textContent = 'solved';
    countTo(figure, solved.all, 1100);
  }

  buttons.forEach((button) => {
    const { level } = button.dataset;
    button.addEventListener('pointerenter', () => pick(level));
    button.addEventListener('focus', () => pick(level));
    button.addEventListener('click', () => pick(level));
    button.addEventListener('blur', () => pick(null));
  });
  root.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') pick(null); });

  // Wait until the ring is on screen, so phones see it count up too.
  new IntersectionObserver((entries, observer) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    seen = true;
    draw();
  }, { threshold: 0.4 }).observe(ring);

  return {
    update(next) {
      solved = next;
      svg.setAttribute('aria-label', `${next.all} LeetCode problems solved`);
      draw();
    },
  };
})();

// A wave of light crosses each heatmap once, the first time it is on screen,
// and the numbers beside it count up in step with the wave.
const SWEEP_DELAY_MS = 300;
const SWEEP_COLUMN_MS = 45;
const SWEEP_JITTER_MS = 110;
const heatmapCounts = new Map();
const heatmapObserver = new IntersectionObserver((entries, observer) => {
  entries.forEach(({ isIntersecting, target: map }) => {
    if (!isIntersecting) return;
    observer.unobserve(map);
    map.classList.replace('is-waiting', 'is-sweeping');
    map.dataset.swept = '';
    const duration = Math.ceil(map.children.length / 7) * SWEEP_COLUMN_MS;
    heatmapCounts.get(map).forEach(([el, value]) => countTo(el, value, duration, { delay: SWEEP_DELAY_MS, ease: linear }));
  });
}, { threshold: 0.4 });

function fillHeatmap(root, days, noun, counts = []) {
  const plural = (n) => `${n ? n.toLocaleString('en') : 'No'} ${noun}${n === 1 ? '' : 's'}`;
  const map = root.querySelector('.heatmap');
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const summary = `${plural(total)} in the last 26 weeks`;
  map.setAttribute('aria-label', `Daily activity: ${summary}`);
  const label = root.querySelector('.heatmap-label');
  if (label && total) {
    const number = label.querySelector('span') || document.createElement('span');
    label.replaceChildren(number, summary.slice(summary.indexOf(' ')));
    counts.push([number, total]);
  } else if (label) {
    label.textContent = summary;
  }

  heatmapCounts.set(map, counts);
  if ('swept' in map.dataset) {
    // Later refreshes just show the new data.
    map.classList.remove('is-sweeping');
    counts.forEach(([el, value]) => countTo(el, value, 350));
  } else {
    map.classList.add('is-waiting');
    counts.forEach(([el, value]) => {
      el.textContent = '0';
      el.style.minWidth = `${value.toLocaleString('en').length}ch`; // no reflow while counting
    });
    heatmapObserver.observe(map);
  }

  map.replaceChildren(...days.map((day, i) => {
    const cell = document.createElement('i');
    const date = new Date(day.date).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    cell.dataset.level = day.level;
    const wave = SWEEP_DELAY_MS + Math.floor(i / 7) * SWEEP_COLUMN_MS + Math.random() * SWEEP_JITTER_MS;
    cell.style.setProperty('--wave', `${Math.round(wave)}ms`);
    cell.dataset.tip = `${plural(day.count)}, ${date}`;
    return cell;
  }));
}

const statRenderers = {
  github(root, data) {
    fillCommon(root, { profile: `https://github.com/${data.user}`, latest: data.latest });
    fillHeatmap(root, data.days, 'contribution', [[root.querySelector('[data-field="total"]'), data.total]]);
  },
  leetcode(root, data) {
    fillCommon(root, { profile: `https://leetcode.com/u/${data.user}`, latest: data.latest });
    solvedRing.update(data.solved);
    fillHeatmap(root, data.days, 'submission');
  },
  faceit(root, data) {
    fillCommon(root, { total: data.elo, profile: `https://www.faceit.com/en/players/${encodeURIComponent(data.user)}` });
    fillSplit(root, [['level', data.level], ['K/D', data.kd], ['win rate', data.winRate && `${data.winRate}%`]]);
  },
  revenuecat(root, data) {
    fillSplit(root, data.metrics.map((metric) => {
      const value = Number(metric.value).toLocaleString('en', { maximumFractionDigits: 0 });
      const isMoney = metric.unit && metric.unit !== '#';
      return [metric.name, isMoney ? `${metric.unit}${value}` : value];
    }));
  },
};

async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const stats = await res.json();
    const shown = Object.keys(statRenderers).filter((name) => stats[name]);
    if (!shown.length) return;
    Object.entries(statRenderers).forEach(([name, render]) => {
      const root = statsEl.querySelector(`[data-source="${name}"]`);
      root.hidden = !stats[name];
      if (stats[name]) render(root, stats[name]);
    });
    // Report the oldest source, so the label never claims to be fresher than the data.
    statsUpdatedAt = shown.map((name) => stats[name].updatedAt).sort()[0];
    showUpdated();
    statsEl.classList.add('is-ready');
  } catch {
    // Offline or service down: keep whatever is already on screen.
  }
}

if (statsEl) {
  loadStats();
  setInterval(() => { if (!document.hidden) loadStats(); }, STATS_POLL_MS);
  setInterval(showUpdated, 60 * 1000);

  statsEl.addEventListener('pointerover', (e) => {
    const cell = e.target.closest('.heatmap i');
    heatTip.hidden = !cell;
    if (!cell) return;
    heatTip.textContent = cell.dataset.tip;
    const box = statsEl.getBoundingClientRect();
    const rect = cell.getBoundingClientRect();
    const half = heatTip.offsetWidth / 2;
    const x = rect.left - box.left + rect.width / 2;
    heatTip.style.left = `${Math.min(Math.max(x, half + 8), box.width - half - 8)}px`;
    heatTip.style.top = `${rect.top - box.top}px`;
  });
  statsEl.addEventListener('pointerleave', () => { heatTip.hidden = true; });
}

// ---------- Footer year ----------
const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = new Date().getFullYear();

// ---------- Initial hash scroll ----------
if (location.hash) {
  const target = document.querySelector(location.hash);
  if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
}
