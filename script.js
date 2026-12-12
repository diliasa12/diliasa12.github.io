const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------- Portrait: coarse dither resolving to fine ---------- */

const PEN = [0x24, 0x46, 0xf0];

// Atkinson dither. Dark pixels become ink, light pixels become white, and
// whatever is transparent in the source stays transparent.
// Strongly blue pixels in the source stay blue (the one --pen accent).
function drawDithered(canvas, img, cell) {
  const scale = Math.min(canvas.clientWidth / img.naturalWidth, canvas.clientHeight / img.naturalHeight);
  const w = Math.max(1, Math.round((img.naturalWidth * scale) / cell));
  const h = Math.max(1, Math.round((img.naturalHeight * scale) / cell));
  canvas.width = w;
  canvas.height = h;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const frame = ctx.getImageData(0, 0, w, h); // throws on file://, see init below
  const px = frame.data;

  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
  }

  const spread = [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      if (px[p + 3] < 128) { px[p + 3] = 0; continue; }
      if (px[p + 2] - Math.max(px[p], px[p + 1]) > 60) {
        [px[p], px[p + 1], px[p + 2]] = PEN;
        px[p + 3] = 255;
        continue;
      }
      const light = lum[i] > 128;
      const error = (lum[i] - (light ? 255 : 0)) / 8;
      for (const [dx, dy] of spread) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && nx < w && ny < h) lum[ny * w + nx] += error;
      }
      px[p] = px[p + 1] = px[p + 2] = light ? 255 : 0;
      px[p + 3] = 255;
    }
  }
  ctx.putImageData(frame, 0, 0);
}

async function initPortrait() {
  const portrait = document.querySelector(".portrait");
  const canvas = portrait.querySelector("canvas");
  const photo = new Image();
  const snippets = document.querySelector(".snippets");
  try {
    photo.src = canvas.dataset.photo;
    await photo.decode();
    const steps = reducedMotion ? [2] : [20, 14, 10, 7, 5, 4, 3, 2];
    for (const cell of steps) {
      drawDithered(canvas, photo, cell);
      if (cell !== 2) await wait(110);
    }
  } catch {
    // Pixels can't be read (opened from disk) or the photo is missing: show the pre-dithered image.
    canvas.remove();
    portrait.classList.add("is-plain");
  }
  snippets.classList.add("is-in");
}
initPortrait();

/* ---------- Nav: mark the section in view ---------- */

const navLinks = [...document.querySelectorAll(".nav a")];
const sections = [...document.querySelectorAll("[data-spy]")];

function markCurrent() {
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  const line = innerHeight * 0.4;
  const current = atEnd
    ? sections.at(-1)
    : sections.findLast((s) => s.getBoundingClientRect().top <= line) ?? sections[0];
  for (const link of navLinks) {
    if (link.hash === `#${current.id}`) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
}
let ticking = false;
addEventListener("scroll", () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { markCurrent(); stretchHeader(); ticking = false; });
}, { passive: true });
markCurrent();

/* ---------- Header: pill at the top, full-width bar once scrolled ---------- */

const header = document.querySelector(".top");

function stretchHeader() {
  header.classList.toggle("is-scrolled", scrollY > 24);
}

// The bar starts out exactly as big as the nav (or the Menu button on mobile).
function measurePill() {
  for (const el of header.querySelectorAll(".nav, .menu-button")) {
    if (!el.offsetWidth) continue;
    const x = el.offsetLeft + el.offsetParent.offsetLeft;
    header.style.setProperty("--pill-x", `${x}px`);
    header.style.setProperty("--pill-w", `${el.offsetWidth}px`);
  }
}
const pillObserver = new ResizeObserver(measurePill);
for (const el of [header, ...header.querySelectorAll(".nav, .menu-button")]) pillObserver.observe(el);
measurePill();
stretchHeader();
// Turn transitions on after the first paint so the pill doesn't animate into place on load.
document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => header.classList.add("is-ready"))));

/* ---------- Animated scroll for links inside the page ---------- */

const SCROLL_OFFSET = 24; // sections carry their own top padding, which clears the header
let cancelScroll = () => {};

function scrollToSection(target) {
  cancelScroll();
  const from = scrollY;
  const limit = document.documentElement.scrollHeight - innerHeight;
  const to = Math.max(0, Math.min(limit, target.getBoundingClientRect().top + from - SCROLL_OFFSET));
  // Runs with reduced motion too, only shorter: it's a direct answer to a click.
  const duration = reducedMotion ? 500 : Math.min(1200, 500 + Math.abs(to - from) * 0.25);
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

  let frame;
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    scrollTo(0, from + (to - from) * ease(t));
    if (t < 1) frame = requestAnimationFrame(step);
    else cancelScroll();
  };
  // Any scroll input from the visitor takes over right away.
  const inputs = ["wheel", "touchstart", "keydown"];
  cancelScroll = () => {
    cancelAnimationFrame(frame);
    for (const type of inputs) removeEventListener(type, cancelScroll);
    cancelScroll = () => {};
  };
  for (const type of inputs) addEventListener(type, cancelScroll, { passive: true });
  frame = requestAnimationFrame(step);
}

document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#"]:not(.skip)');
  const target = link && document.querySelector(link.hash);
  if (!target || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  link.closest("dialog")?.close();
  history.pushState(null, "", link.hash);
  target.tabIndex = -1; // keyboard focus continues from the section, not the menu
  target.focus({ preventScroll: true });
  scrollToSection(target);
});

/* ---------- Dialogs: project details and mobile menu ---------- */

for (const button of document.querySelectorAll("[data-open]")) {
  button.addEventListener("click", () => document.getElementById(button.dataset.open).showModal());
}
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-close], .sheet a")) return dialog.close();
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
}

/* ---------- Copy email ---------- */

async function copyText(text, element) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API blocked or unavailable: select the visible address and try the older way.
    const range = document.createRange();
    range.selectNodeContents(element);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return document.execCommand("copy");
  }
}

const status = document.querySelector("[data-copy-status]");
for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.textContent;
  let timer;
  button.addEventListener("click", async () => {
    clearTimeout(timer);
    if (await copyText(button.dataset.copy, button.previousElementSibling)) {
      button.textContent = "Copied";
      button.classList.add("is-done");
      status.textContent = "Email address copied";
    } else {
      button.textContent = "Ctrl + C"; // the address is already selected
      status.textContent = "Couldn’t copy. The address is selected, press Ctrl C.";
    }
    timer = setTimeout(() => {
      button.textContent = label;
      button.classList.remove("is-done");
      status.textContent = "";
    }, 1600);
  });
}
