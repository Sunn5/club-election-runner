const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;
const CONFIG = loadConfig();
const APP_TITLE = stringSetting(process.env.ELECTION_TITLE, CONFIG.title, "Club Leadership Election");
const ORGANIZATION = stringSetting(process.env.CLUB_NAME, CONFIG.organization, "Your Club");
const SEASON = stringSetting(process.env.ELECTION_SEASON, CONFIG.season, new Date().getFullYear().toString());
const POSITION_ORDER = parsePositionList(process.env.POSITION_ORDER || CONFIG.positions || []);
const PUBLIC_BASE_URL = normalizeBaseUrl(process.env.PUBLIC_BASE_URL || CONFIG.publicBaseUrl || "");
const ADMIN_KEY = String(process.env.ADMIN_KEY || "").trim();
const ADMIN_COOKIE = "club_election_operator";
const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
const THEME = normalizeTheme(CONFIG.theme || {});

const FALLBACK_FLOW = `President: Candidate A, Candidate B
Vice President: Candidate C, Candidate D
Treasurer: Candidate E, Candidate F
Secretary: Candidate G, Candidate H`;

const DEFAULT_FLOW = normalizeFlow(process.env.DEFAULT_FLOW || CONFIG.defaultFlow || FALLBACK_FLOW);
const electionSettings = {
  title: APP_TITLE,
  organization: ORGANIZATION,
  season: SEASON
};

let election = createElection(DEFAULT_FLOW);
const eventClients = new Set();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && url.pathname === "/events") {
      if (!requireAdmin(req, res, url)) return;
      return handleEvents(req, res);
    }

    if (url.pathname.startsWith("/api/")) {
      return await handleApi(req, res, url);
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/v" || url.pathname === "/vote")) {
      return serveFile(res, "index.html");
    }

    if (req.method === "GET") {
      const safePath = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
      const filePath = safePath === "/" ? "index.html" : safePath.slice(1);
      return serveFile(res, filePath);
    }

    sendJson(res, 405, { error: "Method not allowed" });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
});

if (require.main === module) {
  startServer();
}

