let serverPlanId = null;
let serverPlanBusy = false;
try {
  serverPlanId = localStorage.getItem("money-life-server-plan");
} catch {}
function setPlanBusy(busy) {
  serverPlanBusy = busy;
  $("modal").setAttribute("aria-busy", String(busy));
  for (const button of document.querySelectorAll("[data-plan-action]"))
    button.disabled = busy || button.dataset.paperDisabled === "true";
  if (typeof GameExperience !== "undefined") GameExperience.setBusy(busy);
}
function planRequest(path, options) {
  return apiRequest("plans", path, options);
}
function simulationRequest(path, options) {
  return apiRequest("simulations", path, options);
}
function openJourneyStorage() {
  $("play-details").open = false;
  document.querySelector(".journey-drawer").open = false;
  showMountedDialog(
    "여정 저장·불러오기",
    "현재 조건과 선택 기록을 보관하고, 저장한 여정에서 이어가세요.",
    document.querySelector(".server-tools"),
  );
}
async function saveServerPlanTransaction() {
  if (serverPlanBusy) return;
  const snapshot = JourneyStore.snapshot();
  const previous = planSaves.get();
  if (
    previous &&
    JSON.stringify(previous.snapshot) !== JSON.stringify(snapshot)
  ) {
    show(
      '<h2>이전 저장을 확인해주세요</h2><p class="dialog-intro">아직 결과를 확인하지 못한 저장이 있어요. 이전 요청의 처리 결과부터 확인할 수 있어요.</p><p class="dialog-note">별도 보관은 서버에서 처리된 저장을 취소하지 않아요.</p><div class="modalactions"><button class="btn" onclick="archivePlanSave()">이전 요청 별도 보관</button><button class="btn primary" data-plan-action="save-retry" onclick="retryPlanSave()">이전 저장 결과 확인</button></div>',
      "plan",
    );
    return;
  }
  if (!previous)
    planSaves.stage({
      requestId: crypto.randomUUID(),
      runRequestId: crypto.randomUUID(),
      snapshot,
      command: {
        kind: "save",
        plan: {
          schemaVersion: 1,
          goalBasis: "net_assets",
          parentPlanId: serverPlanId,
          state: snapshot,
        },
      },
    });
  return retryPlanSaveTransaction();
}
async function openServerPlans(offset = 0) {
  if (serverPlanBusy) return;
  stop();
  setPlanBusy(true);
  const isCurrent = showPendingDialog(
    "서버에 저장한 여정",
    "저장한 여정을 불러오고 있어요.",
  );
  try {
    const plans = await planRequest(`?limit=20&offset=${offset}`);
    if (!isCurrent()) return;
    show(
      '<h2>서버에 저장한 여정</h2><p class="dialog-intro">이어갈 여정을 선택하세요. 불러오면 현재 진행이 저장된 시점으로 바뀌어요.</p><p class="dialog-note">지금의 여정도 남기려면 먼저 저장해주세요.</p><div id="serverplans" class="saved-plans"></div><div id="planpages" class="modalactions"></div>',
      "plan",
    );
    const container = $("serverplans");
    if (!plans.length) {
      const empty = document.createElement("div");
      empty.className = "dialog-empty";
      const message = document.createElement("p");
      message.textContent = offset
        ? "이 페이지에는 저장된 여정이 없어요."
        : "아직 저장한 여정이 없어요. 현재 여정을 저장하면 여기에서 다시 불러올 수 있어요.";
      empty.append(message);
      if (!offset) {
        const action = document.createElement("button");
        action.type = "button";
        action.className = "btn primary";
        action.textContent = "저장 메뉴 열기";
        action.onclick = openJourneyStorage;
        empty.append(action);
      }
      container.append(empty);
    }
    for (const plan of plans) {
      const button = document.createElement("button");
      button.className = "btn saved-plan";
      button.dataset.planAction = "load";
      const name = document.createElement("strong");
      name.textContent = plan.name;
      const detail = document.createElement("span");
      const event = EV[plan.eventMonth];
      const eventLabel =
        event && plan.eventPhase === "before"
          ? `${plan.eventMonth}개월차 · ${plan.eventMonth === 12 ? "독립" : event.title} 선택 전`
          : event && plan.eventPhase === "after"
            ? `${plan.eventMonth}개월차 · ${plan.eventAccepted ? event.a : event.b} 선택 후`
            : `${plan.month}개월 시점`;
      detail.textContent = `${eventLabel} · ${new Date(plan.createdAt * 1000).toLocaleString("ko-KR")}`;
      button.setAttribute("aria-label", `${plan.name} · ${detail.textContent}`);
      button.append(name, detail);
      button.addEventListener("click", () => loadServerPlan(plan.id));
      container.appendChild(button);
    }
    for (const [label, next] of [
      ["이전", offset - 20],
      ["다음", offset + 20],
    ]) {
      if (
        (label === "이전" && offset === 0) ||
        (label === "다음" && plans.length < 20)
      )
        continue;
      const button = document.createElement("button");
      button.className = "btn";
      button.dataset.planAction = "page";
      button.textContent = label;
      button.addEventListener("click", () => openServerPlans(next));
      $("planpages").appendChild(button);
    }
  } catch (error) {
    $("serverstatus").textContent = error.message;
    if (isCurrent())
      showDialogError("여정을 불러오지 못했어요", error.message, () =>
        openServerPlans(offset),
      );
  } finally {
    setPlanBusy(false);
  }
}
async function revisitIndependence() {
  if (!serverPlanId || serverPlanBusy) return;
  stop();
  const snapshot = JSON.stringify(JourneyStore.snapshot());
  const sourceId = serverPlanId;
  setPlanBusy(true);
  const isCurrent = showPendingDialog(
    "독립 선택 다시 해보기",
    "이 여정의 독립 선택 전 기록을 찾고 있어요.",
  );
  try {
    const plan = await planRequest(
      "/" + encodeURIComponent(sourceId) + "/before-independence",
    );
    if (!isCurrent()) return;
    show(
      '<h2>독립하기 전으로 돌아갈까요?</h2><p>이 여정의 12개월차 독립 선택 전 기록을 불러와 다른 결정을 해볼 수 있어요.</p><p class="dialog-note">지금까지의 진행도 남기려면 먼저 현재 여정을 저장해주세요.</p><div class="modalactions"><button class="btn" onclick="closeModal()">계속 플레이</button><button class="btn primary" id="revisit-independence-confirm" type="button">12개월차 선택 다시 하기</button></div>',
      "plan",
    );
    $("revisit-independence-confirm").onclick = () => {
      if (
        serverPlanBusy ||
        sourceId !== serverPlanId ||
        snapshot !== JSON.stringify(JourneyStore.snapshot())
      ) {
        toast("현재 여정이 바뀌었어요. 다시 시도해주세요.");
        return;
      }
      restoreServerPlan(plan);
      eventPreview(plan.state.month);
    };
  } catch (error) {
    if (isCurrent())
      showDialogError(
        "선택 전 여정을 불러오지 못했어요",
        error.message,
        revisitIndependence,
      );
  } finally {
    setPlanBusy(false);
  }
}

