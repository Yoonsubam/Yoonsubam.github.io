(() => {
  const frame = document.getElementById("rivet-sdf-player");
  if (!frame || !("IntersectionObserver" in window)) return;

  const minimumVisibility = 0.55;
  let visible = false;
  let player;

  function updatePlayback() {
    if (!player) return;

    if (visible && !document.hidden) {
      player.mute();
      player.playVideo();
    } else {
      player.pauseVideo();
    }
  }

  function connectPlayer() {
    new window.YT.Player(frame, {
      events: {
        onReady: ({ target }) => {
          player = target;
          updatePlayback();
        },
      },
    });
  }

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRatio >= minimumVisibility;
    updatePlayback();
  }, { threshold: minimumVisibility });
  observer.observe(frame);
  document.addEventListener("visibilitychange", updatePlayback);

  if (window.YT?.Player) {
    connectPlayer();
  } else {
    const onReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      onReady?.();
      connectPlayer();
    };

    const api = document.createElement("script");
    api.src = "https://www.youtube.com/iframe_api";
    api.async = true;
    document.head.append(api);
  }
})();