function startServer() {
  return new Promise((resolve) => {
    server.listen(PORT, "0.0.0.0", () => {
      const urls = localUrls();
      console.log(`${APP_TITLE} runner listening on ${urls[0]}`);
      if (ADMIN_KEY) console.log("Operator API protection is enabled.");
      urls.slice(1).forEach((url) => console.log(`LAN option: ${url}`));
      resolve(server);
    });
  });
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/meta") {
    return sendJson(res, 200, {
      urls: localUrls(),
      port: PORT,
      publicBaseUrl: PUBLIC_BASE_URL,
      adminRequired: Boolean(ADMIN_KEY),
      theme: THEME
    });
  }

  if (req.method === "GET" && url.pathname === "/api/vote-state") {
    return sendJson(res, 200, publicVoteState(url.searchParams.get("t") || ""));
  }

  if (req.method === "GET" && url.pathname === "/api/state") {
    if (!requireAdmin(req, res, url)) return;
    return sendJson(res, 200, snapshot());
  }

  if (req.method === "GET" && url.pathname === "/api/export") {
    if (!requireAdmin(req, res, url)) return;
    return sendJson(res, 200, exportElection());
  }

  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  const body = await readBody(req);

  if (url.pathname === "/api/operator-session") {
    if (!ADMIN_KEY) {
      return sendJson(res, 200, { ok: true });
    }
    if (!isAdminKey(body.adminKey)) {
      return sendJson(res, 401, { error: "Operator key required." });
    }
    setAdminSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  if (url.pathname !== "/api/vote" && !requireAdmin(req, res, url)) return;

  if (url.pathname === "/api/settings") {
    const nextSettings = normalizeSettings({
      title: body.title,
      organization: body.organization,
      season: body.season
    });
    Object.assign(electionSettings, nextSettings);
    election.title = electionSettings.title;
    election.organization = electionSettings.organization;
    election.season = electionSettings.season;
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/config") {
    const flowText = String(body.flowText || "").trim();
    if (!flowText) {
      return sendJson(res, 400, { error: "Flowchart text is required." });
    }
    election = createElection(flowText);
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/reset") {
    election = createElection(DEFAULT_FLOW);
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/open") {
    const round = currentRound();
    if (!round) return sendJson(res, 400, { error: "Election is complete." });
    round.status = "open";
    round.token = makeToken();
    round.votes = [];
    round.openedAt = now();
    round.closedAt = null;
    round.winnerId = null;
    round.tieCandidateIds = null;
    round.tieBreak = false;
    round.qnaEndsAt = null;
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/close") {
    const round = currentRound();
    if (!round || round.status !== "open") {
      return sendJson(res, 400, { error: "No open round to close." });
    }
    round.status = "closed";
    round.closedAt = now();
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/reopen") {
    const round = currentRound();
    if (!round) return sendJson(res, 400, { error: "Election is complete." });
    round.status = "open";
    round.token = makeToken();
    round.openedAt = now();
    round.closedAt = null;
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/clear") {
    const round = currentRound();
    if (!round) return sendJson(res, 400, { error: "Election is complete." });
    round.votes = [];
    round.winnerId = null;
    round.closedAt = null;
    round.status = "pending";
    round.token = null;
    round.tieCandidateIds = null;
    round.tieBreak = false;
    round.qnaEndsAt = null;
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/qna") {
    const round = currentRound();
    if (!round || round.status !== "closed") {
      return sendJson(res, 400, { error: "Close the tied round before starting Q&A." });
    }
    const tieCandidateIds = tiedCandidateIds(round);
    if (tieCandidateIds.length < 2) {
      return sendJson(res, 400, { error: "This round is not tied." });
    }
    round.status = "qna";
    round.tieCandidateIds = tieCandidateIds;
    round.qnaEndsAt = new Date(Date.now() + 120000).toISOString();
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/tiebreak") {
    const round = currentRound();
    if (!round || !round.tieCandidateIds?.length) {
      return sendJson(res, 400, { error: "No tie-break candidates are available." });
    }
    round.status = "open";
    round.token = makeToken();
    round.votes = [];
    round.tieBreak = true;
    round.openedAt = now();
    round.closedAt = null;
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/round/confirm") {
    const round = currentRound();
    const candidateId = String(body.candidateId || "");
    const eligibleIds = eligibleCandidates(round?.position || "").map((candidate) => candidate.id);
    if (!round || !eligibleIds.includes(candidateId)) {
      return sendJson(res, 400, { error: "Choose an eligible winner." });
    }
    round.status = "confirmed";
    round.winnerId = candidateId;
    round.confirmedAt = now();
    election.winners[round.position] = candidateId;
    advanceRound();
    broadcast();
    return sendJson(res, 200, snapshot());
  }

  if (url.pathname === "/api/vote") {
    const round = currentRound();
    const token = String(body.token || "");
    const candidateId = String(body.candidateId || "");
    const voterName = String(body.voterName || "").trim().slice(0, 80);
    const allowed = round ? eligibleCandidates(round.position).map((candidate) => candidate.id) : [];
    if (!round || round.status !== "open" || token !== round.token) {
      return sendJson(res, 400, { error: "This voting link is not active." });
    }
    if (!allowed.includes(candidateId)) {
      return sendJson(res, 400, { error: "Choose a candidate from the current round." });
    }
    round.votes.push({
      id: crypto.randomUUID(),
      candidateId,
      voterName,
      submittedAt: now()
    });
    broadcast();
    return sendJson(res, 200, { ok: true, voteCount: round.votes.length });
  }

  return sendJson(res, 404, { error: "Unknown API route." });
}

function createElection(flowText) {
  const config = parseFlowText(flowText);
  const rounds = config.positions.map((position) => ({
    position,
    status: "pending",
    token: null,
    votes: [],
    winnerId: null,
    openedAt: null,
    closedAt: null,
    confirmedAt: null,
    tieCandidateIds: null,
    tieBreak: false,
    qnaEndsAt: null
  }));

  return {
    title: electionSettings.title,
    organization: electionSettings.organization,
    season: electionSettings.season,
    flowText,
    positions: config.positions,
    candidates: config.candidates,
    roundIndex: 0,
    rounds,
    winners: {},
    createdAt: now()
  };
}

