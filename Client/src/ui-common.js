const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
const $ = (id) => document.getElementById(id);
const money = (value) => mlFormatKoreanWon(Math.round(value * 10000));
const dates = (m) => {
  const d = new Date(2026, 9 + m, 1);
  return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월";
};
const mlFormatAmount = (value) => Math.round(value).toLocaleString("ko-KR");
const mlFormatMan = (value) => mlFormatKoreanWon(Math.round(value * 10000));
function mlSetFieldError(inputId, errorId, message = "") {
  const input = $(inputId),
    error = $(errorId);
  input.setAttribute("aria-invalid", String(Boolean(message)));
  error.textContent = message;
  error.hidden = !message;
}
function stop() {
  clearInterval(JourneyStore.current.timer);
  JourneyStore.set("timer", null);
  if ($("ml-play"))
    $("ml-play").textContent =
      JourneyStore.current.month >= 120 ? "여정 완료" : "▶ 자동 진행";
  if (typeof GameExperience !== "undefined") GameExperience.syncControls();
}
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("toast").classList.add("hidden"), 3500);
}
let mountedDialogContent = null;
let dialogRevision = 0;
function dialogGuard() {
  const revision = dialogRevision;
  const page = JourneyStore.current.activePage;
  return () =>
    revision === dialogRevision && page === JourneyStore.current.activePage;
}
function showPendingDialog(title, description) {
  show(
    `<h2>${escapeHtml(title)}</h2><div class="dialog-loading" role="status">${mlIcon("refresh")}<p>${escapeHtml(description)}</p></div>`,
    "plan",
  );
  return dialogGuard();
}
function showDialogError(title, message, retry) {
  show(
    `<h2>${escapeHtml(title)}</h2><p id="dialog-request-error" class="dialog-request-error" role="alert"></p><div class="modalactions"><button class="btn" onclick="closeModal()">닫기</button><button id="dialog-request-retry" class="btn primary" type="button">다시 불러오기</button></div>`,
    "plan",
  );
  $("dialog-request-error").textContent = message;
  $("dialog-request-retry").onclick = retry;
}
function restoreDialogContent() {
  if (!mountedDialogContent) return;
  const { node, anchor } = mountedDialogContent;
  mountedDialogContent = null;
  anchor.replaceWith(node);
}
// Move the live controls so drafts, listeners and unique IDs survive each dialog.
function showMountedDialog(title, description, node) {
  restoreDialogContent();
  const anchor = document.createComment("dialog content home");
  node.before(anchor);
  show(
    `<h2>${escapeHtml(title)}</h2><p class="dialog-intro">${escapeHtml(description)}</p><div class="dialog-body"></div>`,
    "workspace",
  );
  mountedDialogContent = { node, anchor };
  $("modal").querySelector(".dialog-body").append(node);
}
function syncDialogHeading() {
  if ($("overlay").classList.contains("hidden")) return;
  const heading = $("modal").querySelector("h2, .news-game h3");
  if (!heading) {
    $("overlay").removeAttribute("aria-labelledby");
    return;
  }
  if (!heading.id) heading.id = "experience-dialog-title";
  heading.tabIndex = -1;
  $("overlay").setAttribute("aria-labelledby", heading.id);
  // Async forms can replace their loading title and remove the focused node.
  if (document.activeElement === document.body)
    heading.focus({ preventScroll: true });
}
function show(html, scene = "default") {
  dialogRevision += 1;
  restoreDialogContent();
  $("overlay").dataset.scene = scene;
  stop();
  if ($("overlay").classList.contains("hidden"))
    JourneyStore.set("focusBefore", document.activeElement);
  $("modal").innerHTML =
    '<button class="close" onclick="closeModal()" aria-label="닫기">' +
    mlIcon("close") +
    "</button>" +
    html;
  $("overlay").classList.remove("hidden");
  if (typeof GameExperience !== "undefined") GameExperience.onModal(scene);
  syncDialogHeading();
  $("modal").scrollTop = 0;
  const heading = $("modal").querySelector("h2");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  } else $("modal").querySelector("button,input")?.focus();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    $("modal")
      .getAnimations()
      .forEach((animation) => animation.cancel());
    $("modal").animate([{ opacity: 0.55 }, { opacity: 1 }], {
      duration: 160,
      easing: "ease-out",
    });
  }
}
function closeModal() {
  dialogRevision += 1;
  restoreDialogContent();
  $("overlay").classList.add("hidden");
  if (typeof GameExperience !== "undefined") GameExperience.onClose();
  if (JourneyStore.current.focusBefore?.isConnected)
    JourneyStore.current.focusBefore.focus();
  else {
    const heading = $(
      "ml-page-" + JourneyStore.current.activePage,
    )?.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
}
function mlShowPage(page) {
  if (!$("overlay").classList.contains("hidden")) closeModal();
  const changed = JourneyStore.current.activePage !== page;
  if (changed) {
    clearTimeout(toast.timer);
    $("toast").classList.add("hidden");
  }
  document.body.classList.toggle("is-playing", page === "dashboard");
  if (page !== "dashboard") stop();
  JourneyStore.set("activePage", page);
  document
    .querySelectorAll(".ml-page")
    .forEach((node) =>
      node.classList.toggle("active", node.id === "ml-page-" + page),
    );
  document.querySelectorAll("#ml-main-nav [data-page]").forEach((node) => {
    const selected = node.dataset.page === page;
    node.classList.toggle("active", selected);
    if (selected) {
      node.setAttribute("aria-current", "page");
      $("ml-mobile-current").textContent =
        node.querySelector(".ml-nav-label").textContent;
    } else node.removeAttribute("aria-current");
  });
  $("ml-mobile-toggle").setAttribute("aria-expanded", "false");
  if (page === "finance") fillFinance();
  if (page === "settings") {
    mlSetWon(
      "ml-setting-saving",
      Math.round(JourneyStore.current.saving * 10000),
    );
    $("ml-setting-rate").value = JourneyStore.current.rate;
  }
  if (typeof GameExperience !== "undefined") GameExperience.onPage(page);
  if (changed) {
    window.scrollTo({ top: 0, behavior: "instant" });
    const title = $("ml-page-" + page).querySelector("h1");
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }
}
function settings() {
  mlShowPage("finance");
}
function compare() {
  mlShowPage("report");
}
function assets() {
  mlShowPage("assets");
}
function journal() {
  show(
    "<h2>나의 선택 기록</h2>" +
      (JourneyStore.current.logs.length
        ? JourneyStore.current.logs
            .map((item) => "<p>" + escapeHtml(item.text) + "</p>")
            .join("")
        : "<p>아직 선택한 이벤트가 없어요. 마을에서 시간을 시작하면 인생의 갈림길을 만나요.</p>"),
  );
}
function welcome() {
  showJourneyStart();
}
