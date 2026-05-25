const app = document.querySelector("#app");
const isVoterView = location.pathname === "/v" || location.pathname === "/vote";
const params = new URLSearchParams(location.search);
const voteToken = params.get("t") || "";
const PUBLIC_URL_KEY = "club-election-public-base-url";
const ADMIN_KEY_STORAGE = "club-election-operator-key";
const FOLD_STATE_STORAGE = "club-election-fold-state";

let state = null;
let meta = null;
let busy = false;
let publicBaseUrl = localStorage.getItem(PUBLIC_URL_KEY) || "";
let adminKey = sessionStorage.getItem(ADMIN_KEY_STORAGE) || "";
let events = null;
let foldState = readFoldState();
let operatorSessionReady = false;

localStorage.removeItem(ADMIN_KEY_STORAGE);

init();

async function init() {
  try {
    meta = await fetchJson("/api/meta");
    applyTheme(meta.theme);
    if (!publicBaseUrl && meta.publicBaseUrl) {
      publicBaseUrl = meta.publicBaseUrl;
    }

    if (isVoterView) {
      await loadVoterState();
    } else {
      await loadOperatorState();
    }

    setInterval(updateCountdowns, 1000);
  } catch (error) {
    renderFatal(error);
  }
}

async function loadOperatorState() {
  try {
    await ensureOperatorSession();
    state = await fetchJson("/api/state", { headers: adminHeaders() });
  } catch (error) {
    if (error.status === 401) {
      sessionStorage.removeItem(ADMIN_KEY_STORAGE);
      localStorage.removeItem(ADMIN_KEY_STORAGE);
      adminKey = "";
      operatorSessionReady = false;
      renderAdminGate(error.message);
      return;
    }
    throw error;
  }

  render();
  connectEvents();
}

async function loadVoterState() {
  state = await fetchJson(`/api/vote-state?t=${encodeURIComponent(voteToken)}`);
  render();
}

async function ensureOperatorSession() {
  if (!meta?.adminRequired || operatorSessionReady || !adminKey) return;

  const response = await fetch("/api/operator-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ adminKey })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Operator key required.");
    error.status = response.status;
    throw error;
  }
  operatorSessionReady = true;
}

function connectEvents() {
  if (events) events.close();
  events = new EventSource("/events");
  events.onmessage = (event) => {
    state = JSON.parse(event.data);
    render();
  };
  events.onerror = () => {
    if (meta?.adminRequired && !adminKey) {
      renderAdminGate();
    }
  };
}

function render() {
  if (!state) return;
  if (isVoterView) {
    renderVoter();
  } else {
    renderOperator();
  }
}

function renderAdminGate(message = "") {
  document.title = "Operator Access";
  app.className = "app-shell voter-shell";
  app.innerHTML = `
    <main class="voter-card message-card">
      <p class="eyebrow">Operator Access</p>
      <h1>Enter operator key</h1>
      ${message ? `<p class="status-line">${escapeHtml(message)}</p>` : ""}
      <form id="admin-key-form">
        <label class="field">
          Operator key
          <input id="admin-key-input" type="password" autocomplete="current-password" required autofocus>
        </label>
        <button class="button primary wide" type="submit">Unlock Controls</button>
      </form>
    </main>
  `;

  document.querySelector("#admin-key-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    adminKey = valueOf("#admin-key-input").trim();
    sessionStorage.setItem(ADMIN_KEY_STORAGE, adminKey);
    await loadOperatorState();
  });
}

function renderFatal(error) {
  app.className = "app-shell voter-shell";
  app.innerHTML = `
    <main class="voter-card message-card">
      <p class="eyebrow">Election Runner</p>
      <h1>Could not load</h1>
      <p class="muted">${escapeHtml(error.message || "Refresh the page and try again.")}</p>
    </main>
  `;
}