async function loadServerPlan(id) {
  if (serverPlanBusy) return;
  stop();
  setPlanBusy(true);
  const isCurrent = dialogGuard();
  try {
    const plan = await planRequest("/" + encodeURIComponent(id));
    if (!isCurrent()) return;
    restoreServerPlan(plan);
    toast("저장된 조건과 선택 기록을 불러왔어요.");
  } catch (error) {
    if (isCurrent()) toast(error.message);
  } finally {
    setPlanBusy(false);
  }
}
function restoreServerPlan(plan) {
  const game = MoneyLifePlanState.decode(plan);
  // Do not replace active state until the complete snapshot has been decoded.
  JourneyStore.restore(game);
  serverPlanId = plan.id;
  try {
    localStorage.setItem("money-life-server-plan", plan.id);
  } catch {}
  $("ml-world-title").textContent = "저장한 여정에서 다시 시작해요";
  $("ml-world-desc").textContent = "이 시점의 조건과 선택 기록을 불러왔어요.";
  closeModal();
  render();
  $("serverstatus").textContent =
    `${JourneyStore.current.month}개월 시점 서버에서 불러옴`;
}
async function openServerResult() {
  if (serverPlanBusy) return;
  if (!serverPlanId) {
    toast("먼저 서버 계산·저장을 누르거나 저장한 여정을 불러와주세요.");
    return;
  }
  stop();
  setPlanBusy(true);
  const isCurrent = showPendingDialog(
    "서버 계산 결과",
    "저장된 계산 결과를 불러오고 있어요.",
  );
  try {
    const runs = await simulationRequest(
      "?planId=" + encodeURIComponent(serverPlanId) + "&limit=1",
    );
    if (!isCurrent()) return;
    if (!runs.length) {
      show(
        '<h2>아직 계산 결과가 없어요</h2><p class="dialog-intro">저장된 조건으로 계산해 자산 변화와 목표 달성 시점을 확인하세요.</p><div class="modalactions"><button class="btn" onclick="closeModal()">나중에</button><button class="btn primary" data-plan-action="calculate" onclick="calculateSavedPlan()">저장된 계획 다시 계산</button></div>',
        "plan",
      );
      return;
    }
    const run = await simulationRequest("/" + encodeURIComponent(runs[0].id));
    if (!isCurrent()) return;
    show(
      '<h2>서버 계산 결과</h2><p id="runstatus" class="dialog-intro"></p><div id="runsummary" class="run-summary"></div><div id="saved-ai-comparison" aria-label="저장된 조건 변경 전후 비교"></div><details class="run-details"><summary>월별 자산 상세 보기</summary><div class="run-table-scroll"><table><thead><tr><th>경과 월</th><th>현금</th><th>저축</th><th>생활비 부족 누적액</th><th>총자산</th></tr></thead><tbody id="runmonths"></tbody></table></div></details><div class="modalactions"><button class="btn primary" onclick="closeModal()">확인</button></div>',
      "plan",
    );
    $("runstatus").textContent =
      `저장한 조건으로 ${run.months}개월을 계산했어요. 화면 미리보기와 같이 이자는 매월 원 단위로 반올림해요.`;
    if (run.inputSnapshot?.aiComparison)
      renderAIComparison(
        $("saved-ai-comparison"),
        run.inputSnapshot.aiComparison,
        run.months,
      );
    const currency = (value) => mlFormatKoreanWon(value);
    const goal = run.summary.goalMonth;
    const metrics = [
      [
        "목표 최초 달성",
        goal === null
          ? "기간 내 미달성"
          : goal === 0
            ? "시작 시점"
            : goal + "개월차",
      ],
      ["기간 말 총자산", currency(run.summary.finalNetAssets)],
      ["현금 부족 기간", run.summary.shortageMonths + "개월"],
      ["생활비 부족 누적액", currency(run.summary.unmetTotal)],
    ];
    for (const [label, value] of metrics) {
      const card = document.createElement("div");
      const caption = document.createElement("small");
      const amount = document.createElement("strong");
      caption.textContent = label;
      amount.textContent = value;
      card.append(caption, amount);
      $("runsummary").append(card);
    }
    for (const row of run.monthlyResults) {
      const tr = document.createElement("tr");
      for (const value of [
        row.month + "개월",
        currency(row.cash),
        currency(row.saved),
        currency(row.unpaid),
        currency(row.total),
      ]) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.append(td);
      }
      $("runmonths").append(tr);
    }
  } catch (error) {
    if (isCurrent())
      showDialogError(
        "결과를 불러오지 못했어요",
        error.message,
        openServerResult,
      );
  } finally {
    setPlanBusy(false);
  }
}

const saveServerPlan = serializedMutation(saveServerPlanTransaction);
