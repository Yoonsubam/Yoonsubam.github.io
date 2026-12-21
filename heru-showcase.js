import { makeAlphaCompositor, sampleAlphaBounds } from "./alpha-video.js";

(() => {
  const showcase = document.querySelector(".heru-showcase");
  const sequence = showcase.querySelector(".heru-showcase__sequence");
  const visual = showcase.querySelector(".heru-showcase__visual");
  const scene = showcase.querySelector(".heru-showcase__scene");
  const cards = [...showcase.querySelectorAll(".heru-showcase__cards li")];
  const links = showcase.querySelector(".heru-showcase__links");
  const masthead = document.querySelector(".masthead");
  const lastStill = scene.querySelector(".heru-showcase__last img");
  const video = scene.querySelector("video");
  const canvas = scene.querySelector("canvas");
  const motion = matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 470px)");
  const wideStage = matchMedia("(min-width: 700px) and (min-aspect-ratio: 7/5) and (min-height: 560px)");
  const mobileSource = { path: video.dataset.mobileSrc, codec: "avc1.64002a", width: 1968, height: 848 };
  const desktopSource = { path: video.dataset.desktopSrc, codec: "avc1.640034", width: 3936, height: 1696 };
  const frameRate = 60;
  const lastFrame = 359;
  const holdDistance = 170;
  const cardsStart = .63;
  const cardDuration = .10;
  // The latest source's horizontal alpha bounds every 15 frames, including the sword.
  const modelLeft = [
    .3172, .3424, .3478, .3554, .3707, .3943, .4218, .4025, .3920, .3798,
    .3418, .3047, .1913, .0947, .0315, .0062, .0162, .0573, .1219, .2063,
    .3044, .3591, .3716, .3520, .3384,
  ];
  const modelRight = [
    .7469, .8322, .9065, .9626, .9918, .9872, .9447, .8648, .7523, .7024,
    .6290, .6318, .6485, .6689, .6607, .6471, .6321, .6108, .5830, .5836,
    .5978, .6120, .6959, .7188, .7421,
  ];
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const segment = (value, start, end) => clamp((value - start) / (end - start));
  const ease = (value) => value * value * (3 - 2 * value);

  let frameRequest = 0;
  let barHeight = 0;
  let staged = false;
  let artworkRequested = false;
  let compositor;
  let source;
  let failed = false;
  let wantedFrame = null;
  let seekingFrame = null;
  let displayedFrame = 0;
  let decodedFrame = null;
  let seekTimeout = 0;

  function scheduleRender() {
    if (!frameRequest) frameRequest = requestAnimationFrame(render);
  }

  function clearSeek() {
    clearTimeout(seekTimeout);
    seekTimeout = 0;
    seekingFrame = null;
  }

  function stopVideo() {
    clearSeek();
    wantedFrame = null;
    decodedFrame = null;
    displayedFrame = 0;
    if (!source) return;
    source = null;
    video.removeAttribute("src");
    video.load();
  }

  function useStills() {
    failed = true;
    showcase.classList.add("has-video-fallback");
    stopVideo();
    scheduleRender();
  }

  function loadSource(candidate) {
    if (!compositor?.supports(candidate) || !video.canPlayType(`video/mp4; codecs=${candidate.codec}`)) {
      if (candidate === desktopSource) loadSource(mobileSource);
      else useStills();
      return;
    }
    clearSeek();
    decodedFrame = null;
    source = candidate;
    video.preload = "metadata";
    video.src = source.path;
    scheduleRender();
  }

  function retryVideo() {
    if (source === desktopSource) loadSource(mobileSource);
    else if (source) useStills();
  }

  function startVideo() {
    compositor ||= makeAlphaCompositor(canvas, video);
    const connection = navigator.connection;
    const constrained = connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType);
    loadSource(staged && !constrained ? desktopSource : mobileSource);
  }

  function showSeekedFrame() {
    if (seekingFrame === null || video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const frame = seekingFrame;
    clearSeek();
    if (wantedFrame === null || Math.abs(frame - wantedFrame) > Math.abs(displayedFrame - wantedFrame)) {
      scheduleRender();
      return;
    }
    try {
      if (!compositor.draw()) {
        retryVideo();
        return;
      }
    } catch {
      retryVideo();
      return;
    }
    decodedFrame = displayedFrame = frame;
    scheduleRender();
  }

  function syncVideo(target) {
    if (decodedFrame === target) {
      displayedFrame = decodedFrame;
      return;
    }
    if (!seekTimeout) seekTimeout = setTimeout(retryVideo, 8000);
    if (seekingFrame !== null || video.readyState < HTMLMediaElement.HAVE_METADATA) return;

    // Seek inside the frame interval. Keep at most one seek in flight.
    seekingFrame = target;
    const sampleTime = (target + .25) / frameRate;
    if (Math.abs(video.currentTime - sampleTime) < .0001) showSeekedFrame();
    else video.currentTime = sampleTime;
  }

  function getScroll() {
    const timeline = staged ? sequence : visual;
    const bounds = timeline.getBoundingClientRect();
    const height = scene.offsetHeight;
    const travel = bounds.height - height;
    const distance = barHeight - bounds.top;
    return { bounds, height, travel, distance };
  }

  function revealArtwork() {
    if (artworkRequested) return;
    for (const image of showcase.querySelectorAll("img")) image.loading = "eager";
    artworkRequested = true;
  }

  function renderCards(progress) {
    if (staged) {
      const current = Math.min(cards.length - 1, Math.floor((progress - cardsStart) / cardDuration));
      for (const [index, card] of cards.entries()) {
        const start = cardsStart + index * cardDuration;
        const arrival = ease(segment(progress, start, start + cardDuration * .52));
        card.style.setProperty("--heru-card-arrival", arrival);
        card.style.setProperty("--heru-card", index === current ? 1 : .63);
        card.style.setProperty("--heru-rise", `${(1 - arrival) * 25}%`);
      }
      const showLink = progress >= cardsStart + 2.5 * cardDuration;
      links.style.setProperty("--heru-link", ease(segment(progress, .88, .93)));
      links.style.setProperty("--heru-link-events", showLink ? "auto" : "none");
      return;
    }

    const center = (barHeight + innerHeight) / 2;
    let active;
    let distance = Infinity;
    for (const card of cards) {
      const bounds = card.getBoundingClientRect();
      if (bounds.bottom <= barHeight || bounds.top >= innerHeight) continue;
      const fromCenter = Math.abs(center - (bounds.top + bounds.bottom) / 2);
      if (fromCenter >= distance) continue;
      active = card;
      distance = fromCenter;
    }
    for (const card of cards) card.style.setProperty("--heru-card", !active || card === active ? 1 : .63);
  }

  function render() {
    frameRequest = 0;
    if (!motion.matches) return;
    const { bounds, height, travel, distance } = getScroll();
    if (!staged) renderCards();
    if (bounds.top <= innerHeight * 1.3 && bounds.bottom > barHeight) {
      revealArtwork();
      if (!source && !failed) startVideo();
    }
    if (bounds.bottom <= barHeight || bounds.top >= innerHeight) return;
    if (staged) renderCards(clamp(distance / travel));

    // Let the scene enter empty, then slide the silhouette in before the front
    // model starts at the pin. Keep the Rivet opening hold after it settles.
    const silhouette = ease(segment(distance, -.68 * height, -.29 * height));
    const arrivalEnd = .17 * height;
    const arrival = ease(segment(distance, 0, arrivalEnd));
    const turnEnd = (staged ? cardsStart - .045 : .94) * travel;
    const turn = segment(distance, arrivalEnd + holdDistance, turnEnd);
    const target = Math.round(turn * lastFrame);
    const lastReady = lastStill.complete && lastStill.naturalWidth > 0;
    const poster = target === 0 || (target === lastFrame && lastReady);
    wantedFrame = poster || failed ? null : target;
    if (target === 0) {
      clearSeek();
      displayedFrame = 0;
      if (source && video.currentTime !== 0) {
        decodedFrame = null;
        video.currentTime = 0;
      }
    } else if (poster) {
      displayedFrame = target;
      if (seekingFrame === null && seekTimeout) clearSeek();
    } else if (source) {
      syncVideo(target);
    }

    const first = failed ? turn < .5 || !lastReady : displayedFrame === 0;
    const last = !first && (failed || (displayedFrame === lastFrame && lastReady));
    const position = failed ? turn : displayedFrame / lastFrame;
    // The sword swings widest in the first and third quarters of the source.
    const modelTravel = position + .09 * Math.sin(2 * Math.PI * position) - .08 * Math.sin(Math.PI * position) ** 2;
    scene.style.setProperty("--heru-silhouette-entry", silhouette);
    scene.style.setProperty("--heru-arrival", arrival);
    scene.style.setProperty("--heru-model-visibility", arrival > 0 ? "visible" : "hidden");
    scene.style.setProperty("--heru-turn", turn);
    scene.style.setProperty("--heru-travel", modelTravel);
    scene.style.setProperty("--heru-position", position);
    const frame = failed ? (first ? 0 : lastFrame) : displayedFrame;
    // Include the largest deviation between measured and interpolated frame bounds.
    const { left, right } = sampleAlphaBounds(frame, modelLeft, modelRight, .012);
    const drift = Math.cos(Math.PI * position);
    scene.style.setProperty("--heru-model-left", left);
    scene.style.setProperty("--heru-model-right", right);
    scene.style.setProperty("--heru-mobile-bias", Math.sign(drift) * drift ** 8);
    scene.style.setProperty("--heru-first", Number(first));
    scene.style.setProperty("--heru-last", Number(last));
    scene.style.setProperty("--heru-frame", Number(!first && !last));
  }

  function measure() {
    barHeight = masthead.getBoundingClientRect().height;
    showcase.style.setProperty("--heru-bar", `${barHeight}px`);
    scheduleRender();
  }

  function configureMotion() {
    const nextStage = motion.matches && wideStage.matches;
    if (staged !== nextStage || !motion.matches) stopVideo();
    staged = nextStage;
    showcase.classList.toggle("is-animated", motion.matches);
    showcase.classList.toggle("is-staged", staged);
    scene.removeAttribute("style");
    links.removeAttribute("style");
    for (const card of cards) card.removeAttribute("style");
    measure();
  }

  links.addEventListener("focusin", (event) => {
    if (!staged || !event.target.matches(":focus-visible")) return;
    const visible = links.getBoundingClientRect();
    if (links.style.getPropertyValue("--heru-link") === "1" && visible.top >= barHeight && visible.bottom <= innerHeight) return;
    const { bounds, travel } = getScroll();
    scrollBy({ top: bounds.top - barHeight + .95 * travel, behavior: "instant" });
  });

  video.addEventListener("loadedmetadata", () => {
    if (!source) return;
    if (video.videoWidth !== source.width || video.videoHeight !== source.height || video.duration < 6) retryVideo();
    else scheduleRender();
  });
  video.addEventListener("seeked", showSeekedFrame);
  video.addEventListener("loadeddata", showSeekedFrame);
  video.addEventListener("error", retryVideo);
  canvas.addEventListener("webglcontextlost", useStills);
  lastStill.addEventListener("load", scheduleRender);
  window.addEventListener("scroll", scheduleRender, { passive: true });
  window.addEventListener("resize", measure);
  window.addEventListener("pageshow", measure);
  motion.addEventListener("change", configureMotion);
  wideStage.addEventListener("change", configureMotion);
  new ResizeObserver(measure).observe(masthead);
  configureMotion();
})();