function renderOperator() {
  const round = state.currentRound;
  const roundTitle = round ? `Round ${state.roundIndex + 1}: ${round.position}` : "Election Complete";
  const voteUrl = round?.token ? `${selectBaseUrl()}/v?t=${round.token}` : "";
  const statusText = round ? statusLabel(round.status, round.tieBreak) : "Complete";
  const canOpen = round && ["pending", "closed"].includes(round.status);
  const canClose = round?.status === "open";
  const canConfirm = round && ["closed", "pending"].includes(round.status);
  const tied = round?.tieCandidateIds?.length > 1 && round.status === "closed";
  const selectedWinner = round?.results?.[0]?.id || round?.candidates?.[0]?.id || "";
  const title = electionTitle();

  document.title = title;

  app.className = "app-shell operator-shell";
  app.innerHTML = `
    <header class="topbar">
      <div>
        <p class="eyebrow">${escapeHtml(state.organization || state.title)}</p>
        <h1>${escapeHtml(title)}</h1>
      </div>
      <div class="topbar-actions">
        <button class="button" id="fullscreen-button" type="button">Full Screen</button>
        <button class="button" id="export-data" type="button">Export Results</button>
      </div>
    </header>

    <main class="operator-layout">
      <section class="stage" aria-live="polite">
        <div class="stage-strip">
          <strong>${escapeHtml(roundTitle)}</strong>
          <span class="status-pill ${round ? round.status : "complete"}">${escapeHtml(statusText)}</span>
        </div>

        ${renderRoundStage(round, voteUrl, selectedWinner)}
      </section>

      <aside class="control-rail" aria-label="Election controls">
        <details class="control-section foldable-section" data-foldable="branding" ${isFoldOpen("branding") ? "open" : ""}>
          <summary class="foldable-summary">
            <span class="section-title">
              <span class="eyebrow">Branding</span>
              <span class="foldable-heading">Club Details</span>
            </span>
          </summary>
          <div class="foldable-content">
            <label class="field first-field">
              Club name
              <input id="club-name-input" maxlength="80" value="${escapeAttr(state.organization || "")}">
            </label>
            <label class="field">
              Election title
              <input id="election-title-input" maxlength="100" value="${escapeAttr(state.title || "")}">
            </label>
            <label class="field">
              Season
              <input id="election-season-input" maxlength="24" value="${escapeAttr(state.season || "")}">
            </label>
            <button class="button primary wide" id="save-branding" type="button">Save Club Details</button>
          </div>
        </details>

        <section class="control-section" id="round-controls-section">
          <div class="section-title">
            <p class="eyebrow">Connection</p>
            <h2>Voting Link</h2>
          </div>
          <label class="field first-field">
            Public voting URL
            <input id="public-url-input" type="url" placeholder="https://your-public-tunnel-url" value="${escapeAttr(publicBaseUrl)}">
          </label>
          <div class="button-grid">
            <button class="button primary" id="save-public-url" type="button">Use Public URL</button>
            <button class="button" id="clear-public-url" type="button">Use Local URL</button>
          </div>
          <p class="connection-note">${escapeHtml(connectionNote())}</p>
        </section>

        <details class="control-section foldable-section" data-foldable="input" ${isFoldOpen("input") ? "open" : ""}>
          <summary class="foldable-summary">
            <span class="section-title">
              <span class="eyebrow">Input</span>
              <span class="foldable-heading">Flowchart</span>
            </span>
          </summary>
          <div class="foldable-content">
            <textarea id="flow-input" spellcheck="false">${escapeHtml(state.flowText)}</textarea>
            <div class="button-grid">
              <button class="button primary" id="apply-flow" type="button">Apply Flowchart</button>
              <button class="button" id="reset-flow" type="button">Reset Default</button>
            </div>
          </div>
        </details>

        <section class="control-section">
          <div class="section-title">
            <p class="eyebrow">Run</p>
            <h2>Round Controls</h2>
          </div>
          <div class="button-grid">
            <button class="button primary" id="open-round" type="button" ${canOpen ? "" : "disabled"}>${round?.status === "closed" ? "New QR / Reopen" : "Open Voting QR"}</button>
            <button class="button" id="close-round" type="button" ${canClose ? "" : "disabled"}>Close Voting</button>
            <button class="button ghost" id="clear-round" type="button" ${round ? "" : "disabled"}>Clear Current Round</button>
          </div>
          ${renderWinnerControl(round, selectedWinner, canConfirm)}
          ${tied ? renderTieControls(round) : ""}
        </section>

        <section class="control-section">
          <div class="section-title">
            <p class="eyebrow">Order</p>
            <h2>Election Flow</h2>
          </div>
          <div class="round-list">${state.rounds.map(renderRoundStep).join("")}</div>
        </section>

        <section class="control-section">
          <div class="section-title">
            <p class="eyebrow">Confirmed</p>
            <h2>Winners</h2>
          </div>
          <div class="winner-list">
            ${state.winners.length ? state.winners.map((winner) => `
              <div class="winner-row">
                <span>${escapeHtml(winner.position)}</span>
                <strong>${escapeHtml(winner.candidate?.name || "Unknown")}</strong>
              </div>
            `).join("") : `<p class="muted">No winners confirmed yet.</p>`}
          </div>
        </section>
      </aside>
    </main>
  `;

  bindOperatorEvents(round, voteUrl);
  if (voteUrl) {
    const qr = document.querySelector("#qr-code");
    try {
      renderQrCode(qr, voteUrl);
    } catch (error) {
      qr.innerHTML = `<p class="qr-error">${escapeHtml(error.message)}</p>`;
    }
  }
}

