(() => {
  const gallery = document.querySelector("#works-gallery");
  if (!gallery || !gallery.animate || !window.IntersectionObserver || !window.ResizeObserver) return;

  const rows = [...gallery.children].map((viewport, index) => {
    const track = viewport.firstElementChild;
    const originals = track.firstElementChild;
    return { viewport, track, originals, images: [...originals.querySelectorAll("img")], reversed: index === 1 };
  });
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const pixelsPerSecond = 48;
  const wrap = (offset, width) => ((offset % width) + width) % width;
  // Convert between elapsed cycle distance and the distance translated to the left.
  const cycleOffset = (row, distance) => wrap(row.reversed ? -distance : distance, row.cycleWidth);
  const position = (row) => cycleOffset(row, row.animation.currentTime * pixelsPerSecond / 1000);
  const seek = (row, offset) => {
    row.animation.currentTime = cycleOffset(row, offset) * 1000 / pixelsPerSecond;
  };
  let inView = false;
  let focused = false;
  let paused = false;

  function updatePlayback() {
    for (const { animation } of rows) {
      if (!animation) continue;
      if (paused || focused || !inView) animation.pause();
      else animation.play();
    }
  }

  function togglePause() {
    paused = !paused;
    if (!paused) focused = false;
    updatePlayback();
  }

  function measure(row) {
    const { viewport, track, originals, images } = row;
    const group = originals.getBoundingClientRect();
    row.cycleWidth = group.width;
    row.centers = images.map((image) => {
      const box = image.getBoundingClientRect();
      return box.left - group.left + box.width / 2;
    });

    // At the end of a cycle, one group has passed entirely out of view.
    const groupCount = 1 + Math.ceil(viewport.clientWidth / row.cycleWidth);
    while (track.children.length > groupCount) track.lastElementChild.remove();
    while (track.children.length < groupCount) {
      const copy = originals.cloneNode(true);
      copy.inert = true;
      copy.setAttribute("aria-hidden", "true");
      track.append(copy);
    }
  }

  const keyframes = (row) => [{ transform: "translateX(0)" }, { transform: `translateX(${-row.cycleWidth}px)` }];
  const duration = (row) => 1000 * row.cycleWidth / pixelsPerSecond;

  function resize() {
    for (const row of rows) {
      if (!row.animation) continue;
      const progress = position(row) / row.cycleWidth;
      measure(row);
      row.animation.effect.setKeyframes(keyframes(row));
      row.animation.effect.updateTiming({ duration: duration(row) });
      seek(row, progress * row.cycleWidth);
    }
  }

  function updateMode() {
    if (reducedMotion.matches) {
      const offsets = rows.map((row) => row.animation ? position(row) : row.viewport.scrollLeft);
      gallery.classList.remove("is-moving");
      rows.forEach((row, index) => {
        row.animation?.cancel();
        row.animation = undefined;
        row.viewport.removeAttribute("aria-describedby");
        row.viewport.scrollLeft = offsets[index];
      });
      return;
    }

    const offsets = rows.map(({ viewport, track }) =>
      viewport.scrollLeft || -parseFloat(getComputedStyle(track).paddingInlineStart));
    rows.forEach(({ viewport }) => { viewport.scrollLeft = 0; });
    gallery.classList.add("is-moving");
    rows.forEach((row, index) => {
      row.viewport.setAttribute("aria-describedby", "works-gallery-instructions");
      measure(row);
      row.animation = row.track.animate(keyframes(row), {
        duration: duration(row),
        direction: row.reversed ? "reverse" : "normal",
        iterations: Infinity
      });
      seek(row, offsets[index]);
    });
    updatePlayback();
  }

  function step(row, direction) {
    if (!row.animation) return;
    paused = true;
    updatePlayback();
    const halfViewport = row.viewport.clientWidth / 2;
    const center = wrap(position(row) + halfViewport, row.cycleWidth);
    const centerDistance = (imageCenter) => {
      const distance = Math.abs(imageCenter - center);
      return Math.min(distance, row.cycleWidth - distance);
    };
    const current = row.centers.reduce((closest, imageCenter, index) =>
      centerDistance(imageCenter) < centerDistance(row.centers[closest]) ? index : closest, 0);
    const next = wrap(current + direction, row.centers.length);
    const target = row.centers[next] - halfViewport;
    seek(row, target);
  }

  gallery.addEventListener("focusin", () => {
    focused = true;
    updatePlayback();
  });
  gallery.addEventListener("focusout", (event) => {
    if (gallery.contains(event.relatedTarget)) return;
    focused = false;
    updatePlayback();
  });

  for (const row of rows) {
    const { viewport } = row;
    let touchStart;
    let swiped = false;
    viewport.addEventListener("click", (event) => {
      if (!row.animation || (event.pointerType === "touch" && swiped)) return;
      togglePause();
    });
    viewport.addEventListener("keydown", (event) => {
      if (!row.animation || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) togglePause();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        step(row, event.key === "ArrowRight" ? 1 : -1);
      }
    });
    viewport.addEventListener("touchstart", (event) => {
      swiped = event.touches.length !== 1;
      touchStart = swiped ? undefined : event.touches[0];
    }, { passive: true });
    viewport.addEventListener("touchcancel", () => { touchStart = undefined; }, { passive: true });
    viewport.addEventListener("touchend", (event) => {
      if (!touchStart) return;
      const end = event.changedTouches[0];
      const deltaX = end.clientX - touchStart.clientX;
      const deltaY = end.clientY - touchStart.clientY;
      touchStart = undefined;
      if (Math.abs(deltaX) > Math.max(35, Math.abs(deltaY))) {
        swiped = true;
        step(row, deltaX < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  const prepare = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting) return;
    prepare.disconnect();
    try {
      await Promise.all(rows.flatMap(({ images }) => images.map((image) => {
        image.loading = "eager";
        return image.decode();
      })));
    } catch {
      return;
    }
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
