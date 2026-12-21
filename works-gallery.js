(() => {
  const gallery = document.querySelector("#works-gallery");
  if (!gallery || !gallery.animate || !window.IntersectionObserver || !window.ResizeObserver) return;

  const track = gallery.firstElementChild;
  const originals = track.firstElementChild;
  const images = [...originals.querySelectorAll("img")];
  const controls = gallery.nextElementSibling;
  const [previous, toggle, next] = controls.querySelectorAll("button");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const pixelsPerSecond = 48;
  let animation;
  let cycleWidth;
  let inView = false;
  let hovered = false;
  let paused = false;
  let touchStart;

  function updatePlayback() {
    if (!animation) return;
    if (paused || hovered || !inView) animation.pause();
    else animation.play();
  }

  function setPaused(value) {
    paused = value;
    toggle.textContent = paused ? "자동 재생" : "일시정지";
    updatePlayback();
  }

  function resize() {
    if (!animation) return;
    const progress = animation.currentTime / animation.effect.getTiming().duration;
    cycleWidth = originals.getBoundingClientRect().width;
    const duration = 1000 * cycleWidth / pixelsPerSecond;
    animation.effect.updateTiming({ duration });
    animation.currentTime = progress * duration;
  }

  function updateMode() {
    if (reducedMotion.matches) {
      const offset = animation ? animation.currentTime * pixelsPerSecond / 1000 % cycleWidth : gallery.scrollLeft;
      animation?.cancel();
      animation = undefined;
      gallery.classList.remove("is-moving");
      if (controls.contains(document.activeElement)) gallery.focus({ preventScroll: true });
      controls.hidden = true;
      gallery.scrollLeft = offset;
      return;
    }

    const offset = gallery.scrollLeft;
    gallery.scrollLeft = 0;
    gallery.classList.add("is-moving");
    controls.hidden = false;
    cycleWidth = originals.getBoundingClientRect().width;
    animation = track.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-50%)" }],
      { duration: 1000 * cycleWidth / pixelsPerSecond, iterations: Infinity }
    );
    animation.currentTime = offset * 1000 / pixelsPerSecond;
    updatePlayback();
  }

  function step(direction) {
    if (!animation) return;
    setPaused(true);
    const cycleOffset = animation.currentTime * pixelsPerSecond / 1000 % cycleWidth;
    const stride = cycleWidth / images.length;
    const cardWidth = originals.firstElementChild.getBoundingClientRect().width;
    const centerOffset = (gallery.clientWidth - cardWidth) / 2;
    const current = Math.round((cycleOffset + centerOffset) / stride);
    const target = (current + direction) * stride - centerOffset;
    const wrappedTarget = ((target % cycleWidth) + cycleWidth) % cycleWidth;
    animation.currentTime = wrappedTarget * 1000 / pixelsPerSecond;
  }

  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  toggle.addEventListener("click", () => setPaused(!paused));
  gallery.addEventListener("keydown", (event) => {
    if (!animation || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    step(event.key === "ArrowRight" ? 1 : -1);
  });
  gallery.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse") return;
    hovered = true;
    updatePlayback();
  });
  gallery.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    hovered = false;
    updatePlayback();
  });
  gallery.addEventListener("touchstart", (event) => {
    touchStart = event.touches.length === 1 ? event.touches[0] : undefined;
  }, { passive: true });
  gallery.addEventListener("touchend", (event) => {
    if (!touchStart) return;
    const end = event.changedTouches[0];
    const deltaX = end.clientX - touchStart.clientX;
    const deltaY = end.clientY - touchStart.clientY;
    touchStart = undefined;
    if (Math.abs(deltaX) > Math.max(35, Math.abs(deltaY))) step(deltaX < 0 ? 1 : -1);
  }, { passive: true });

  const prepare = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting) return;
    prepare.disconnect();
    try {
      await Promise.all(images.map((image) => {
        image.loading = "eager";
        return image.decode();
      }));
    } catch {
      return;
    }
    const copy = originals.cloneNode(true);
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    track.append(copy);
    new ResizeObserver(resize).observe(gallery);
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updatePlayback();
    }).observe(gallery);
    reducedMotion.addEventListener("change", updateMode);
    updateMode();
  }, { rootMargin: "350px 0px" });
  prepare.observe(gallery);
})();
