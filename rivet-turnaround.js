(() => {
  const rivet = document.querySelector("#rivet-start");
  const lead = rivet.querySelector(".rivet__lead");
  const sequence = rivet.querySelector(".rivet__sequence");
  const scene = rivet.querySelector(".rivet__scene");
  const expressions = [...scene.querySelectorAll(".rivet__expression")];
  const masthead = document.querySelector(".masthead");
  const video = scene.querySelector("video");
  const canvas = scene.querySelector("canvas");
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 470px)");
  const frameRate = 50;
  const lastFrame = 198;
  const turnStart = .31;
  const turnEnd = .68;
  const expressionStart = .716;
  const expressionDuration = .04;
  const sceneStyle = scene.style;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const segment = (value, start, end) => clamp((value - start) / (end - start));
  const ease = (progress) => progress * progress * (3 - 2 * progress);

  let drawFrame;
  let animationRequest = 0;
  let barHeight = 0;
  let showedFrame = 0;
  let seekingFrame = null;
  let failed = false;
  let loading = false;
  let artworkRequested = false;
  let seekTimeout = 0;

  function makeCompositor() {
    // The MP4 holds the RGB render on the left and its grayscale alpha on the right.
    const gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;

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
    gl.uniform1f(gl.getUniformLocation(program, "halfTexel"), .25 / canvas.width);
    gl.viewport(0, 0, canvas.width, canvas.height);

    return () => {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return gl.getError() === gl.NO_ERROR;
    };
  }

  function scheduleRender() {
    if (!animationRequest) animationRequest = window.requestAnimationFrame(render);
  }

  function stopLoading() {
    window.clearTimeout(seekTimeout);
    seekTimeout = 0;
    seekingFrame = null;
    showedFrame = 0;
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

  function showSeekedFrame() {
    if (seekingFrame === null || video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    try {
      if (!drawFrame()) {
        useStills();
        return;
      }
    } catch {
      useStills();
      return;
    }
    showedFrame = seekingFrame;
    seekingFrame = null;
    window.clearTimeout(seekTimeout);
    seekTimeout = 0;
    scheduleRender();
  }

  function syncVideo(targetFrame) {
    if (targetFrame === showedFrame || failed) {
      if (seekingFrame === null) {
        window.clearTimeout(seekTimeout);
        seekTimeout = 0;
      }
      return;
    }
    if (!seekTimeout) seekTimeout = window.setTimeout(useStills, 8000);
    if (seekingFrame !== null || video.readyState < HTMLMediaElement.HAVE_METADATA) return;

    // Finish the active seek before requesting the newest target. Sample within its
    // 20 ms interval so fractional seek rounding cannot select an adjacent frame.
    seekingFrame = targetFrame;
    video.currentTime = targetFrame === 0 ? 0 : (targetFrame + .25) / frameRate;
  }

  function render() {
    animationRequest = 0;
    if (!motion.matches) return;
    const bounds = sequence.getBoundingClientRect();
    if (bounds.bottom <= barHeight || bounds.top >= window.innerHeight) return;
    if (!artworkRequested) {
      // The opening poster starts outside the clipped scene, where native lazy loading
      // can wait until after its entrance has already begun.
      for (const image of scene.querySelectorAll("img")) image.loading = "eager";
      artworkRequested = true;
    }

    const height = scene.offsetHeight;
    const travel = bounds.height - height;
    const distance = barHeight - bounds.top;
    const progress = clamp(distance / travel);
    const silhouette = segment(distance, -lead.offsetHeight - .4 * height, .09 * travel);
    const arrival = ease(segment(progress, .105, .243));
    const turn = segment(progress, turnStart, turnEnd);
    const targetFrame = Math.floor(turn * lastFrame);

    if (progress >= .11 && !loading && !failed) {
      drawFrame ||= makeCompositor();
      if (!drawFrame || !video.canPlayType("video/mp4; codecs=avc1.64002a")) {
        useStills();
      } else {
        loading = true;
        video.preload = "metadata";
        video.src = video.dataset.src;
      }
    }

    syncVideo(targetFrame);
    // Keep the same pose and its associated position on screen while a seek is pending.
    const first = targetFrame === 0 || (!failed && showedFrame === 0) || (failed && turn < .5);
    const position = failed ? turn : first ? 0 : showedFrame / lastFrame;
    sceneStyle.setProperty("--rivet-silhouette", 1 - (1 - silhouette) ** 3);
    sceneStyle.setProperty("--rivet-arrival", arrival);
    sceneStyle.setProperty("--rivet-turn", position);
    sceneStyle.setProperty("--rivet-first", Number(first));
    sceneStyle.setProperty("--rivet-last", Number(!first && failed));
    sceneStyle.setProperty("--rivet-canvas", Number(!first && !failed));

    const atEnd = turn === 1 && (showedFrame === lastFrame || failed);
    for (const [index, expression] of expressions.entries()) {
      const start = expressionStart + index * expressionDuration;
      const opacity = atEnd ? ease(segment(progress, start, start + expressionDuration)) : 0;
      expression.style.setProperty("--face-opacity", opacity);
    }
  }

  function measure() {
    barHeight = masthead.getBoundingClientRect().height;
    rivet.style.setProperty("--rivet-bar", `${barHeight}px`);
    scheduleRender();
  }

  function configureMotion() {
    rivet.classList.toggle("is-animated", motion.matches);
    if (!motion.matches) {
      stopLoading();
      scene.removeAttribute("style");
      for (const expression of expressions) expression.style.removeProperty("--face-opacity");
    }
    measure();
  }

  video.addEventListener("loadedmetadata", scheduleRender);
  video.addEventListener("loadeddata", showSeekedFrame);
  video.addEventListener("seeked", showSeekedFrame);
  video.addEventListener("error", () => {
    if (loading) useStills();
  });
  canvas.addEventListener("webglcontextlost", useStills);
  window.addEventListener("scroll", scheduleRender, { passive: true });
  window.addEventListener("resize", measure);
  window.addEventListener("pageshow", measure);
  motion.addEventListener("change", configureMotion);
  new ResizeObserver(measure).observe(masthead);
  configureMotion();
})();
