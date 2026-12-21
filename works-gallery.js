(() => {
  const gallery = document.querySelector("#works-gallery");
  if (!gallery || !gallery.animate || !window.IntersectionObserver || !window.ResizeObserver) return;

  const track = gallery.firstElementChild;
  const originals = track.firstElementChild;
  const images = [...originals.querySelectorAll("img")];
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const pixelsPerSecond = 48;
  let animation;
  let cycleWidth;
  let centers;
  let inView = false;
  let hovered = false;
  let focused = false;
  let paused = false;
  let touchStart;
  let swiped = false;

  function updatePlayback() {
    if (!animation) return;
    if (paused || hovered || focused || !inView) animation.pause();
    else animation.play();
  }

  function togglePause() {
    paused = !paused;
    if (!paused) {
      hovered = false;
      focused = false;
    }
    updatePlayback();
  }

  function measureCycle() {
    const group = originals.getBoundingClientRect();
    cycleWidth = group.width;
    centers = images.map((image) => {
      const box = image.getBoundingClientRect();
      return box.left - group.left + box.width / 2;
    });
  }

  function resize() {
    if (!animation) return;
    const progress = animation.currentTime / animation.effect.getTiming().duration;
    measureCycle();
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
      gallery.removeAttribute("aria-describedby");
      gallery.scrollLeft = offset;
      return;
    }

    const offset = gallery.scrollLeft;
    gallery.scrollLeft = 0;
    gallery.classList.add("is-moving");
    gallery.setAttribute("aria-describedby", "works-gallery-instructions");
    measureCycle();
    animation = track.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-50%)" }],
      { duration: 1000 * cycleWidth / pixelsPerSecond, iterations: Infinity }
    );
    animation.currentTime = offset * 1000 / pixelsPerSecond;
    updatePlayback();
  }

  function step(direction) {
    if (!animation) return;
    paused = true;
    updatePlayback();
    const halfViewport = gallery.clientWidth / 2;
    const viewportCenter = (animation.currentTime * pixelsPerSecond / 1000 + halfViewport) % cycleWidth;
    const centerDistance = (index) => {
      const distance = Math.abs(centers[index] - viewportCenter);
      return Math.min(distance, cycleWidth - distance);
    };
    const current = centers.reduce((closest, _, index) =>
      centerDistance(index) < centerDistance(closest) ? index : closest, 0);
    const next = (current + direction + centers.length) % centers.length;
    const target = centers[next] - halfViewport;
    const wrappedTarget = ((target % cycleWidth) + cycleWidth) % cycleWidth;
    animation.currentTime = wrappedTarget * 1000 / pixelsPerSecond;
  }

  gallery.addEventListener("click", (event) => {
    if (!animation || (event.pointerType === "touch" && swiped)) return;
    togglePause();
  });
  gallery.addEventListener("keydown", (event) => {
    if (!animation || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) togglePause();
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    step(event.key === "ArrowRight" ? 1 : -1);
  });
  gallery.addEventListener("focus", () => {
    focused = true;
    updatePlayback();
  });
  gallery.addEventListener("blur", () => {
    focused = false;
    updatePlayback();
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
    swiped = event.touches.length !== 1;
    touchStart = swiped ? undefined : event.touches[0];
  }, { passive: true });
  gallery.addEventListener("touchcancel", () => { touchStart = undefined; }, { passive: true });
  gallery.addEventListener("touchend", (event) => {
    if (!touchStart) return;
    const end = event.changedTouches[0];
    const deltaX = end.clientX - touchStart.clientX;
    const deltaY = end.clientY - touchStart.clientY;
    touchStart = undefined;
    if (Math.abs(deltaX) > Math.max(35, Math.abs(deltaY))) {
      swiped = true;
      step(deltaX < 0 ? 1 : -1);
    }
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
