(() => {
  const masthead = document.querySelector(".masthead--works");
  // Keep the same boundary in browsers without CSS sticky-state queries.
  if (getComputedStyle(masthead.parentElement).containerType !== "scroll-state") {
    const cover = document.querySelector(".cover");
    const syncMasthead = () => masthead.toggleAttribute("inert", cover.getBoundingClientRect().bottom >= 0);
    window.addEventListener("scroll", syncMasthead, { passive: true });
    window.addEventListener("resize", syncMasthead);
    window.addEventListener("pageshow", syncMasthead);
    if ("ResizeObserver" in window) new ResizeObserver(syncMasthead).observe(cover);
    syncMasthead();
  }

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
