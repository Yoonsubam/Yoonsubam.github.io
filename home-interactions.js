(() => {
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