function renderRoundStage(round, voteUrl, selectedWinner) {
  if (!round) {
    return `
      <div class="complete-slide">
        <p class="eyebrow">Final</p>
        <h2>Election Complete</h2>
        <div class="final-grid">
          ${state.winners.map((winner) => `
            <div class="final-winner">
              <span>${escapeHtml(winner.position)}</span>
              <strong>${escapeHtml(winner.candidate?.name || "Unknown")}</strong>
            </div>
          `).join("")}
        </div>
      </div>
    `;
  }

  return `
    <div class="round-hero">
      <div>
        <p class="eyebrow">${round.tieBreak ? "Tie-break vote" : "Current round"}</p>
        <h2>${escapeHtml(round.position)}</h2>
        <p class="round-note">${round.candidates.length === 1 ? "Single eligible candidate. Confirm manually when ready." : `${round.candidates.length} eligible candidates. Winner drops out of later ballots after confirmation.`}</p>
      </div>
      <div class="vote-count">
        <span>${round.voteCount}</span>
        <strong>${round.voteCount === 1 ? "vote" : "votes"}</strong>
      </div>
    </div>

    <div class="presentation-grid">
      <section class="candidate-panel">
        <div class="section-title compact">
          <p class="eyebrow">Ballot</p>
          <h3>Candidates</h3>
        </div>
        <div class="candidate-list">
          ${round.candidates.map((candidate) => `
            <article class="candidate-card ${candidate.id === selectedWinner ? "leading" : ""}">
              <span>${escapeHtml(candidate.name)}</span>
              <small>${candidate.positions.map(escapeHtml).join(" / ")}</small>
            </article>
          `).join("")}
        </div>
      </section>

      <section class="qr-panel ${round.status === "open" ? "live" : ""}">
        ${round.status === "open" ? `
          <div id="qr-code" class="qr-code" aria-label="Voting QR code"></div>
          <div class="link-box">
            <span>Voting link</span>
            <a href="${escapeAttr(voteUrl)}" target="_blank" rel="noreferrer">${escapeHtml(voteUrl)}</a>
          </div>
          <button class="button wide" id="copy-link" type="button">Copy Voting Link</button>
          <button class="button primary wide" id="fullscreen-qr" type="button">Full Screen QR</button>
        ` : round.status === "qna" ? `
          <div class="qna-slide">
            <p class="eyebrow">Tie-break protocol</p>
            <h3>2-minute Q&amp;A</h3>
            <strong data-countdown="${escapeAttr(round.qnaEndsAt || "")}">${timeRemaining(round.qnaEndsAt)}</strong>
            <p class="muted">After Q&amp;A, open the tie-break QR for only the tied candidates.</p>
          </div>
        ` : `
          <div class="waiting-slide">
            <p class="eyebrow">QR locked</p>
            <h3>${round.status === "closed" ? "Voting closed" : "Ready for next QR"}</h3>
            <p class="muted">Open voting to generate a fresh QR code for this round.</p>
          </div>
        `}
      </section>

      <section class="results-panel">
        <div class="section-title compact">
          <p class="eyebrow">Live</p>
          <h3>Results</h3>
        </div>
        ${renderResults(round)}
      </section>
    </div>
  `;
}