function parseFlowText(flowText) {
  const byPosition = new Map();
  const positionOrder = [];

  const ensurePosition = (rawPosition) => {
    const position = normalizePosition(rawPosition, positionOrder);
    if (!position) return "";
    if (!byPosition.has(position)) {
      byPosition.set(position, new Set());
      positionOrder.push(position);
    }
    return position;
  };

  const text = String(flowText || "");

  collectCandidateLines(text, ensurePosition, byPosition);
  collectRoundLabels(text, ensurePosition, byPosition);

  if ([...byPosition.values()].every((names) => names.size === 0)) {
    collectCandidateLines(FALLBACK_FLOW, ensurePosition, byPosition);
  }

  const positions = positionOrder.filter((position) => byPosition.get(position)?.size);
  const candidateMap = new Map();
  positions.forEach((position) => {
    [...byPosition.get(position)].forEach((name) => {
      const key = name.toLowerCase();
      if (!candidateMap.has(key)) {
        candidateMap.set(key, { id: slugify(name), name, positions: [] });
      }
      const candidate = candidateMap.get(key);
      if (!candidate.positions.includes(position)) candidate.positions.push(position);
    });
  });

  return {
    positions,
    candidates: [...candidateMap.values()].sort((a, b) => a.name.localeCompare(b.name))
  };
}

