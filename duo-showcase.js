import { makeAlphaCompositor, sampleAlphaBounds } from "./alpha-video.js";

const showcase = document.querySelector(".duo-showcase");
const sequence = showcase.querySelector(".duo__sequence");
const stage = showcase.querySelector(".duo__stage");
const anchor = showcase.querySelector(".duo__anchor");
const masthead = document.querySelector(".masthead");
const sheets = [...stage.querySelectorAll(".duo__sheet")];
const motion = matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 470px)");
const wide = matchMedia("(min-width: 700px)");
const lastFrame = 359;
const fps = 60;

// Horizontal alpha bounds in the cropped masters, at frames 0, 15, …, 345, 359.
const alphaBounds = [
  {
    left: [.1062, .0542, .0169, .0083, .0265, .0698, .1283, .2027, .2837, .3267, .2979, .1875, .1062, .0585, .0423, .0430, .0499, .0542, .0595, .0681, .0843, .1098, .1481, .1839, .1052],
    right: [.8347, .8998, .9425, .9537, .9537, .9448, .9282, .9276, .9200, .9028, .8826, .8323, .8485, .9170, .9643, .9881, .9878, .9590, .9061, .8350, .7517, .6644, .6862, .7781, .8482],
  },
  {
    left: [.2658, .1959, .1180, .0660, .0460, .0555, .0934, .1492, .1099, .0783, .0291, .0081, .0207, .0632, .1317, .2205, .3216, .3771, .3473, .3192, .3034, .2988, .3079, .3227, .2700],
    right: [.9919, .9765, .9256, .8392, .7219, .6169, .6433, .6728, .6914, .7008, .6970, .6798, .7040, .7714, .8301, .8950, .9389, .9558, .9403, .8933, .8645, .8954, .9312, .9719, .9916],
  },
];
const players = [...stage.querySelectorAll(".duo__character")].map((character, index) => {
  const lastImage = character.querySelector(".duo__last img");
  const finalImage = lastImage ?? character.querySelector(".duo__first img");
  return {
    character,
    finalImage,
    finalFrame: lastImage ? lastFrame : 0,
    width: Number(finalImage.getAttribute("width")),
    height: Number(finalImage.getAttribute("height")),
    video: character.querySelector("video"),
    canvas: character.querySelector("canvas"),
    ...alphaBounds[index],
  };
});

let frameRequest = 0;
let barHeight = 0;
let source;
let seekTimeout = 0;
let pendingFrame = null;
let decodedFrame = null;
let displayedFrame = 0;
let requestedArtwork = false;
let failed = false;

function segment(value, start, end) {
  return Math.max(0, Math.min(1, (value - start) / (end - start)));
}

function ease(value) {
  return value * value * (3 - 2 * value);
}

function scheduleRender() {
  if (!frameRequest) frameRequest = requestAnimationFrame(render);
}

function clearSeek() {
  clearTimeout(seekTimeout);
  seekTimeout = 0;
  pendingFrame = null;
}

function stopSources() {
  clearSeek();
  displayedFrame = 0;
  decodedFrame = null;
  if (!source) return;
  source = null;
  for (const { video } of players) {
    video.removeAttribute("src");
    video.load();
  }
}

function useStills() {
  failed = true;
  stopSources();
  scheduleRender();
}

function retrySources() {
  if (source === "desktop") loadSources("mobile");
  else if (source) useStills();
}

function loadSources(size) {
  const desktop = size === "desktop";
  const codec = desktop ? "avc1.640034" : "avc1.64002a";
  const supported = players.every((player) => {
    player.compositor ||= makeAlphaCompositor(player.canvas, player.video);
    return player.video.canPlayType(`video/mp4; codecs=${codec}`) && player.compositor?.supports({
      width: player.width * (desktop ? 2 : 1),
      height: player.height / (desktop ? 1 : 2),
    });
  });
  if (!supported) {
    if (desktop) loadSources("mobile");
    else useStills();
    return;
  }
  stopSources();
  source = size;
  for (const { video } of players) {
    video.preload = "metadata";
    video.src = `${video.dataset.source}turnaround-${size}.mp4`;
  }
}

function seekTime(frame) {
  return (frame + .25) / fps;
}