function renderResults(round) {
  const maxVotes = Math.max(1, ...round.results.map((result) => result.votes));
  return `
    <div class="result-list">
      ${round.results.map((result) => `
        <div class="result-row">
          <div>
            <strong>${escapeHtml(result.name)}</strong>
            <span>${result.votes} ${result.votes === 1 ? "vote" : "votes"}</span>
          </div>
          <div class="bar-track" aria-hidden="true">
            <div class="bar-fill" style="--score-width: ${(result.votes / maxVotes) * 100}%"></div>
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

function renderWinnerControl(round, selectedWinner, canConfirm) {
  if (!round) return "";
  return `
    <label class="field">
      Confirmed winner
      <select id="winner-select" ${round.candidates.length ? "" : "disabled"}>
        ${round.candidates.map((candidate) => `
          <option value="${escapeAttr(candidate.id)}" ${candidate.id === selectedWinner ? "selected" : ""}>${escapeHtml(candidate.name)}</option>
        `).join("")}
      </select>
    </label>
    <button class="button primary wide" id="confirm-winner" type="button" ${canConfirm && round.candidates.length ? "" : "disabled"}>Confirm Winner and Advance</button>
  `;
}

function renderTieControls(round) {
  const tiedNames = round.results
    .filter((result) => round.tieCandidateIds.includes(result.id))
    .map((candidate) => candidate.name)
    .join(", ");
  return `
    <div class="tie-box">
      <strong>Tie detected: ${escapeHtml(tiedNames)}</strong>
      <p>Run the live 2-minute Q&amp;A, then open a new QR for a final tie-break vote.</p>
      <button class="button wide" id="start-qna" type="button">Start 2-minute Q&amp;A</button>
    </div>
  `;
}

function renderRoundStep(round, index) {
  const winner = state.winners.find((item) => item.position === round.position);
  const active = index === state.roundIndex && !state.isComplete;
  return `
    <div class="round-step ${active ? "active" : ""} ${round.status}">
      <span>${index + 1}</span>
      <div>
        <strong>${escapeHtml(round.position)}</strong>
        <small>${winner ? escapeHtml(winner.candidate?.name || "Confirmed") : statusLabel(round.status, round.tieBreak)}</small>
      </div>
    </div>
  `;
}

function bindOperatorEvents(round, voteUrl) {
  bindFoldableSections();

  on("#fullscreen-button", "click", () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });

  on("#export-data", "click", async () => {
    const data = await fetchJson("/api/export");
    downloadJson(`${safeFilename(electionTitle())}-results.json`, data);
  });

  on("#save-branding", "click", async () => {
    await post("/api/settings", {
      organization: valueOf("#club-name-input"),
      title: valueOf("#election-title-input"),
      season: valueOf("#election-season-input")
    });
  });

  on("#save-public-url", "click", () => {
    const normalized = normalizeBaseUrl(valueOf("#public-url-input"));
    if (!normalized) {
      alert("Paste a full public URL, like https://example.trycloudflare.com");
      return;
    }
    publicBaseUrl = normalized;
    localStorage.setItem(PUBLIC_URL_KEY, publicBaseUrl);
    render();
  });

  on("#clear-public-url", "click", () => {
    publicBaseUrl = "";
    localStorage.removeItem(PUBLIC_URL_KEY);
    render();
  });

  on("#apply-flow", "click", async () => {
    await post("/api/config", { flowText: valueOf("#flow-input") });
  });

  on("#reset-flow", "click", async () => {
    await post("/api/reset", {});
  });

  on("#open-round", "click", async () => {
    await post(round?.status === "closed" ? "/api/round/reopen" : "/api/round/open", {});
  });

  on("#close-round", "click", async () => {
    await post("/api/round/close", {});
  });

  on("#clear-round", "click", async () => {
    if (confirm("Clear votes and reset this round?")) {
      await post("/api/round/clear", {});
    }
  });

  on("#confirm-winner", "click", async () => {
    await post("/api/round/confirm", { candidateId: valueOf("#winner-select") });
  });

  on("#start-qna", "click", async () => {
    await post("/api/round/qna", {});
  });

  on("#open-tiebreak", "click", async () => {
    await post("/api/round/tiebreak", {});
  });

  on("#copy-link", "click", async () => {
    if (voteUrl) await navigator.clipboard.writeText(voteUrl);
  });

  on("#fullscreen-qr", "click", () => {
    openQrOverlay(round, voteUrl);
  });

  on("#close-qr-overlay", "click", closeQrOverlay);

  if (round?.status === "qna") {
    const rail = document.querySelector("#round-controls-section");
    if (rail && !document.querySelector("#open-tiebreak")) {
      const button = document.createElement("button");
      button.id = "open-tiebreak";
      button.type = "button";
      button.className = "button primary wide";
      button.textContent = "Open Tie-break QR";
      button.addEventListener("click", async () => post("/api/round/tiebreak", {}));
      rail.append(button);
    }
  }
}

