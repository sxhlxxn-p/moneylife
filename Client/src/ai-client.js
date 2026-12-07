function aiSnapshot() {
  return JourneyStore.snapshot();
}
function openAIEditor() {
  $("play-details").open = false;
  $("ai-editor-status").textContent = "";
  $("ai-editor-status").dataset.state = "";
  $("ask").removeAttribute("aria-invalid");
  showMountedDialog(
    "AI로 계획 바꾸기",
    "바꾸고 싶은 금액과 시점을 알려주세요. 변경안을 확인한 뒤 새 계획을 계산해요.",
    $("ask").closest(".ml-card"),
  );
}
async function askServer() {
  if (serverPlanBusy) return;
  const message = $("ask").value.trim();
  if (!message) {
    $("ai-editor-status").textContent =
      "바꾸고 싶은 항목과 금액을 입력해주세요.";
    $("ai-editor-status").dataset.state = "error";
    $("ask").setAttribute("aria-invalid", "true");
    $("ask").focus();
    return;
  }
  return requestAIChange(message);
}
async function requestAIChangeTransaction(message, followup = null) {
  if (serverPlanBusy) return;
  stop();
  const snapshot = aiSnapshot();
  if (
    followup &&
    JSON.stringify(snapshot) !== JSON.stringify(followup.snapshot)
  ) {
    toast("조건이 바뀌었어요. 새 조건에서 다시 질문해주세요.");
    return;
  }
  setPlanBusy(true);
  const isCurrent = dialogGuard();
  const requestStatus = followup
    ? $("ai-followup-error")
    : $("ai-editor-status");
  try {
    $("ask").removeAttribute("aria-invalid");
    $("ai-editor-status").dataset.state = "";
    $("ai-editor-status").textContent =
      "AI가 변경안을 정리하고 있어요. 잠시만 기다려주세요.";
    if (followup && requestStatus) requestStatus.textContent = "";
    if (followup && $("aistatus"))
      $("aistatus").textContent =
        "추가 답변을 확인하고 있어요. 잠시만 기다려주세요.";
    $("serverstatus").textContent =
      "현재 조건으로 AI 변경안을 확인하고 있어요.";
    const plan = followup
      ? {
          id: followup.planId,
        }
      : await planRequest("", {
          method: "POST",
          body: JSON.stringify({
            schemaVersion: 1,
            goalBasis: "net_assets",
            parentPlanId: serverPlanId,
            state: snapshot,
          }),
        });
    const proposal = await apiRequest("ai", "/parse-change", {
      method: "POST",
      timeoutMs: 35000,
      body: JSON.stringify({
        planId: plan.id,
        message,
        ...(followup
          ? {
              clarificationId: followup.id,
            }
          : {}),
      }),
    });
    if (JSON.stringify(snapshot) !== JSON.stringify(aiSnapshot())) {
      toast("해석 중 조건이 바뀌었어요. 현재 조건으로 다시 요청해주세요.");
      return;
    }
    if (!isCurrent()) {
      $("serverstatus").textContent =
        "AI 요청을 마쳤어요. 현재 화면과 여정은 유지했어요.";
      return;
    }
    show(
      '<h2>AI 조건 변경안</h2><p class="dialog-intro">바뀌는 조건을 확인해주세요. 확인하면 원본을 보존하고 새 계획을 만들어요.</p><p id="airequest" class="dialog-request"></p><div id="aipreview"></div><p id="aistatus" class="dialog-note" role="status"></p><div class="modalactions"><button class="btn" onclick="closeModal()">취소</button><button id="aiedit" class="btn" type="button" data-plan-action="ai">요청 수정</button><button id="aiapply" class="btn primary" data-plan-action="ai">확인하고 새 계획 계산</button></div>',
      "plan",
    );
    $("airequest").textContent = proposal.message;
    $("aiedit").onclick = () => {
      closeModal();
      const answers =
        followup?.history?.map((turn) => turn.answer) ||
        (followup ? [message] : []);
      $("ask").value = [
        proposal.message,
        ...answers.map((answer, index) => `보충 조건 ${index + 1}: ${answer}`),
      ].join("\n");
      openAIEditor();
      $("ask").focus();
      toast(
        "항목·금액·적용 시점을 수정한 뒤 다시 요청해주세요. 현재 계획은 바뀌지 않았어요.",
      );
    };
    if (followup) {
      for (const turn of followup.history || [{ answer: message }]) {
        const answer = document.createElement("p");
        answer.className = "ai-followup-answer";
        answer.textContent =
          (turn.question ? turn.question + " → " : "보충 답변: ") + turn.answer;
        $("aipreview").append(answer);
      }
    }
    if (proposal.status !== "ready") {
      $("modal").querySelector("h2").textContent = "AI 요청 추가 확인";
      $("modal").querySelector(".dialog-intro").textContent =
        "조건을 정확히 바꾸려면 추가 답변이 필요해요. 현재 여정은 아직 바뀌지 않았어요.";
      $("aistatus").textContent =
        proposal.question || "항목·금액·적용 시점을 구체적으로 수정해주세요.";
      $("aipreview").before($("aistatus"));
      $("aiapply").remove();
      if (proposal.clarificationId) {
        const label = document.createElement("label");
        label.textContent = "추가 답변";
        const input = document.createElement("input");
        input.id = "aifollowup";
        input.maxLength = 2000;
        label.htmlFor = input.id;
        label.append(input);
        const send = document.createElement("button");
        send.className = "btn primary";
        send.textContent = "답변 보내기";
        send.dataset.planAction = "ai-followup";
        const form = document.createElement("form");
        form.id = "ai-followup-form";
        const error = document.createElement("p");
        error.id = "ai-followup-error";
        error.className = "dialog-request-error";
        error.setAttribute("role", "alert");
        input.setAttribute("aria-describedby", error.id);
        form.append(label, error);
        send.type = "submit";
        send.setAttribute("form", form.id);
        form.onsubmit = (event) => {
          event.preventDefault();
          const answer = input.value.trim();
          if (!answer) {
            error.textContent = "추가 답변을 입력해주세요.";
            input.setAttribute("aria-invalid", "true");
            input.focus();
            return;
          }
          requestAIChange(answer, {
            id: proposal.clarificationId,
            planId: plan.id,
            snapshot,
            history: [
              ...(followup?.history || []),
              { question: proposal.question, answer },
            ],
          });
        };
        input.oninput = () => {
          error.textContent = "";
          input.removeAttribute("aria-invalid");
        };
        input.className = "dialog-answer";
        $("aipreview").append(form);
        $("modal").querySelector(".modalactions").append(send);
      }
    } else {
      const comparison = document.createElement("div");
      const compareButton = document.createElement("button");
      compareButton.type = "button";
      compareButton.className = "btn";
      compareButton.dataset.planAction = "ai-compare";
      compareButton.textContent = "적용 전에 결과 비교";
      compareButton.onclick = async () => {
        if (serverPlanBusy) return;
        if (JSON.stringify(aiSnapshot()) !== JSON.stringify(snapshot)) {
          toast("현재 조건이 바뀌었어요. 변경안을 다시 요청해주세요.");
          return;
        }
        const isCurrent = dialogGuard();
        setPlanBusy(true);
        comparison.setAttribute("aria-busy", "true");
        comparison.textContent = "변경 전후 결과를 계산하고 있어요.";
        try {
          const result = await apiRequest(
            "ai",
            "/proposals/" +
              encodeURIComponent(proposal.proposalId) +
              "/comparison",
          );
          if (!isCurrent()) return;
          if (JSON.stringify(aiSnapshot()) !== JSON.stringify(snapshot)) {
            comparison.textContent =
              "현재 조건이 바뀌었어요. 변경안을 다시 요청해주세요.";
            return;
          }
          renderAIComparison(comparison, result, 120);
          compareButton.remove();
        } catch (error) {
          if (isCurrent()) comparison.textContent = error.message;
        } finally {
          comparison.removeAttribute("aria-busy");
          setPlanBusy(false);
        }
      };
      comparison.setAttribute("role", "status");
      $("aipreview").after(comparison);
      $("aiapply").before(compareButton);
      if (proposal.previewDetails?.length)
        renderAIChangeDetails($("aipreview"), proposal.previewDetails);
      for (const line of proposal.previewDetails?.length
        ? []
        : proposal.preview) {
        const node = document.createElement("p");
        node.textContent = line;
        $("aipreview").append(node);
      }
      $("aistatus").textContent =
        "아직 적용 전이에요. 변경안은 30분 동안 확인할 수 있어요.";
      $("aiapply").addEventListener("click", () =>
        applyAIProposal(proposal.proposalId, snapshot),
      );
    }
    $("serverstatus").textContent =
      "변경안을 확인해주세요. 아직 현재 여정에는 적용하지 않았어요.";
  } catch (error) {
    $("serverstatus").textContent = error.message;
    if (isCurrent()) {
      if (requestStatus) {
        requestStatus.textContent = error.message;
        requestStatus.dataset.state = "error";
      }
      if (followup && $("aistatus"))
        $("aistatus").textContent =
          "답변을 보내지 못했어요. 입력한 내용으로 다시 시도할 수 있어요.";
      toast(error.message);
    }
  } finally {
    setPlanBusy(false);
  }
}
async function applyAIProposalTransaction(id, snapshot) {
  if (serverPlanBusy) return;
  if (JSON.stringify(snapshot) !== JSON.stringify(aiSnapshot())) {
    toast("현재 조건이 바뀌었어요. 변경안을 다시 요청해주세요.");
    return;
  }
  setPlanBusy(true);
  const isCurrent = dialogGuard();
  if ($("aistatus"))
    $("aistatus").textContent = "변경안을 적용하고 새 계획을 계산하고 있어요.";
  try {
    const result = await apiRequest(
      "ai",
      "/proposals/" + encodeURIComponent(id) + "/apply",
      {
        method: "POST",
        timeoutMs: 35000,
        body: JSON.stringify({
          confirmed: true,
        }),
      },
    );
    if (
      JSON.stringify(snapshot) !== JSON.stringify(aiSnapshot()) ||
      !isCurrent()
    ) {
      $("serverstatus").textContent =
        "이전 조건의 결과는 서버에 저장했어요. 현재 변경은 유지하며 저장한 여정에서 결과를 확인할 수 있어요.";
      toast("계산 결과를 저장했어요. 현재 화면과 여정은 유지했어요.");
      return;
    }
    restoreServerPlan(result.plan);
    show(
      '<h2>새 계획을 계산했어요</h2><p class="dialog-intro">변경 전후의 자산과 목표 달성 시점을 비교해보세요.</p><div id="aicomparison" aria-label="조건 변경 전후 비교"></div><p id="aiexplanation"></p><p id="aiexplanationsource" class="dialog-note">계산 결과를 바탕으로 정리한 설명이에요.</p><p class="dialog-note">원본과 새 계획은 저장한 여정에서 다시 확인할 수 있어요.</p><div class="modalactions"><button id="explainai" class="btn" data-plan-action="explain">AI 설명 보기</button><button class="btn primary" onclick="closeModal()">마을로 돌아가기</button></div>',
      "plan",
    );
    if (result.comparison)
      renderAIComparison(
        $("aicomparison"),
        result.comparison,
        result.run.months ?? 120,
      );
    $("aiexplanation").textContent = result.explanation;
    $("explainai").addEventListener("click", () => explainAIRun(result.run.id));
    $("serverstatus").textContent =
      "AI 변경안 적용 · 새 계획과 서버 계산 결과 저장 완료";
  } catch (error) {
    const retryable = !error.status || error.status >= 500;
    const message = retryable
      ? error.message +
        " 변경안 화면에서 같은 확인 버튼으로 처리 결과를 다시 확인할 수 있어요."
      : error.message;
    $("serverstatus").textContent = message;
    if (isCurrent()) {
      if ($("aistatus")) $("aistatus").textContent = message;
      toast(message);
    }
  } finally {
    setPlanBusy(false);
  }
}
async function explainAIRun(runId) {
  if (serverPlanBusy) return;
  setPlanBusy(true);
  const isCurrent = dialogGuard();
  try {
    const result = await apiRequest("ai", "/explain", {
      method: "POST",
      timeoutMs: 35000,
      body: JSON.stringify({
        runId,
      }),
    });
    if (!isCurrent() || !$("aiexplanation") || !$("aiexplanationsource"))
      return;
    $("aiexplanation").textContent = result.text;
    $("aiexplanationsource").textContent =
      result.source === "llm"
        ? "AI가 사실의 읽기 순서를 정했어요. 문장과 수치·증감 방향은 서버 계산 결과입니다."
        : "AI 설명을 생성하지 못해 정형 설명을 유지했어요.";
  } catch (error) {
    if (isCurrent()) {
      if ($("aiexplanationsource"))
        $("aiexplanationsource").textContent =
          "AI 설명을 불러오지 못했어요. 기존 계산 결과는 유지되며 다시 요청할 수 있어요.";
      toast(error.message);
    }
  } finally {
    setPlanBusy(false);
  }
}

const requestAIChange = serializedMutation(requestAIChangeTransaction);

const applyAIProposal = serializedMutation(applyAIProposalTransaction);

$("ask").addEventListener("input", () => {
  $("ask").removeAttribute("aria-invalid");
  if ($("ai-editor-status").dataset.state === "error") {
    $("ai-editor-status").textContent = "";
    $("ai-editor-status").dataset.state = "";
  }
});
$("ask").addEventListener("keydown", (event) => {
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key === "Enter" &&
    !event.isComposing
  ) {
    event.preventDefault();
    askServer();
  }
});
