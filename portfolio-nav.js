(() => {
  let activeLink;
  let frame = 0;

  function updateCurrentSection() {
    frame = 0;
    const marker = window.innerHeight * 0.34;
    // The static page can replace its navigation nodes during hydration.
    const links = [...document.querySelectorAll(".psdw-nav [data-portfolio-anchor]")];
    const current = links.reverse().find((link) => {
      const section = document.getElementById(link.dataset.portfolioAnchor);
      return section && section.getBoundingClientRect().top <= marker;
    });

    if (current === activeLink) return;

    activeLink?.classList.remove("is-active");
    activeLink?.removeAttribute("aria-current");
    current?.classList.add("is-active");
    current?.setAttribute("aria-current", "location");
    activeLink = current;
  }

  function scheduleUpdate() {
    if (!frame) frame = window.requestAnimationFrame(updateCurrentSection);
  }

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate);
  window.addEventListener("hashchange", scheduleUpdate);
  window.addEventListener("pageshow", scheduleUpdate);
  updateCurrentSection();
})();
