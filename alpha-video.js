export function makeAlphaCompositor(canvas, video) {
  // The H.264 frame carries straight RGB on the left and its matching alpha on the right.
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

export function sampleAlphaBounds(frame, leftEdges, rightEdges, padding) {
  const step = Math.min(leftEdges.length - 2, Math.floor(frame / 15));
  const blend = (frame - step * 15) / (step === leftEdges.length - 2 ? 14 : 15);
  return {
    left: leftEdges[step] + (leftEdges[step + 1] - leftEdges[step]) * blend - padding,
    right: rightEdges[step] + (rightEdges[step + 1] - rightEdges[step]) * blend + padding,
  };
}