function bindFoldableSections() {
  document.querySelectorAll("details[data-foldable]").forEach((node) => {
    node.addEventListener("toggle", () => {
      foldState[node.dataset.foldable] = node.open;
      localStorage.setItem(FOLD_STATE_STORAGE, JSON.stringify(foldState));
    });
  });
}

function readFoldState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FOLD_STATE_STORAGE) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function isFoldOpen(key) {
  return foldState[key] !== false;
}

function openQrOverlay(round, voteUrl) {
  if (!round || !voteUrl) return;
  closeQrOverlay();

  const overlay = document.createElement("div");
  overlay.id = "qr-overlay";
  overlay.className = "qr-overlay";
  overlay.innerHTML = `
    <button class="qr-close" id="close-qr-overlay" type="button" aria-label="Close QR view">Close</button>
    <div class="qr-overlay-content">
      <p class="eyebrow">${round.tieBreak ? "Tie-break vote" : `Round ${state.roundIndex + 1}`}</p>
      <h2>${escapeHtml(round.position)}</h2>
      <div id="qr-overlay-code" class="qr-overlay-code" aria-label="Full screen voting QR code"></div>
      <a href="${escapeAttr(voteUrl)}" target="_blank" rel="noreferrer">${escapeHtml(voteUrl)}</a>
    </div>
  `;
  document.body.append(overlay);
  renderQrCode(document.querySelector("#qr-overlay-code"), voteUrl);
  document.querySelector("#close-qr-overlay").addEventListener("click", closeQrOverlay);
  document.addEventListener("keydown", handleQrOverlayKeydown);
  overlay.requestFullscreen?.();
}

function closeQrOverlay() {
  const overlay = document.querySelector("#qr-overlay");
  if (!overlay) return;
  document.removeEventListener("keydown", handleQrOverlayKeydown);
  overlay.remove();
  if (document.fullscreenElement) {
    document.exitFullscreen?.();
  }
}

function handleQrOverlayKeydown(event) {
  if (event.key === "Escape") {
    closeQrOverlay();
  }
}

function renderVoter() {
  const round = state.currentRound;
  const submitted = Boolean(localStorage.getItem(voteStorageKey()));
  const title = electionTitle();

  document.title = title;

  app.className = "app-shell voter-shell";

  if (!voteToken) {
    app.innerHTML = renderVoterMessage("Missing voting link", "Scan the current round QR code from the election screen.");
    return;
  }

  if (!round) {
    app.innerHTML = renderVoterMessage("This QR is expired", "Wait for the next round and scan the new QR code.");
    return;
  }

  if (round.status !== "open") {
    app.innerHTML = renderVoterMessage("Voting is closed", `${round.position} is no longer accepting ballots.`);
    return;
  }

  if (submitted) {
    app.innerHTML = renderVoterMessage("Vote submitted", `Your ${round.position} ballot has been recorded.`);
    return;
  }

  app.innerHTML = `
    <main class="voter-card">
      <p class="eyebrow">${escapeHtml(title)}</p>
      <h1>${escapeHtml(round.position)}</h1>
      <p class="muted">Choose one candidate, then submit your ballot.</p>

      <form id="vote-form">
        <label class="field">
          Name or section <span>optional</span>
          <input id="voter-name" maxlength="80" autocomplete="name" placeholder="Optional">
        </label>
        <div class="mobile-candidates">
          ${round.candidates.map((candidate) => `
            <label class="mobile-choice">
              <input type="radio" name="candidate" value="${escapeAttr(candidate.id)}" required>
              <span>
                <strong>${escapeHtml(candidate.name)}</strong>
                <small>${candidate.positions.map(escapeHtml).join(" / ")}</small>
              </span>
            </label>
          `).join("")}
        </div>
        <button class="button primary wide" type="submit" ${busy ? "disabled" : ""}>Submit Vote</button>
        <p id="vote-status" class="status-line" role="status"></p>
      </form>
    </main>
  `;

  document.querySelector("#vote-form").addEventListener("submit", submitVote);
}