function collectCandidateLines(text, ensurePosition, byPosition) {
  const simpleLine = /^\s*([A-Za-z0-9 &/.'()-]+)\s*:\s*(.+?)\s*$/gm;
  for (const match of String(text || "").matchAll(simpleLine)) {
    const position = ensurePosition(match[1]);
    if (position) addNames(byPosition, position, match[2]);
  }
}

function collectRoundLabels(text, ensurePosition, byPosition) {
  const roundLabel = /Round\s+\d+\s*:\s*([^<"\]\n]+)([\s\S]*?)(?:"|\])/g;
  for (const match of String(text || "").matchAll(roundLabel)) {
    const position = ensurePosition(match[1]);
    if (!position) continue;
    const labelTail = match[2].split(/\]\s*-->|"\s*-->|"\s*$/)[0];
    addNames(byPosition, position, labelTail);
  }
}

function addNames(byPosition, position, rawText) {
  const names = String(rawText || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\bCandidates?:/gi, "")
    .replace(/\bCandidate:/gi, "")
    .split(/[\n,;]+/)
    .map((part) => part.replace(/^\s*\+\s*/, "").replace(/\s+if\b.*$/i, "").trim())
    .map((part) => part.replace(/\b(wins?|unopposed|Election Complete|Round \d+)\b.*$/i, "").trim())
    .filter((part) => /^[A-Za-z][A-Za-z0-9 .'-]{1,80}$/.test(part));

  if (!byPosition.has(position)) byPosition.set(position, new Set());
  names.forEach((name) => byPosition.get(position).add(titleCaseName(name)));
}

function normalizePosition(value, knownPositions = []) {
  const label = normalizePositionLabel(value);
  if (!label) return "";

  const key = positionKey(label);
  const known = [...knownPositions, ...POSITION_ORDER].find((position) => positionKey(position) === key);
  return known || label;
}

function normalizePositionLabel(value) {
  const label = String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^\s*round\s+\d+\s*:\s*/i, "")
    .trim();
  if (!/^[A-Za-z][A-Za-z0-9 &/.'()-]{1,80}$/.test(label)) return "";
  return titleCasePhrase(label);
}

function positionKey(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function titleCasePhrase(value) {
  return String(value || "")
    .trim()
    .split(/\s+/)
    .map((part) => part.split("-").map(capitalizeWord).join("-"))
    .join(" ");
}

function titleCaseName(name) {
  return String(name)
    .trim()
    .split(/\s+/)
    .map((part) => part ? part.split("-").map(capitalizeWord).join("-") : part)
    .join(" ")
    .replace(/\bXu\b/g, "Xu")
    .replace(/\bSu\b/g, "Su")
    .replace(/\bLi\b/g, "Li");
}

function capitalizeWord(part) {
  return part ? part[0].toUpperCase() + part.slice(1) : part;
}

function snapshot() {
  const round = currentRound();
  return {
    title: election.title,
    organization: election.organization,
    season: election.season,
    flowText: election.flowText,
    positions: election.positions,
    candidates: election.candidates,
    roundIndex: election.roundIndex,
    isComplete: election.roundIndex >= election.rounds.length,
    rounds: election.rounds.map((item) => ({
      ...item,
      token: item.status === "open" ? item.token : null
    })),
    currentRound: round ? enrichRound(round) : null,
    winners: winnerList()
  };
}

function publicVoteState(token) {
  const round = currentRound();
  const tokenMatches = round?.token && token === round.token;
  return {
    title: election.title,
    organization: election.organization,
    season: election.season,
    roundIndex: election.roundIndex,
    currentRound: tokenMatches ? publicRound(round) : null
  };
}

function publicRound(round) {
  return {
    position: round.position,
    status: round.status,
    tieBreak: round.tieBreak,
    qnaEndsAt: round.qnaEndsAt,
    candidates: eligibleCandidates(round.position).map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      positions: candidate.positions
    }))
  };
}

function enrichRound(round) {
  const candidates = eligibleCandidates(round.position);
  const results = tally(round, candidates);
  return {
    ...round,
    token: round.status === "open" ? round.token : null,
    candidates,
    results,
    voteCount: round.votes.length,
    tieCandidateIds: round.tieCandidateIds || tiedCandidateIds(round, candidates)
  };
}

function exportElection() {
  return {
    exportedAt: now(),
    election: snapshot(),
    rawRounds: election.rounds
  };
}

function currentRound() {
  return election.rounds[election.roundIndex] || null;
}

function eligibleCandidates(position) {
  const wonCandidateIds = new Set(Object.values(election.winners));
  const round = currentRound();
  const overrideIds = round?.position === position && round.tieBreak && round.tieCandidateIds?.length
    ? new Set(round.tieCandidateIds)
    : null;

  return election.candidates
    .filter((candidate) => candidate.positions.includes(position))
    .filter((candidate) => !wonCandidateIds.has(candidate.id))
    .filter((candidate) => !overrideIds || overrideIds.has(candidate.id));
}

function tally(round, candidates = eligibleCandidates(round.position)) {
  const counts = new Map(candidates.map((candidate) => [candidate.id, 0]));
  round.votes.forEach((vote) => {
    if (counts.has(vote.candidateId)) {
      counts.set(vote.candidateId, counts.get(vote.candidateId) + 1);
    }
  });

  return candidates
    .map((candidate) => ({
      ...candidate,
      votes: counts.get(candidate.id) || 0
    }))
    .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
}

function tiedCandidateIds(round, candidates = eligibleCandidates(round.position)) {
  const results = tally(round, candidates);
  if (results.length < 2) return [];
  const topVotes = results[0].votes;
  if (topVotes === 0) return [];
  const tied = results.filter((result) => result.votes === topVotes);
  return tied.length > 1 ? tied.map((candidate) => candidate.id) : [];
}

function winnerList() {
  return Object.entries(election.winners).map(([position, candidateId]) => ({
    position,
    candidate: election.candidates.find((item) => item.id === candidateId) || null
  }));
}

function advanceRound() {
  election.roundIndex += 1;
  while (election.roundIndex < election.rounds.length) {
    const round = election.rounds[election.roundIndex];
    if (eligibleCandidates(round.position).length > 0) break;
    round.status = "skipped";
    round.confirmedAt = now();
    election.roundIndex += 1;
  }
}

function handleEvents(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive"
  });
  res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
  eventClients.add(res);
  req.on("close", () => eventClients.delete(res));
}

function broadcast() {
  const data = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const client of eventClients) {
    client.write(data);
  }
}

function requireAdmin(req, res, url) {
  if (!ADMIN_KEY) return true;
  if (isAdminRequest(req, url)) return true;
  if (isAdminSession(req)) return true;
  sendJson(res, 401, { error: "Operator key required." });
  return false;
}