function syncFrames(wantedFrame) {
  if (!source || wantedFrame === decodedFrame && pendingFrame === null) return;
  if (!seekTimeout) seekTimeout = setTimeout(retrySources, 8000);
  if (pendingFrame !== null) {
    const time = seekTime(pendingFrame);
    const bothReady = players.every(({ video }) => !video.seeking &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Math.abs(video.currentTime - time) < .0002);
    if (!bothReady) return;

    const frame = pendingFrame;
    clearSeek();
    if (frame === wantedFrame || Math.abs(frame - wantedFrame) < Math.abs(displayedFrame - wantedFrame)) {
      try {
        // Publish a new pair only when both decoders have reached the same source frame.
        if (!players.every(({ compositor }) => compositor.draw())) return retrySources();
      } catch {
        retrySources();
        return;
      }
      decodedFrame = frame;
    }
  }
  if (wantedFrame === decodedFrame || !players.every(({ video }) => video.readyState >= HTMLMediaElement.HAVE_METADATA)) return;
  if (!seekTimeout) seekTimeout = setTimeout(retrySources, 8000);
  pendingFrame = wantedFrame;
  for (const { video } of players) video.currentTime = seekTime(wantedFrame);
  scheduleRender();
}

function renderEntrance(character, progress, timings) {
  for (const [layer, [start, end]] of Object.entries(timings)) {
    character.style.setProperty(`--art-${layer}-entry`, ease(segment(progress, start, end)));
  }
}

function render() {
  frameRequest = 0;
  if (!motion.matches) return;
  const bounds = sequence.getBoundingClientRect();
  if (bounds.bottom <= barHeight || bounds.top > innerHeight * 1.25) return;
  if (!requestedArtwork) {
    for (const image of stage.querySelectorAll("img")) image.loading = "eager";
    requestedArtwork = true;
  }
  if (!source && !failed) {
    const connection = navigator.connection;
    const constrained = connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType);
    loadSources(wide.matches && !constrained ? "desktop" : "mobile");
  }

  const distance = barHeight - bounds.top;
  const arrivalEnd = anchor.offsetTop;
  const travel = sequence.offsetHeight - stage.offsetHeight;
  const turnEnd = arrivalEnd + (travel - arrivalEnd) * .69;
  const entry = segment(distance, 0, arrivalEnd);
  const turn = segment(distance, arrivalEnd + 85, turnEnd);
  const gallery = segment(distance, turnEnd, travel);
  const target = Math.round(turn * lastFrame);
  syncFrames(target);

  const lastReady = players.every(({ finalImage }) => finalImage.complete && finalImage.naturalWidth > 0);
  if (target === 0) displayedFrame = 0;
  else if (target === lastFrame && lastReady) displayedFrame = lastFrame;
  else if (decodedFrame !== null) displayedFrame = decodedFrame;
  const pose = displayedFrame === 0 ? "first" : displayedFrame === lastFrame && lastReady ? "last" : "video";
  stage.dataset.pose = pose;
  stage.style.setProperty("--duo-turn", ease(segment(turn, 0, .72)));
  stage.style.setProperty("--duo-front-low", 1 - ease(segment(gallery, 0, .32)));

  renderEntrance(players[0].character, entry, { back: [0, .25], front: [.21, .55], title: [.53, .68] });
  renderEntrance(players[1].character, entry, { title: [.16, .33], back: [.34, .61], front: [.60, .92] });
  for (const { character, left, right, finalFrame } of players) {
    const poseFrame = pose === "last" ? finalFrame : displayedFrame;
    const bounds = sampleAlphaBounds(poseFrame, left, right, .01);
    character.style.setProperty("--art-min", bounds.left);
    character.style.setProperty("--art-max", bounds.right);
  }
  sheets[0].style.setProperty("--duo-sheet", ease(segment(gallery, .16, .42)));
  sheets[1].style.setProperty("--duo-sheet", ease(segment(gallery, .47, .73)));
}

function measure() {
  barHeight = masthead.offsetHeight;
  showcase.style.setProperty("--duo-bar", `${barHeight}px`);
  scheduleRender();
}

function configureMotion() {
  stopSources();
  showcase.classList.toggle("is-animated", motion.matches);
  delete stage.dataset.pose;
  stage.removeAttribute("style");
  for (const { character } of players) character.removeAttribute("style");
  for (const sheet of sheets) sheet.removeAttribute("style");
  measure();
}

for (const { video, canvas, finalImage, width, height } of players) {
  video.addEventListener("loadedmetadata", () => {
    const factor = source === "desktop" ? 2 : 1;
    if (source && (video.videoWidth !== width * factor ||
      video.videoHeight !== height * factor / 2 || video.duration < 6)) retrySources();
    else scheduleRender();
  });
  for (const event of ["loadeddata", "seeked", "canplay"]) video.addEventListener(event, scheduleRender);
  video.addEventListener("error", retrySources);
  canvas.addEventListener("webglcontextlost", useStills);
  finalImage.addEventListener("load", scheduleRender);
}
window.addEventListener("scroll", scheduleRender, { passive: true });
window.addEventListener("resize", measure);
window.addEventListener("pageshow", measure);
motion.addEventListener("change", configureMotion);
wide.addEventListener("change", configureMotion);
new ResizeObserver(measure).observe(masthead);
configureMotion();