function renderVoterMessage(title, message) {
  return `
    <main class="voter-card message-card">
      <p class="eyebrow">${escapeHtml(electionTitle())}</p>
      <h1>${escapeHtml(title)}</h1>
      <p class="muted">${escapeHtml(message)}</p>
    </main>
  `;
}

async function submitVote(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const candidateId = data.get("candidate");
  const status = document.querySelector("#vote-status");
  if (!candidateId) return;

  busy = true;
  status.textContent = "Submitting...";
  try {
    await post("/api/vote", {
      token: voteToken,
      candidateId,
      voterName: valueOf("#voter-name")
    }, false);
    localStorage.setItem(voteStorageKey(), "1");
    renderVoter();
  } catch (error) {
    status.textContent = error.message;
    busy = false;
  }
}

async function post(url, body, shouldRender = true) {
  const headers = { "Content-Type": "application/json" };
  if (url !== "/api/vote") {
    Object.assign(headers, adminHeaders());
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Request failed.");
    error.status = response.status;
    if (response.status === 401 && url !== "/api/vote") {
      sessionStorage.removeItem(ADMIN_KEY_STORAGE);
      localStorage.removeItem(ADMIN_KEY_STORAGE);
      adminKey = "";
      operatorSessionReady = false;
      renderAdminGate(error.message);
    }
    throw error;
  }
  if (data && ("currentRound" in data || Array.isArray(data.rounds))) {
    state = data;
  }
  if (shouldRender) render();
  return data;
}

