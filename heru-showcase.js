(() => {
  const showcase = document.querySelector(".heru-showcase");
  const sequence = showcase.querySelector(".heru-showcase__sequence");
  const visual = showcase.querySelector(".heru-showcase__visual");
  const scene = showcase.querySelector(".heru-showcase__scene");
  const cards = [...showcase.querySelectorAll(".heru-showcase__cards li")];
  const link = showcase.querySelector(".heru-showcase__link");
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
  // Center of the visible bounds every 15 source frames, measured after cropping.
  // The final sample is frame 359.
  const mobileCenters = [
    .5447, .5866, .6263, .6611, .6827, .6908, .6834, .6415, .5897,
    .5137, .4703, .4311, .4256, .3824, .3473, .3272, .3239, .3323,
    .3504, .3963, .4548, .4881, .5074, .5163, .5412,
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

  function makeCompositor() {
    // Same side-by-side RGB and alpha convention as the Rivet player.
    const gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const { precision } = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);

    function compile(type, code) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
    }

    const vertex = compile(gl.VERTEX_SHADER, `
      attribute vec2 position;
      varying vec2 uv;
      void main() {
        uv = position * vec2(0.5, -0.5) + 0.5;
        gl_Position = vec4(position, 0.0, 1.0);
      }`);
    const fragment = compile(gl.FRAGMENT_SHADER, `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      uniform sampler2D packedFrame;
      uniform float halfTexel;
      varying vec2 uv;
      void main() {
        float x = clamp(uv.x * 0.5, halfTexel, 0.5 - halfTexel);
        vec3 rgb = texture2D(packedFrame, vec2(x, uv.y)).rgb;
        float mask = texture2D(packedFrame, vec2(x + 0.5, uv.y)).r;
        float alpha = clamp((mask * 255.0 - 2.0) / 251.0, 0.0, 1.0);
        gl_FragColor = vec4(rgb, alpha);
      }`);
    if (!vertex || !fragment) return null;

    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const halfTexel = gl.getUniformLocation(program, "halfTexel");

    return {
      supports({ width, height }) {
        return width <= maxTexture && height <= maxTexture && (precision > 0 || width < 2048);
      },
      draw() {
        gl.uniform1f(halfTexel, .5 / video.videoWidth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        if (gl.getError() !== gl.NO_ERROR) return false;
        const width = video.videoWidth / 2;
        const height = video.videoHeight;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return gl.getError() === gl.NO_ERROR;
      },
    };
  }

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
    compositor ||= makeCompositor();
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
      link.style.setProperty("--heru-link", ease(segment(progress, .88, .93)));
      link.style.setProperty("--heru-link-events", showLink ? "auto" : "none");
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
    if (!staged) {
      const frame = failed ? (first ? 0 : lastFrame) : displayedFrame;
      const step = Math.min(mobileCenters.length - 2, Math.floor(frame / 15));
      const blend = (frame - step * 15) / (step === mobileCenters.length - 2 ? 14 : 15);
      const center = mobileCenters[step] + (mobileCenters[step + 1] - mobileCenters[step]) * blend;
      const drift = Math.cos(Math.PI * position);
      scene.style.setProperty("--heru-mobile-center", center);
      scene.style.setProperty("--heru-mobile-bias", Math.sign(drift) * drift ** 8);
    }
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
    link.removeAttribute("style");
    for (const card of cards) card.removeAttribute("style");
    measure();
  }

  link.addEventListener("focus", () => {
    if (!staged || !link.matches(":focus-visible")) return;
    const visible = link.getBoundingClientRect();
    if (link.style.getPropertyValue("--heru-link") === "1" && visible.top >= barHeight && visible.bottom <= innerHeight) return;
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
