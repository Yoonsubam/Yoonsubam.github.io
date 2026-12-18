(() => {
  const characters = [...document.querySelectorAll(".dog :is(.heru, .nefer, .inpu)")].map((section) => ({
    section,
    artwork: section.querySelector(":scope > :is(figure, img)"),
  }));
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
  let frame = 0;

  function render() {
    frame = 0;
    const viewport = window.innerHeight;
    for (const { section, artwork } of characters) {
      const top = artwork.getBoundingClientRect().top;
      const travel = Math.max(0, Math.min(1, (top - .51 * viewport) / (.45 * viewport)));
      section.style.setProperty("--artwork-arrival", travel * travel * (3 - 2 * travel));
    }
  }

  function scheduleRender() {
    if (motion.matches && !frame) frame = window.requestAnimationFrame(render);
  }

  window.addEventListener("scroll", scheduleRender, { passive: true });
  window.addEventListener("resize", scheduleRender);
  window.addEventListener("pageshow", scheduleRender);
  motion.addEventListener("change", scheduleRender);
  scheduleRender();

  const button = document.querySelector(".email-copy");
  const address = button.querySelector(".email-copy__address");
  const status = document.querySelector(".email-copy__status");
  let copying = false;

  button.addEventListener("click", async () => {
    if (copying) return;
    copying = true;
    status.textContent = "";
    try {
      await navigator.clipboard.writeText(address.textContent);
      status.textContent = "이메일 주소를 복사했습니다.";
    } catch {
      status.textContent = "복사할 수 없습니다. 브라우저의 클립보드 권한을 확인해 주세요.";
    } finally {
      copying = false;
    }
  });
})();
