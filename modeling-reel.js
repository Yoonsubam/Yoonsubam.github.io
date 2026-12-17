(() => {
  const cover = document.querySelector(".cover");
  const stage = cover.querySelector(".cover__stage");
  const visual = cover.querySelector(".cover__visual");
  const wordmark = cover.querySelector(".cover__wordmark");
  const glyphs = [...wordmark.querySelectorAll(".cover__letters > span")];
  const pixels = wordmark.querySelector(".cover__pixels");
  const outroWordmark = cover.querySelector(".cover-outro__wordmark");
  const outroText = outroWordmark.querySelector("p");
  const outroPixels = outroWordmark.querySelector("canvas");
  const masthead = document.querySelector(".masthead--opening");
  const video = cover.querySelector("video");
  const videoPoster = video.getAttribute("poster");
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
  // The 29.97 fps reel cuts from the first Blender shot at 1.5015 seconds.
  const frameDuration = 1001 / 30000;
  const lastFrame = 310;
  const framesPer100Pixels = 3;
  const titleIntervals = 24;
  const titleTravel = titleIntervals * 100 / framesPer100Pixels;
  const reelTravel = lastFrame * 100 / framesPer100Pixels;
  const navExitProgress = 0.58;
  const openingCutFrame = 45;
  const posterFadeStart = 0.68;
  const clampProgress = (value) => Math.max(0, Math.min(1, value));

  let scrubbing = false;
  let frameRequest = 0;
  let startedLoading = false;
  let hasFrame = false;
  let requestedFrame = 0;
  let outroTravel = 1;
  let assemblyTravel = 1;
  let navHeight = 0;
  let pixelMask = null;
  let lastTitleProgress = -1;
  let restorationMask = null;
  let lastRestorationProgress = -1;
  let resolution;

  function frameAtDistance(distance, endFrame) {
    return Math.min(endFrame, Math.floor(distance * framesPer100Pixels / 100));
  }

  function titleProgressAtFrame(frame) {
    if (frame === 0) return 0;
    if (frame === titleIntervals) return 1;

    // Put the first and penultimate frames at the start and tail of the visible tile motion.
    const firstReleaseProgress = 0.08;
    const finalFlightProgress = 0.90;
    return firstReleaseProgress + (finalFlightProgress - firstReleaseProgress) * (frame - 1) / (titleIntervals - 2);
  }

  function paintGlyph(context, glyph, bounds) {
    const rect = glyph.getBoundingClientRect();
    const { width, height } = rect;
    const style = getComputedStyle(glyph);
    const path = new Path2D();

    if (style.clipPath.startsWith("polygon(")) {
      // These CSS polygons use percentages and may include an even-odd counter.
      const points = style.clipPath.slice(8, -1).split(",").map(point => point.trim());
      if (points[0] === "evenodd" || points[0] === "nonzero") points.shift();
      points.forEach((point, index) => {
        const [x, y] = point.split(/\s+/).map(parseFloat);
        path[index === 0 ? "moveTo" : "lineTo"](x * width / 100, y * height / 100);
      });
      path.closePath();
    } else {
      const radius = (property, extent) => extent * parseFloat(style.getPropertyValue(property)) / 100;
      path.roundRect(0, 0, width, height, { x: radius("--round-x", width), y: radius("--round-y", height) });
      const counterX = radius("--counter-x", width);
      const counterY = radius("--counter-y", height);
      path.moveTo(width / 2 + counterX, height / 2);
      path.ellipse(width / 2, height / 2, counterX, counterY, 0, 0, 2 * Math.PI);
    }

    context.save();
    context.translate(rect.left - bounds.left, rect.top - bounds.top);
    context.fillStyle = style.backgroundColor;
    context.fill(path, "evenodd");
    context.restore();
  }

  function tileNoise(column, row, channel) {
    const seed = Math.imul(column + 1, 0x9e3779b1) ^ Math.imul(row + 1, 0x85ebca77) ^ Math.imul(channel, 0xc2b2ae3d);
    const mixed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 2 ** 32;
  }

  function sampleTiles(stencil, width, height, size, scale) {
    const source = stencil.canvas;
    const ink = stencil.getImageData(0, 0, source.width, source.height).data;
    const tiles = [];
    for (let y = 0; y < height; y += size) {
      for (let x = 0; x < width; x += size) {
        const tileWidth = Math.min(size, width - x);
        const tileHeight = Math.min(size, height - y);
        let alpha = 0;
        for (let row = y * scale; row < (y + tileHeight) * scale; row += 1) {
          const start = (row * source.width + x * scale) * 4 + 3;
          for (let offset = start; offset < start + tileWidth * scale * 4; offset += 4) {
            alpha += ink[offset];
          }
        }
        if (!alpha) continue;
        tiles.push({
          x, y, width: tileWidth, height: tileHeight,
          solid: tileWidth === size && tileHeight === size && alpha >= (size * scale) ** 2 * 255 * .9,
        });
      }
    }
    return tiles;
  }

  function sizePixelCanvas(canvas, context, source, width, height, size, scale, left) {
    const gutter = size * 3;
    const headroom = visual.clientHeight + size * 4;
    const canvasWidth = width + 2 * gutter;
    const canvasHeight = height + headroom;
    canvas.width = canvasWidth * scale;
    canvas.height = canvasHeight * scale;
    canvas.style.width = `${canvasWidth}px`;
    canvas.style.height = `${canvasHeight}px`;
    canvas.style.left = `${left - gutter}px`;
    canvas.style.top = `${-headroom}px`;
    context.setTransform(scale, 0, 0, scale, gutter * scale, headroom * scale);
    return { context, source, scale, width, height, gutter, headroom, canvasWidth, canvasHeight };
  }

  function buildPixelMask() {
    const bounds = wordmark.getBoundingClientRect();
    const width = Math.ceil(bounds.width);
    const height = Math.ceil(bounds.height);
    const scale = Math.min(2, Math.ceil(window.devicePixelRatio || 1));
    const size = Math.max(5, Math.round(width / 66));
    const source = document.createElement("canvas");
    source.width = width * scale;
    source.height = height * scale;
    const stencil = source.getContext("2d");
    const context = pixels.getContext("2d");
    if (!stencil || !context || !width || !height) return null;

    stencil.scale(scale, scale);
    for (const glyph of glyphs) paintGlyph(stencil, glyph, bounds);
    const tiles = sampleTiles(stencil, width, height, size, scale).map(tile => {
      const { x, y } = tile;
      const column = x / size;
      const row = y / size;
      return {
        ...tile,
        delay: .04 + .25 * y / height + .08 * x / width + .24 * tileNoise(column, row, 1),
        exitProgress: .66 + .27 * tileNoise(column, row, 2),
        drift: size * (tileNoise(column, row, 3) - .5) * 4.5,
        releaseRise: size * (8 + 12 * tileNoise(column, row, 4)),
        square: size * (.66 + .28 * tileNoise(column, row, 5)),
        overshoot: size * (2 + 2 * tileNoise(column, row, 6)),
      };
    });
    const firstRelease = Math.min(...tiles.map(tile => tile.delay));
    const mask = sizePixelCanvas(pixels, context, source, width, height, size, scale, 0);
    return { ...mask, tiles, firstRelease };
  }

  function setPixelState(state) {
    if (wordmark.getAttribute("data-pixels") === state) return;
    if (state === null) wordmark.removeAttribute("data-pixels");
    else wordmark.dataset.pixels = state;
    pixels.hidden = state !== "flying";
  }

  function renderTitle(progress) {
    if (progress === lastTitleProgress) return;
    lastTitleProgress = progress;
    cover.style.setProperty("--title-progress", progress);
    if (progress <= .04 || progress >= 1) {
      setPixelState(progress >= 1 ? "gone" : null);
      return;
    }

    pixelMask ??= buildPixelMask();
    if (!pixelMask) return;
    const { context, source, tiles, firstRelease, scale, width, height, gutter, headroom, canvasWidth, canvasHeight } = pixelMask;
    if (progress <= firstRelease) {
      setPixelState(null);
      return;
    }
    context.clearRect(-gutter, -headroom, canvasWidth, canvasHeight);
    context.drawImage(source, 0, 0, width, height);

    // Release each piece from the same filled area that is cleared in the title.
    const flying = [];
    for (const tile of tiles) {
      const flight = (progress - tile.delay) / (tile.exitProgress - tile.delay);
      if (flight <= 0) continue;
      context.clearRect(tile.x, tile.y, tile.width, tile.height);
      if (flight < 1) flying.push({ tile, flight });
    }

    const viewportTop = -wordmark.getBoundingClientRect().top;
    context.fillStyle = "#fff";
    for (const { tile, flight } of flying) {
      const travel = flight * (1.35 - .35 * flight);
      const x = tile.x + tile.drift * travel;
      // Keep the initial lift local to the glyph, then carry the tile beyond the viewport edge.
      const exitRise = Math.max(0, tile.y - viewportTop + tile.overshoot);
      const releaseRise = Math.min(tile.releaseRise, exitRise);
      const y = tile.y - releaseRise * travel - (exitRise - releaseRise) * flight ** 2;
      const shrink = tile.solid ? clampProgress((flight - .08) / .18) : 0;
      const height = tile.height + (tile.square - tile.height) * shrink;
      const inset = (tile.height - height) / 2;
      // Fade across the full climb, then lose the last trace as the tile crosses the top edge.
      const riseToEdge = Math.max(1, tile.y - viewportTop);
      const climbFade = clampProgress((tile.y - y) / riseToEdge);
      const edgeFade = clampProgress((viewportTop - y - inset) / height);
      context.globalAlpha = (1 - .94 * climbFade) * (1 - edgeFade);
      if (shrink > 0) {
        context.fillRect(x + inset, y + inset, height, height);
      } else {
        context.drawImage(source, tile.x * scale, tile.y * scale, tile.width * scale, tile.height * scale,
          x, y, tile.width, tile.height);
      }
    }
    context.globalAlpha = 1;
    setPixelState("flying");
  }

  function buildRestorationMask() {
    const style = getComputedStyle(outroText);
    const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const source = document.createElement("canvas");
    const stencil = source.getContext("2d");
    const context = outroPixels.getContext("2d");
    const { width: availableWidth, height: lineHeight } = outroWordmark.getBoundingClientRect();
    if (!stencil || !context || !availableWidth || !lineHeight) return null;

    stencil.font = font;
    const text = outroText.textContent;
    const metrics = stencil.measureText(text);
    const width = Math.min(Math.ceil(availableWidth), Math.ceil(metrics.width) + 4);
    const height = Math.ceil(lineHeight);
    const scale = Math.min(2, Math.ceil(window.devicePixelRatio || 1));
    const size = Math.max(3, Math.round(parseFloat(style.fontSize) / 7));
    source.width = width * scale;
    source.height = height * scale;
    stencil.scale(scale, scale);
    stencil.font = font;
    stencil.textAlign = "center";
    stencil.fillStyle = "#fff";
    const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
    stencil.fillText(text, width / 2, (height + ascent - descent) / 2, width - 2);

    const tiles = sampleTiles(stencil, width, height, size, scale).map(tile => {
      const column = tile.x / size;
      const row = tile.y / size;
      return {
        ...tile,
        delay: .72 * tile.x / width + .045 * tileNoise(column, row, 1),
        duration: .19 + .045 * tileNoise(column, row, 2),
        drift: size * (tileNoise(column, row, 3) - .5) * 5,
        square: size * (.66 + .28 * tileNoise(column, row, 5)),
      };
    });
    if (!tiles.length) return null;
    const mask = sizePixelCanvas(outroPixels, context, source, width, height, size, scale, (availableWidth - width) / 2);
    return { ...mask, tiles };
  }

  function renderRestoration(progress) {
    if (progress === lastRestorationProgress) return;
    lastRestorationProgress = progress;
    if (progress <= 0) {
      outroPixels.hidden = true;
      outroWordmark.removeAttribute("data-restoration");
      return;
    }

    restorationMask ??= buildRestorationMask();
    if (!restorationMask) {
      if (progress === 1) outroWordmark.dataset.restoration = "text";
      else outroWordmark.removeAttribute("data-restoration");
      return;
    }

    const { context, source, tiles, scale, gutter, headroom, canvasWidth, canvasHeight } = restorationMask;
    const viewportTop = -outroWordmark.getBoundingClientRect().top;
    context.clearRect(-gutter, -headroom, canvasWidth, canvasHeight);
    context.fillStyle = "#fff";
    for (const tile of tiles) {
      const flight = (progress - tile.delay) / tile.duration;
      if (flight <= 0) continue;
      if (flight >= 1) {
        // The landed fragment keeps the exact letter contour, including counters and edges.
        context.drawImage(source, tile.x * scale, tile.y * scale, tile.width * scale, tile.height * scale,
          tile.x, tile.y, tile.width, tile.height);
        continue;
      }

      const remaining = 1 - flight;
      const x = tile.x + (tile.width - tile.square) / 2 + tile.drift * remaining;
      const start = viewportTop - tile.square * 2;
      const end = tile.y + (tile.height - tile.square) / 2;
      const y = end + (start - end) * remaining ** 1.7;
      context.fillRect(x, y, tile.square, tile.square);
    }
    outroPixels.hidden = false;
  }

  function setVideoCrop(pastOpeningShot) {
    video.classList.toggle("is-past-opening-shot", pastOpeningShot);
  }

  function syncVideo(distance) {
    if (video.readyState < HTMLMediaElement.HAVE_METADATA || !Number.isFinite(video.duration) || video.seeking) return false;

    const frame = frameAtDistance(distance, lastFrame);
    if (frame !== requestedFrame) {
      requestedFrame = frame;
      // Seek inside the presentation interval so rounding cannot select the preceding frame.
      video.currentTime = frame === 0 ? 0 : (frame + 0.5) * frameDuration;
      return false;
    }
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return false;
    setVideoCrop(frame >= openingCutFrame);
    hasFrame = true;
    return frame === lastFrame;
  }

  function render() {
    frameRequest = 0;
    const bounds = cover.getBoundingClientRect();
    const scrolled = Math.max(0, -bounds.top);
    const titleFrame = scrubbing ? frameAtDistance(scrolled, titleIntervals) : 0;
    const titleProgress = titleProgressAtFrame(titleFrame);
    const navExit = clampProgress(titleProgress / navExitProgress);
    // Match the anchor's scroll padding with room for fractional scroll positions.
    const openingBottom = scrubbing ? bounds.bottom : visual.getBoundingClientRect().bottom;
    const navState = openingBottom <= navHeight + 2 ? "site" : navExit === 1 ? "hidden" : "intro";
    masthead.dataset.openingNav = navState;
    masthead.inert = navState === "hidden";
    masthead.style.setProperty("--nav-exit", navExit);
    if (!scrubbing) return;

    const onScreen = bounds.bottom > 0 && bounds.top < window.innerHeight;
    if (!startedLoading && onScreen) {
      startedLoading = true;
      requestedFrame = 0;
      setVideoCrop(false);
      // The cover already has frame zero. Let seeking request the rest as needed.
      video.preload = "metadata";
      video.load();
    }

    const reelDistance = Math.max(0, scrolled - titleTravel);
    const atLastFrame = onScreen && syncVideo(reelDistance);
    const outroDistance = atLastFrame ? reelDistance - reelTravel : 0;
    const outroProgress = clampProgress(outroDistance / outroTravel);

    renderTitle(titleProgress);
    const posterExit = clampProgress((titleProgress - posterFadeStart) / (1 - posterFadeStart));
    const openingFrameReady = requestedFrame === 0 && !video.seeking;
    cover.style.setProperty("--poster-exit", hasFrame && (reelDistance > 0 || openingFrameReady) ? posterExit : 0);
    cover.style.setProperty("--outro-progress", outroProgress);
    renderRestoration(clampProgress((outroDistance - outroTravel) / assemblyTravel));
  }

  function scheduleRender() {
    if (!frameRequest) frameRequest = window.requestAnimationFrame(render);
  }

  function measure() {
    pixelMask = null;
    lastTitleProgress = -1;
    restorationMask = null;
    lastRestorationProgress = -1;
    if (scrubbing) {
      const track = getComputedStyle(cover, "::after");
      const baseTravel = parseFloat(track.height);
      outroTravel = baseTravel * 0.23;
      assemblyTravel = baseTravel * 0.34;
    }
    navHeight = masthead.offsetHeight;
    scheduleRender();
  }

  function watchResolution() {
    resolution?.removeEventListener("change", watchResolution);
    resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    resolution.addEventListener("change", watchResolution);
    measure();
  }

  function configureMotion() {
    const wasScrubbing = scrubbing;
    scrubbing = motion.matches && !video.error;
    video.controls = !scrubbing;
    cover.classList.toggle("is-scrubbing", scrubbing);
    cover.classList.toggle("has-video-error", Boolean(video.error));

    if (scrubbing) {
      video.pause();
      // The separate cover image can fade without the native poster hiding frame zero.
      video.removeAttribute("poster");
      video.setAttribute("aria-describedby", "reel-hint");
    } else {
      setPixelState(null);
      renderRestoration(0);
      video.setAttribute("poster", videoPoster);
      video.removeAttribute("aria-describedby");
      setVideoCrop(false);
      for (const property of ["--title-progress", "--poster-exit", "--outro-progress"]) {
        cover.style.removeProperty(property);
      }
      if (wasScrubbing && !video.error) {
        startedLoading = false;
        hasFrame = false;
        video.preload = "none";
        video.load();
      }
    }
    measure();
  }

  window.addEventListener("scroll", scheduleRender, { passive: true });
  window.addEventListener("resize", measure);
  window.addEventListener("pageshow", measure);
  if ("ResizeObserver" in window) {
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    observer.observe(masthead);
  }
  for (const event of ["loadedmetadata", "loadeddata", "seeked", "canplay"]) {
    video.addEventListener(event, scheduleRender);
  }
  video.addEventListener("timeupdate", () => {
    if (!scrubbing) setVideoCrop(video.currentTime >= openingCutFrame * frameDuration);
  });
  video.addEventListener("error", configureMotion);
  motion.addEventListener("change", configureMotion);
  cover.style.setProperty("--title-travel", `${titleTravel}px`);
  cover.style.setProperty("--reel-travel", `${reelTravel}px`);
  configureMotion();
  watchResolution();
})();