function isAdminRequest(req, url) {
  const provided = String(req.headers["x-admin-key"] || "");
  return isAdminKey(provided);
}

function isAdminKey(value) {
  const provided = String(value || "");
  if (!provided) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(ADMIN_KEY);
  return providedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

function setAdminSessionCookie(req, res) {
  const token = createAdminSessionToken();
  const secure = isSecureRequest(req) ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${ADMIN_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ADMIN_SESSION_MAX_AGE_SECONDS}${secure}`
  );
}

function createAdminSessionToken() {
  const issuedAt = Date.now().toString(36);
  const signature = signAdminSession(issuedAt);
  return `${issuedAt}.${signature}`;
}

function isAdminSession(req) {
  const token = cookieValue(req, ADMIN_COOKIE);
  if (!token) return false;
  const [issuedAt, signature] = token.split(".");
  if (!issuedAt || !signature) return false;
  const issuedAtMs = Number.parseInt(issuedAt, 36);
  if (!Number.isFinite(issuedAtMs)) return false;
  if (Date.now() - issuedAtMs > ADMIN_SESSION_MAX_AGE_SECONDS * 1000) return false;
  const expected = signAdminSession(issuedAt);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return providedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

function signAdminSession(value) {
  return crypto.createHmac("sha256", ADMIN_KEY).update(value).digest("base64url");
}

function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || "").split(/;\s*/);
  const prefix = `${name}=`;
  const found = cookies.find((cookie) => cookie.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : "";
}

function isSecureRequest(req) {
  return Boolean(req.socket.encrypted) || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function serveFile(res, filePath) {
  const fullPath = path.resolve(ROOT, filePath);
  const insideRoot = fullPath === ROOT || fullPath.startsWith(`${ROOT}${path.sep}`);
  if (!insideRoot || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return sendJson(res, 404, { error: "Not found" });
  }
  const ext = path.extname(fullPath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  };
  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
  fs.createReadStream(fullPath).pipe(res);
}

function sendJson(res, statusCode, value) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function localUrls() {
  const urls = [`http://localhost:${PORT}`];
  const interfaces = os.networkInterfaces();
  Object.values(interfaces).flat().forEach((item) => {
    if (item && item.family === "IPv4" && !item.internal) {
      urls.push(`http://${item.address}:${PORT}`);
    }
  });
  return [...new Set(urls)];
}

function normalizeBaseUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function loadConfig() {
  const configPath = process.env.ELECTION_CONFIG
    ? path.resolve(process.env.ELECTION_CONFIG)
    : path.join(ROOT, "election.config.json");
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    console.warn(`Could not load election config at ${configPath}: ${error.message}`);
    return {};
  }
}

function stringSetting(envValue, configValue, fallback) {
  return String(envValue || configValue || fallback).trim();
}

function normalizeSettings(settings) {
  return {
    title: boundedText(settings.title, electionSettings.title, 100),
    organization: boundedText(settings.organization, electionSettings.organization, 80),
    season: boundedText(settings.season, electionSettings.season, 24)
  };
}

function boundedText(value, fallback, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, maxLength);
}

function parsePositionList(value) {
  if (Array.isArray(value)) {
    return value.map(normalizePositionLabel).filter(Boolean);
  }
  return String(value || "")
    .split(/[\n,]+/)
    .map(normalizePositionLabel)
    .filter(Boolean);
}

function normalizeFlow(value) {
  return String(value || "").replace(/\\n/g, "\n").trim() || FALLBACK_FLOW;
}

function normalizeTheme(theme) {
  const allowed = {
    primary: "--primary",
    primaryDark: "--primary-dark",
    accent: "--gold",
    success: "--teal",
    background: "--paper",
    ink: "--ink"
  };
  const normalized = {};
  Object.entries(allowed).forEach(([key, variable]) => {
    const color = String(theme[key] || "").trim();
    if (/^#[0-9a-f]{3,8}$/i.test(color)) {
      normalized[variable] = color;
    }
  });
  return normalized;
}

function makeToken() {
  return crypto.randomBytes(5).toString("hex");
}

function now() {
  return new Date().toISOString();
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "candidate";
}

module.exports = {
  server,
  startServer
};