async function fetchJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!isVoterView && url.startsWith("/api/") && url !== "/api/meta") {
    Object.assign(headers, adminHeaders());
  }
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Could not load ${url}`);
    error.status = response.status;
    if (response.status === 401 && !isVoterView) {
      sessionStorage.removeItem(ADMIN_KEY_STORAGE);
      localStorage.removeItem(ADMIN_KEY_STORAGE);
      adminKey = "";
      operatorSessionReady = false;
      renderAdminGate(error.message);
    }
    throw error;
  }
  return data;
}

function adminHeaders() {
  return adminKey ? { "X-Admin-Key": adminKey } : {};
}

function applyTheme(theme = {}) {
  Object.entries(theme).forEach(([property, value]) => {
    if (/^--[a-z0-9-]+$/i.test(property) && /^#[0-9a-f]{3,8}$/i.test(String(value))) {
      document.documentElement.style.setProperty(property, value);
    }
  });
}

function electionTitle() {
  const base = state?.title || "Club Leadership Election";
  return state?.season ? `${base} ${state.season}` : base;
}

function selectBaseUrl() {
  const override = normalizeBaseUrl(publicBaseUrl || meta?.publicBaseUrl || "");
  if (override) return override;

  const urls = meta?.urls || [location.origin];
  const host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return urls.find((url) => !url.includes("localhost") && !url.includes("127.0.0.1")) || location.origin;
  }
  return location.origin;
}

function connectionNote() {
  const override = normalizeBaseUrl(publicBaseUrl || meta?.publicBaseUrl || "");
  if (override) {
    return `QR codes are using ${override}.`;
  }

  const selected = selectBaseUrl();
  if (selected.includes("localhost") || selected.includes("127.0.0.1")) {
    return "QR codes are local only. Use a public tunnel URL for voters off-network.";
  }

  return `QR codes are using ${selected}. This usually works only on the same Wi-Fi/LAN.`;
}

function normalizeBaseUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function statusLabel(status, tieBreak = false) {
  const prefix = tieBreak ? "Tie-break " : "";
  const labels = {
    pending: "Ready",
    open: `${prefix}Voting Open`,
    closed: `${prefix}Voting Closed`,
    qna: "2-minute Q&A",
    confirmed: "Confirmed",
    skipped: "Skipped",
    complete: "Complete"
  };
  return labels[status] || status;
}

function updateCountdowns() {
  document.querySelectorAll("[data-countdown]").forEach((node) => {
    node.textContent = timeRemaining(node.dataset.countdown);
  });
}

function timeRemaining(iso) {
  if (!iso) return "2:00";
  const ms = Math.max(0, new Date(iso).getTime() - Date.now());
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function voteStorageKey() {
  return `club-election-voted-${voteToken}`;
}

function on(selector, event, handler) {
  const node = document.querySelector(selector);
  if (node) node.addEventListener(event, handler);
}

function valueOf(selector) {
  return document.querySelector(selector)?.value || "";
}

function downloadJson(filename, value) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function safeFilename(value) {
  return String(value || "election")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "election";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function renderQrCode(target, text) {
  const matrix = makeQrMatrix(text);
  const border = 4;
  const size = matrix.length + border * 2;
  const dark = [];

  matrix.forEach((row, y) => {
    row.forEach((cell, x) => {
      if (cell) dark.push(`M${x + border},${y + border}h1v1h-1z`);
    });
  });

  target.innerHTML = `
    <svg viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code" shape-rendering="crispEdges">
      <rect width="${size}" height="${size}" fill="#fff"></rect>
      <path d="${dark.join("")}" fill="#111"></path>
    </svg>
  `;
}

function makeQrMatrix(text) {
  const version = 4;
  const size = version * 4 + 17;
  const dataCodewords = 80;
  const eccCodewords = 20;
  const bytes = [...new TextEncoder().encode(text)];
  if (bytes.length > 78) {
    throw new Error("Voting link is too long for the built-in QR code. Use the text link instead.");
  }

  const dataBits = [];
  appendBits(dataBits, 0b0100, 4);
  appendBits(dataBits, bytes.length, 8);
  bytes.forEach((byte) => appendBits(dataBits, byte, 8));
  appendBits(dataBits, 0, Math.min(4, dataCodewords * 8 - dataBits.length));
  while (dataBits.length % 8) dataBits.push(0);

  const data = [];
  for (let i = 0; i < dataBits.length; i += 8) {
    data.push(bitsToByte(dataBits.slice(i, i + 8)));
  }
  for (let pad = 0xec; data.length < dataCodewords; pad ^= 0xfd) {
    data.push(pad);
  }

  const codewords = [...data, ...reedSolomonRemainder(data, eccCodewords)];
  const base = createQrBase(size);
  const bits = [];
  codewords.forEach((codeword) => appendBits(bits, codeword, 8));
  placeDataBits(base.modules, base.functionModules, bits);

  let best = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const modules = base.modules.map((row) => row.slice());
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!base.functionModules[y][x] && qrMask(mask, x, y)) {
          modules[y][x] = !modules[y][x];
        }
      }
    }
    drawFormatBits(modules, mask);
    const score = qrPenalty(modules);
    if (!best || score < best.score) best = { modules, score };
  }
  return best.modules;
}

function appendBits(target, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) {
    target.push(Boolean((value >>> i) & 1));
  }
}

function bitsToByte(bits) {
  return bits.reduce((value, bit) => (value << 1) | (bit ? 1 : 0), 0);
}

function createQrBase(size) {
  const modules = Array.from({ length: size }, () => Array(size).fill(false));
  const functionModules = Array.from({ length: size }, () => Array(size).fill(false));

  const set = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = Boolean(dark);
    functionModules[y][x] = true;
  };

  const reserve = (x, y) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    functionModules[y][x] = true;
  };

  const finder = (left, top) => {
    for (let y = -1; y <= 7; y += 1) {
      for (let x = -1; x <= 7; x += 1) {
        const xx = left + x;
        const yy = top + y;
        const inPattern = x >= 0 && x <= 6 && y >= 0 && y <= 6;
        const dark = inPattern && (x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4));
        set(xx, yy, dark);
      }
    }
  };

  finder(0, 0);
  finder(size - 7, 0);
  finder(0, size - 7);

  for (let i = 8; i < size - 8; i += 1) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }

  for (let y = -2; y <= 2; y += 1) {
    for (let x = -2; x <= 2; x += 1) {
      const distance = Math.max(Math.abs(x), Math.abs(y));
      set(size - 7 + x, size - 7 + y, distance === 2 || distance === 0);
    }
  }

  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      reserve(8, i);
      reserve(i, 8);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    reserve(8, i);
    reserve(i, 8);
  }
  set(8, size - 8, true);

  return { modules, functionModules };
}

function placeDataBits(modules, functionModules, bits) {
  const size = modules.length;
  let bitIndex = 0;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let vertical = 0; vertical < size; vertical += 1) {
      const y = upward ? size - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = right - offset;
        if (functionModules[y][x]) continue;
        modules[y][x] = bitIndex < bits.length ? bits[bitIndex] : false;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }
}

function drawFormatBits(modules, mask) {
  const size = modules.length;
  const bits = formatBits(mask);
  const bit = (index) => Boolean((bits >>> index) & 1);
  const set = (x, y, dark) => {
    modules[y][x] = dark;
  };

  for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));

  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

function formatBits(mask) {
  const errorCorrectionLow = 1;
  const data = (errorCorrectionLow << 3) | mask;
  let remainder = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((remainder >>> i) & 1) {
      remainder ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

function qrMask(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return false;
  }
}

function qrPenalty(modules) {
  const size = modules.length;
  let penalty = 0;

  const scoreLine = (line) => {
    let score = 0;
    let runColor = line[0];
    let runLength = 1;
    for (let i = 1; i < line.length; i += 1) {
      if (line[i] === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) score += runLength - 2;
        runColor = line[i];
        runLength = 1;
      }
    }
    if (runLength >= 5) score += runLength - 2;
    return score;
  };

  for (let y = 0; y < size; y += 1) penalty += scoreLine(modules[y]);
  for (let x = 0; x < size; x += 1) penalty += scoreLine(modules.map((row) => row[x]));

  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = modules[y][x];
      if (modules[y][x + 1] === color && modules[y + 1][x] === color && modules[y + 1][x + 1] === color) {
        penalty += 3;
      }
    }
  }

  const patternA = "10111010000";
  const patternB = "00001011101";
  const lineBits = (line) => line.map((cell) => cell ? "1" : "0").join("");
  for (let y = 0; y < size; y += 1) {
    const row = lineBits(modules[y]);
    for (let i = 0; i <= row.length - 11; i += 1) {
      const slice = row.slice(i, i + 11);
      if (slice === patternA || slice === patternB) penalty += 40;
    }
  }
  for (let x = 0; x < size; x += 1) {
    const column = lineBits(modules.map((row) => row[x]));
    for (let i = 0; i <= column.length - 11; i += 1) {
      const slice = column.slice(i, i + 11);
      if (slice === patternA || slice === patternB) penalty += 40;
    }
  }

  const dark = modules.flat().filter(Boolean).length;
  const percent = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return penalty;
}

function reedSolomonRemainder(data, degree) {
  const generator = reedSolomonGenerator(degree);
  const remainder = Array(degree).fill(0);

  data.forEach((byte) => {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    for (let i = 0; i < degree; i += 1) {
      remainder[i] ^= gfMultiply(generator[i], factor);
    }
  });

  return remainder;
}

function reedSolomonGenerator(degree) {
  let result = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = Array(result.length + 1).fill(0);
    const root = gfPow(2, i);
    result.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= gfMultiply(coefficient, root);
    });
    result = next;
  }
  return result.slice(1);
}

function gfPow(value, power) {
  let result = 1;
  for (let i = 0; i < power; i += 1) {
    result = gfMultiply(result, value);
  }
  return result;
}

function gfMultiply(left, right) {
  let result = 0;
  let a = left;
  let b = right;
  while (b > 0) {
    if (b & 1) result ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>>= 1;
  }
  return result & 0xff;
}
