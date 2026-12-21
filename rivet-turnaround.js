(() => {
  const rivet = document.querySelector("#rivet-start");
  const lead = rivet.querySelector(".rivet__lead");
  const sequence = rivet.querySelector(".rivet__sequence");
  const scene = rivet.querySelector(".rivet__scene");
  const expressions = [...scene.querySelectorAll(".rivet__expression")];
  const callouts = [...scene.querySelectorAll(".rivet__callout")];
  const production = rivet.querySelector(".rivet__production");
  const materials = [...production.querySelectorAll("li")];
  const productionLink = production.querySelector(".rivet__production-link");
  const masthead = document.querySelector(".masthead");
  const model = scene.querySelector(".rivet__model");
  const lastStill = model.querySelector(".rivet__last");
  const video = scene.querySelector("video");
  const canvas = scene.querySelector("canvas");
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 470px)");
  const wideStage = window.matchMedia("(min-width: 700px) and (aspect-ratio > 5/4) and (min-height: 560px)");
  const frameRate = 50;
  const lastFrame = 198;
  const arrivalEnd = .243;
  const holdDistance = 170;
  const turnDuration = .37;
  const expressionGap = .036;
  const calloutDuration = .056;
  const labelDuration = .024;
  const expressionDuration = .0408;
  const expressionPairDuration = calloutDuration + labelDuration + expressionDuration;
  const expressionHold = .084;
  const expressionExit = .22;
  const secondTurnDuration = .43;
  const materialEntryDuration = .078;
  const materialEntryGap = .018;
  const materialHighlightDelay = .022;
  const materialHighlightDuration = .05;
  // Scroll phases after the opening hold, in units of the responsive travel length.
  const turnEnd = arrivalEnd + turnDuration;
  const firstCallout = turnEnd + expressionGap;
  const exitStart = firstCallout + expressions.length * expressionPairDuration + expressionHold;
  const secondTurnStart = exitStart + expressionExit;
  const materialsStart = secondTurnStart + secondTurnDuration;
  const materialEntryStep = materialEntryDuration + materialEntryGap;
  const materialsSettled = materialsStart + (materials.length - 1) * materialEntryStep + materialEntryDuration;
  const materialHighlightsStart = materialsSettled + materialHighlightDelay;
  const sources = [
    { path: video.dataset.largeSrc, codec: "avc1.640034", width: 3600, height: 2400 },
    { path: video.dataset.src, codec: "avc1.640033", width: 2400, height: 1600 },
    { path: video.dataset.fallbackSrc, codec: "avc1.64002a", width: 1800, height: 1200 },
  ];
  const sceneStyle = scene.style;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const segment = (value, start, end) => clamp((value - start) / (end - start));
  const ease = (progress) => progress * progress * (3 - 2 * progress);

  let compositor;
  let sourceIndex = -1;
  let animationRequest = 0;
  let barHeight = 0;
  let travelScale = 0;
  let staged = false;
  let activeMaterial = -1;
  let displayedFrame = 0;
  let decodedFrame = null;
  let seekingFrame = null;
  let wantedFrame = null;
  let failed = false;
  let loading = false;
  let artworkRequested = false;
  let seekTimeout = 0;

  rivet.style.setProperty("--rivet-hold", `${holdDistance}px`);

  function makeCompositor() {
    // The MP4 holds the RGB render on the left and its grayscale alpha on the right.
    const gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const { precision } = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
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
        // Keep compression noise at the two alpha endpoints out of the composite.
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

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const halfTexel = gl.getUniformLocation(program, "halfTexel");
    return {
      supports({ width, height }) {
        return width <= maxTexture && height <= maxTexture && (precision > 0 || width <= 1800);
      },
      draw() {
        gl.uniform1f(halfTexel, .5 / video.videoWidth);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        if (gl.getError() !== gl.NO_ERROR) return false;
        // Unpack texel for texel. The browser scales this layer once to its CSS box.
        const width = video.videoWidth / 2;
        const height = video.videoHeight;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return gl.getError() === gl.NO_ERROR;
      },
    };
  }

  function scheduleRender() {
    if (!animationRequest) animationRequest = window.requestAnimationFrame(render);
  }

  function clearSeek() {
    window.clearTimeout(seekTimeout);
    seekTimeout = 0;
    seekingFrame = null;
  }

  function stopLoading() {
    clearSeek();
    displayedFrame = 0;
    decodedFrame = null;
    wantedFrame = null;
    if (loading) {
      loading = false;
      video.removeAttribute("src");
      video.load();
    }
  }

  function useStills() {
    if (failed) return;
    failed = true;
    rivet.classList.add("has-video-fallback");
    stopLoading();
    scheduleRender();
  }

  function loadNextSource() {
    if (failed) return;
    clearSeek();
    decodedFrame = null;
    while (++sourceIndex < sources.length) {
      const source = sources[sourceIndex];
      if (!compositor.supports(source) || !video.canPlayType(`video/mp4; codecs=${source.codec}`)) continue;
      loading = true;
      video.preload = "metadata";
      video.src = source.path;
      scheduleRender();
      return;
    }
    useStills();
  }

  function startVideo() {
    compositor ||= makeCompositor();
    if (!compositor) {
      useStills();
      return;
    }

    const connection = navigator.connection;
    // Allow for the model growing during the turn while avoiding a desktop
    // download on constrained connections or smaller mobile displays.
    const height = model.getBoundingClientRect().height * window.devicePixelRatio * 1.1;
    const preferred = connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType)
      ? sources.length - 1
      : Math.max(0, sources.findLastIndex((source) => source.height >= height));
    sourceIndex = preferred - 1;
    loadNextSource();
  }

  function showSeekedFrame() {
    if (seekingFrame === null || video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const frame = seekingFrame;
    clearSeek();
    // An in-flight seek may finish after crossing the seam or reversing the scroll.
    // Keep the current frame if that result would move the pose away from the target.
    const frameDistance = (a, b) => {
      const difference = Math.abs(a - b);
      return Math.min(difference, lastFrame + 1 - difference);
    };
    if (wantedFrame === null || frameDistance(frame, wantedFrame) > frameDistance(displayedFrame, wantedFrame)) {
      scheduleRender();
      return;
    }
    try {
      if (!compositor.draw()) {
        loadNextSource();
        return;
      }
    } catch {
      loadNextSource();
      return;
    }
    decodedFrame = frame;
    displayedFrame = frame;
    scheduleRender();
  }

  function syncVideo(targetFrame) {
    if (targetFrame === decodedFrame || failed) return;
    if (!seekTimeout) seekTimeout = window.setTimeout(loadNextSource, 8000);
    if (seekingFrame !== null || video.readyState < HTMLMediaElement.HAVE_METADATA) return;

    // Finish the active seek before requesting the newest target. Sample within its
    // 20 ms interval so fractional seek rounding cannot select an adjacent frame.
    seekingFrame = targetFrame;
    const sampleTime = (targetFrame + .25) / frameRate;
    if (Math.abs(video.currentTime - sampleTime) < .0001) showSeekedFrame();
    else video.currentTime = sampleTime;
  }

  function setActiveMaterial(index) {
    if (index === activeMaterial) return;
    materials[activeMaterial]?.classList.remove("is-active");
    materials[index]?.classList.add("is-active");
    activeMaterial = index;
  }

  function renderStagedMaterials(phase) {
    let active = -1;
    for (const [index, material] of materials.entries()) {
      const start = materialsStart + index * materialEntryStep;
      const progress = segment(phase, start, start + materialEntryDuration);
      material.style.setProperty("--material-enter", ease(progress));
      if (progress > 0) active = index;
    }

    if (phase >= materialHighlightsStart) {
      active = Math.min(materials.length - 1, Math.floor((phase - materialHighlightsStart) / materialHighlightDuration));
    }
    setActiveMaterial(active);
    production.classList.toggle("has-settled-materials", phase >= materialsSettled);
  }

  function renderFlowMaterials() {
    const bottom = window.innerHeight;
    const center = (barHeight + bottom) / 2;
    const entryStart = bottom - (bottom - barHeight) * .04;
    const bounds = materials.map((material) => material.getBoundingClientRect());
    const entryDistance = Math.min(112, bounds[0].height * .8);
    let active = -1;
    let nearest = -1;
    let nearestDistance = Infinity;

    for (const [index, material] of materials.entries()) {
      const { top, bottom: materialBottom } = bounds[index];
      const progress = segment(entryStart - top, 0, entryDistance);
      material.style.setProperty("--material-enter", ease(progress));
      if (progress > 0) active = index;
      if (!progress || materialBottom <= barHeight || top >= bottom) continue;
      const distance = Math.abs((top + materialBottom) / 2 - center);
      if (distance >= nearestDistance) continue;
      nearest = index;
      nearestDistance = distance;
    }
    const settled = bounds.at(-1).top <= entryStart - entryDistance;
    setActiveMaterial(settled ? nearest : active);
  }

  function travelFor(height) {
    return (height - scene.offsetHeight - holdDistance) / travelScale;
  }

  function render() {
    animationRequest = 0;
    if (!motion.matches) return;
    const bounds = sequence.getBoundingClientRect();
    const travel = travelFor(bounds.height);
    const distance = barHeight - bounds.top;
    const phase = (distance - holdDistance) / travel;
    if (staged) renderStagedMaterials(phase);
    else renderFlowMaterials();
    if (bounds.bottom <= barHeight || bounds.top >= window.innerHeight) return;
    if (!artworkRequested) {
      // The poster and production images can start outside the clipped view,
      // where native lazy loading may wait until their entrance has begun.
      for (const image of rivet.querySelectorAll("img")) image.loading = "eager";
      artworkRequested = true;
    }

    const height = scene.offsetHeight;
    const silhouette = segment(distance, -lead.offsetHeight - .4 * height, .09 * travel);
    const arrival = ease(segment(distance, .105 * travel, arrivalEnd * travel));
    const turn = segment(phase, arrivalEnd, turnEnd);
    const leave = segment(phase, exitStart, secondTurnStart);
    const secondTurn = segment(phase, secondTurnStart, materialsStart);
    const targetFrame = secondTurn > 0
      ? Math.min(lastFrame, Math.floor(secondTurn * (lastFrame + 1)))
      : Math.floor(turn * lastFrame);

    if (distance >= .11 * travel && !loading && !failed) startVideo();

    // Keep the same pose and its associated position on screen while a seek is pending.
    const lastReady = lastStill.complete && lastStill.naturalWidth > 0;
    const usePoster = targetFrame === 0 || (targetFrame === lastFrame && lastReady);
    wantedFrame = usePoster || failed ? null : targetFrame;
    if (usePoster) {
      displayedFrame = targetFrame;
      if (seekingFrame === null && seekTimeout) clearSeek();
    } else {
      if (decodedFrame === targetFrame) displayedFrame = decodedFrame;
      syncVideo(targetFrame);
    }
    const first = failed ? turn < .5 : displayedFrame === 0;
    const last = failed ? !first : displayedFrame === lastFrame && lastReady;
    const position = failed || turn === 1 ? turn : displayedFrame / lastFrame;
    sceneStyle.setProperty("--rivet-silhouette", 1 - (1 - silhouette) ** 3);
    sceneStyle.setProperty("--rivet-arrival", arrival);
    sceneStyle.setProperty("--rivet-turn", position);
    sceneStyle.setProperty("--rivet-first", Number(first));
    sceneStyle.setProperty("--rivet-last", Number(last));
    sceneStyle.setProperty("--rivet-canvas", Number(!first && !last));
    sceneStyle.setProperty("--rivet-face-lift", `${-ease(leave) * height}px`);
    sceneStyle.setProperty("--rivet-face-visibility", 1 - ease(segment(leave, .55, 1)));
    sceneStyle.setProperty("--rivet-settle", ease(secondTurn));

    const atEnd = turn === 1 && (lastReady || displayedFrame === lastFrame || failed);
    // Keep each stroke, name, and face on one timeline so scrolling back reverses the order.
    for (const [index, expression] of expressions.entries()) {
      const start = firstCallout + index * expressionPairDuration;
      const elapsed = atEnd ? phase - start : 0;
      const faceStart = calloutDuration + labelDuration;
      callouts[index].style.setProperty("--draw", ease(segment(elapsed, 0, calloutDuration)));
      callouts[index].style.setProperty("--label-reveal", ease(segment(elapsed, calloutDuration, faceStart)));
      expression.style.setProperty("--face-opacity", ease(segment(elapsed, faceStart, expressionPairDuration)));
    }
  }

  function measure() {
    barHeight = masthead.getBoundingClientRect().height;
    rivet.style.setProperty("--rivet-bar", `${barHeight}px`);
    scheduleRender();
  }

  function configureMotion() {
    staged = motion.matches && wideStage.matches;
    travelScale = staged ? materialHighlightsStart + materials.length * materialHighlightDuration : materialsStart + .09;
    rivet.style.setProperty("--rivet-travel-scale", travelScale);
    rivet.classList.toggle("is-animated", motion.matches);
    rivet.classList.toggle("is-staged", staged);
    if (!staged) production.classList.remove("has-settled-materials");
    if (!motion.matches) {
      stopLoading();
      sourceIndex = -1;
      scene.removeAttribute("style");
      for (const expression of expressions) expression.style.removeProperty("--face-opacity");
      for (const callout of callouts) callout.removeAttribute("style");
      for (const material of materials) material.style.removeProperty("--material-enter");
      setActiveMaterial(-1);
    }
    measure();
  }

  productionLink.addEventListener("focus", () => {
    if (!staged || !productionLink.matches(":focus-visible")) return;
    const linkBounds = productionLink.getBoundingClientRect();
    if (production.classList.contains("has-settled-materials") && linkBounds.top >= barHeight && linkBounds.bottom <= window.innerHeight) return;
    const bounds = sequence.getBoundingClientRect();
    const travel = travelFor(bounds.height);
    const revealAt = holdDistance + (materialHighlightsStart + (materials.length - .5) * materialHighlightDuration) * travel;
    window.scrollBy({ top: bounds.top - barHeight + revealAt, behavior: "instant" });
  });

  video.addEventListener("loadedmetadata", () => {
    if (!loading) return;
    const { width, height } = sources[sourceIndex];
    if (video.videoWidth !== width || video.videoHeight !== height) loadNextSource();
    else scheduleRender();
  });
  video.addEventListener("loadeddata", showSeekedFrame);
  video.addEventListener("seeked", showSeekedFrame);
  video.addEventListener("error", () => {
    if (loading) loadNextSource();
  });
  lastStill.addEventListener("load", scheduleRender);
  for (const expression of expressions) {
    expression.addEventListener("load", scheduleRender);
    expression.addEventListener("error", scheduleRender);
  }
  canvas.addEventListener("webglcontextlost", useStills);
  window.addEventListener("scroll", scheduleRender, { passive: true });
  window.addEventListener("resize", measure);
  window.addEventListener("pageshow", measure);
  motion.addEventListener("change", configureMotion);
  wideStage.addEventListener("change", configureMotion);
  new ResizeObserver(measure).observe(masthead);
  configureMotion();
})();
