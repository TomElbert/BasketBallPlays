"use strict";

const $ = (selector) => document.querySelector(selector);
const svg = $("#court");
const teamView = document.documentElement.classList.contains("team-view");
const storageKey = "playbook.plays.v1";
const themeKey = "playbook.theme";
const types = ["cut", "pass", "dribble", "screen", "shot"];
const outsideMargin = .14;
const players = [
  ...[1, 2, 3, 4, 5].map((n) => ({ id: `o${n}`, label: String(n), team: "offense" })),
  ...[1, 2, 3, 4, 5].map((n) => ({ id: `d${n}`, label: String(n), team: "defense" }))
];
const positions = (rows) => Object.fromEntries(rows.map(([id, x, y]) => [id, { x, y }]));
const defaultPlay = {
  version: 1,
  id: "horns-set",
  name: "Horns Set",
  category: "Half court offense",
  description: "A classic set with options on both sides.",
  courtType: "half",
  showDefense: false,
  players,
  steps: [
    { duration: 1.5, positions: positions([["o1",.5,.84],["o2",.13,.53],["o3",.87,.53],["o4",.34,.4],["o5",.66,.4],["d1",.5,.73],["d2",.22,.52],["d3",.78,.52],["d4",.38,.33],["d5",.62,.33]]), ball: {x:.54,y:.82}, annotations: [{type:"dribble",from:{x:.5,y:.79},to:{x:.46,y:.61}},{type:"screen",from:{x:.34,y:.4},to:{x:.42,y:.53}}] },
    { duration: 1.5, positions: positions([["o1",.43,.57],["o2",.13,.53],["o3",.87,.53],["o4",.39,.5],["o5",.66,.4],["d1",.48,.61],["d2",.22,.52],["d3",.78,.52],["d4",.37,.42],["d5",.62,.33]]), ball: {x:.47,y:.55}, annotations: [{type:"pass",from:{x:.43,y:.55},to:{x:.7,y:.4}},{type:"cut",from:{x:.39,y:.5},to:{x:.48,y:.19}}] },
    { duration: 1.5, positions: positions([["o1",.43,.57],["o2",.13,.53],["o3",.87,.53],["o4",.48,.19],["o5",.7,.4],["d1",.48,.61],["d2",.22,.52],["d3",.78,.52],["d4",.44,.27],["d5",.62,.33]]), ball: {x:.66,y:.4}, annotations: [{type:"shot",from:{x:.7,y:.4},to:{x:.5,y:.12}}] }
  ]
};

let play = structuredClone(defaultPlay);
let currentStep = 0;
let tool = "select";
let pendingPoint = null;
let dragging = null;
let selectedAnnotation = null;
let selectionStep = 0;
let selectionPlay = play;
let selectedPlayerId = play.players[0].id;
let photoRequest = 0;
let playing = false;
let animationFrame = null;
let transitionStart = null;
let transitionProgress = 0;
let playbackMode = "continuous";
let dirty = true;
let manifestRequest = 0;
let toastTimer;
let undoHistory = [];
let editingPlayName = false;

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("show"), 4000);
}
function setDirty(value = true) {
  dirty = value;
  $("#save-state").textContent = dirty ? "UNSAVED" : "SAVED LOCALLY";
}
function copy(value) { return structuredClone(value); }
function rememberUndo() {
  undoHistory.push({play:copy(play), currentStep});
  if (undoHistory.length > 40) undoHistory.shift();
  $("#undo").disabled = false;
}
function undo() {
  if (!undoHistory.length) { toast("Nothing to undo."); return; }
  pause();
  photoRequest++;
  const previous = undoHistory.pop();
  play = previous.play;
  currentStep = previous.currentStep;
  pendingPoint = null;
  dragging = null;
  selectedAnnotation = null;
  editingPlayName = false;
  $("#undo").disabled = !undoHistory.length;
  setDirty();
  render();
}
function clamp(value) {
  const margin = play.showOutOfBounds ? outsideMargin : 0;
  return Math.max(.025-margin, Math.min(.975+margin, value));
}
function uid() { return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `play-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`; }
function escapeText(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]); }

function validatePlay(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("The play must be a JSON object.");
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 100) throw new Error("The play needs a name (up to 100 characters).");
  if (!["half", "full"].includes(input.courtType)) throw new Error("courtType must be half or full.");
  if (input.showOutOfBounds !== undefined && typeof input.showOutOfBounds !== "boolean") throw new Error("showOutOfBounds must be true or false.");
  if (!Array.isArray(input.players) || !input.players.length || input.players.length > 30) throw new Error("The play must have between 1 and 30 players.");
  const ids = new Set();
  const cleanPlayers = input.players.map((player) => {
    if (!player || typeof player.id !== "string" || !/^[a-zA-Z0-9_-]{1,40}$/.test(player.id) || ids.has(player.id) || typeof player.label !== "string" || !player.label.trim() || player.label.length > 100 || !["offense", "defense"].includes(player.team)) throw new Error("Each player needs a unique ID, a label of up to 100 characters, and an offense or defense team.");
    ids.add(player.id);
    const clean = { id: player.id, label: player.label, team: player.team };
    if (player.photo !== undefined) {
      if (typeof player.photo !== "string" || player.photo.length > 120000 || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(player.photo)) throw new Error("A player photo must be a small embedded JPEG, PNG, or WebP image.");
      clean.photo = player.photo;
    }
    return clean;
  });
  function point(value) {
    const margin = input.showOutOfBounds ? outsideMargin : 0;
    if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y) || value.x < -margin || value.x > 1+margin || value.y < -margin || value.y > 1+margin) throw new Error("Positions must be within the court and any enabled sideline / baseline space.");
    return {x:value.x, y:value.y};
  }
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 100) throw new Error("A play must contain between 1 and 100 steps.");
  const steps = input.steps.map((step) => {
    if (!step || !Number.isFinite(step.duration) || step.duration < .1 || step.duration > 60 || !step.positions || typeof step.positions !== "object") throw new Error("Each step needs positions and a duration between 0.1 and 60 seconds.");
    const cleanPositions = {};
    for (const player of cleanPlayers) cleanPositions[player.id] = point(step.positions[player.id]);
    if (!Array.isArray(step.annotations) || step.annotations.length > 200) throw new Error("Each step needs an annotations array (maximum 200).");
    const annotations = step.annotations.map((annotation) => {
      if (!annotation || !types.includes(annotation.type)) throw new Error("An annotation has an unknown action type.");
      const clean = {type:annotation.type, from:point(annotation.from), to:point(annotation.to)};
      if (annotation.via !== undefined) clean.via = point(annotation.via);
      if (annotation.shape !== undefined) {
        if (!["angle", "curve"].includes(annotation.shape)) throw new Error("A marking has an unknown line shape.");
        if (annotation.shape === "curve") clean.shape = "curve";
      }
      if (annotation.fromPlayerId !== undefined) {
        if (!ids.has(annotation.fromPlayerId)) throw new Error("A marking refers to an unknown player.");
        clean.fromPlayerId = annotation.fromPlayerId;
        clean.from = copy(cleanPositions[clean.fromPlayerId]);
      }
      if (annotation.toPlayerId !== undefined) {
        if (annotation.type !== "pass" || !ids.has(annotation.toPlayerId)) throw new Error("A pass refers to an unknown receiver.");
        clean.toPlayerId = annotation.toPlayerId;
        clean.to = copy(cleanPositions[clean.toPlayerId]);
      }
      return clean;
    });
    const clean = {duration:step.duration, positions:cleanPositions, ball:point(step.ball), annotations};
    if (step.ballPlayerId !== undefined) {
      if (!ids.has(step.ballPlayerId)) throw new Error("The ball refers to an unknown player.");
      clean.ballPlayerId = step.ballPlayerId;
    }
    return clean;
  });
  return {
    version: 1,
    id: typeof input.id === "string" && input.id.length <= 100 && input.id ? input.id : uid(),
    name: input.name.trim(),
    category: typeof input.category === "string" ? input.category.slice(0, 100) : "",
    description: typeof input.description === "string" ? input.description.slice(0, 500) : "",
    courtType: input.courtType,
    showDefense: input.showDefense === true,
    showOutOfBounds: input.showOutOfBounds === true,
    players: cleanPlayers,
    steps
  };
}

function loadLibrary() {
  try {
    const data = localStorage.getItem(storageKey);
    if (!data) return [];
    const parsed = JSON.parse(data);
    if (!Array.isArray(parsed)) throw new Error("Library data is not a list.");
    return parsed.map(validatePlay);
  } catch (error) {
    throw new Error(`Could not read the local library: ${error.message}`);
  }
}
function saveLibrary(list) {
  try { localStorage.setItem(storageKey, JSON.stringify(list)); }
  catch (error) { throw new Error(`Could not save to this browser: ${error.message}`); }
}
function updateLibraryCount() {
  try { $("#library-count").textContent = loadLibrary().length; }
  catch (error) { $("#library-count").textContent = "!"; toast(error.message); }
}
function updatePlay(next, saved = false) {
  pause();
  photoRequest++;
  play = validatePlay(next);
  undoHistory = [];
  $("#undo").disabled = true;
  editingPlayName = false;
  currentStep = 0;
  pendingPoint = null;
  tool = "select";
  selectedPlayerId = play.players[0].id;
  setDirty(!saved);
  render();
}
function confirmReplace() {
  return !dirty || confirm("Replace the current unsaved play? Save it first if you want to keep it.");
}

function courtMarkup(height) {
  const full = height === 940;
  const end = (transform = "") => `<g ${transform ? `transform="${transform}"` : ""}>
    <path d="M170 0V190H330V0 M190 190a60 60 0 0 0 120 0" fill="none" stroke="#262b30" stroke-width="2.5"/>
    <path d="M190 190a60 60 0 0 1 120 0" fill="none" stroke="#262b30" stroke-width="2.5" stroke-dasharray="7 5"/>
    <path d="M55 0V140 A195 195 0 0 0 445 140V0" fill="none" stroke="#262b30" stroke-width="2.5"/>
    <path d="M220 40H280 M250 40V48 M160 75H170 M160 110H170 M160 145H170 M330 75H340 M330 110H340 M330 145H340" fill="none" stroke="#262b30" stroke-width="3"/>
    <circle cx="250" cy="56" r="8" fill="none" stroke="#262b30" stroke-width="2.5"/>
  </g>`;
  return `<defs>
    <marker id="arrow" markerWidth="7" markerHeight="7" refX="5.6" refY="3.5" orient="auto" markerUnits="strokeWidth"><path d="M0 0L7 3.5L0 7Z" fill="#245b9b"/></marker>
    <marker id="screen-end" markerWidth="9" markerHeight="9" refX="4.5" refY="4.5" orient="auto" markerUnits="strokeWidth"><path d="M4.5 0V9" stroke="#245b9b" stroke-width="1.3"/></marker>
    <marker id="arrow-selected" markerWidth="7" markerHeight="7" refX="5.6" refY="3.5" orient="auto" markerUnits="strokeWidth"><path d="M0 0L7 3.5L0 7Z" fill="#a74422"/></marker>
    <marker id="screen-end-selected" markerWidth="9" markerHeight="9" refX="4.5" refY="4.5" orient="auto" markerUnits="strokeWidth"><path d="M4.5 0V9" stroke="#a74422" stroke-width="1.3"/></marker>
    <clipPath id="player-photo-clip"><circle r="15"/></clipPath>
  </defs>${play.showOutOfBounds ? `<rect x="-${500*outsideMargin}" y="-${height*outsideMargin}" width="${500*(1+2*outsideMargin)}" height="${height*(1+2*outsideMargin)}" fill="#f3f5f4"/>` : ""}<rect width="500" height="${height}" fill="#ffffff"/>
  <rect x="2" y="2" width="496" height="${height-4}" fill="none" stroke="#262b30" stroke-width="3"/>
  ${end()}${full ? `${end("translate(500 940) rotate(180)")}<path d="M0 470H500" stroke="#262b30" stroke-width="2.5"/><circle cx="250" cy="470" r="60" fill="none" stroke="#262b30" stroke-width="2.5"/>` : `<path d="M190 470a60 60 0 0 1 120 0" fill="none" stroke="#262b30" stroke-width="2.5"/>`}`;
}
function annotationMarkup(annotation, height, index) {
  const points = [annotation.from, ...(annotation.via ? [annotation.via] : []), annotation.to]
    .map((point) => ({x:point.x*500, y:point.y*height}));
  let path = `M${points[0].x} ${points[0].y}`;
  if (annotation.shape === "curve" && annotation.via) {
    const [start, via, end] = points;
    const control = curveControl(start, via, end);
    if (annotation.type === "dribble") {
      const length = curveLength(start, via, end, 1, 1);
      const count = Math.max(2, Math.floor(length/12));
      for (let i=1; i<count; i++) {
        const t=i/count, point=curvePoint(start, via, end, t);
        const tangent={x:(1-t)*(control.x-start.x)+t*(end.x-control.x), y:(1-t)*(control.y-start.y)+t*(end.y-control.y)};
        const tangentLength=Math.hypot(tangent.x,tangent.y);
        const offset=i%2 ? 5 : -5;
        if (tangentLength) path += ` L${point.x-tangent.y/tangentLength*offset} ${point.y+tangent.x/tangentLength*offset}`;
        else path += ` L${point.x} ${point.y}`;
      }
      path += ` L${end.x} ${end.y}`;
    } else {
      path += ` Q${control.x} ${control.y} ${end.x} ${end.y}`;
    }
  } else for (let segment=1; segment<points.length; segment++) {
    const start = points[segment-1], end = points[segment];
    if (annotation.type === "dribble") {
      const dx = end.x-start.x, dy = end.y-start.y, length = Math.hypot(dx,dy);
      if (length > 0) {
        const count = Math.max(2, Math.floor(length/12));
        for (let i=1; i<count; i++) {
          const offset = i%2 ? 5 : -5;
          path += ` L${start.x+dx*i/count-dy/length*offset} ${start.y+dy*i/count+dx/length*offset}`;
        }
      }
    }
    path += ` L${end.x} ${end.y}`;
  }
  const dash = annotation.type === "pass" ? 'stroke-dasharray="6 5"' : annotation.type === "shot" ? 'stroke-dasharray="2 5"' : "";
  const selected = selectedAnnotation === index && !playing && !teamView;
  const marker = `${annotation.type === "screen" ? "screen-end" : "arrow"}${selected ? "-selected" : ""}`;
  const hit = !teamView && tool === "select" && !playing
    ? `<path d="${path}" fill="none" stroke="transparent" stroke-width="18" pointer-events="stroke" data-annotation="${index}" style="cursor:pointer"/>` : "";
  const color = selected ? "#a74422" : "#245b9b";
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" ${dash} marker-end="url(#${marker})" opacity=".95" pointer-events="none"/>${hit}`;
}
function renderCourt(frame = play.steps[currentStep]) {
  const height = play.courtType === "full" ? 940 : 470;
  const margin = play.showOutOfBounds ? outsideMargin : 0;
  svg.setAttribute("viewBox", `${-500*margin} ${-height*margin} ${500*(1+2*margin)} ${height*(1+2*margin)}`);
  let markup = courtMarkup(height);
  markup += play.steps[currentStep].annotations.map((item, index) => annotationMarkup(item, height, index)).join("");
  if (pendingPoint) markup += `<circle cx="${pendingPoint.x*500}" cy="${pendingPoint.y*height}" r="5" fill="#245b9b" opacity=".8"/>`;
  for (const player of play.players) {
    if (player.team === "defense" && !play.showDefense) continue;
    const p = frame.positions[player.id];
    const defense = player.team === "defense";
    const below = Boolean(player.photo) || player.label.length > 4;
    const photo = player.photo ? `<image href="${escapeText(player.photo)}" x="-15" y="-15" width="30" height="30" preserveAspectRatio="xMidYMid slice" clip-path="url(#player-photo-clip)" pointer-events="none"/>` : "";
    const labelFit = player.label.length > 24 ? 'textLength="140" lengthAdjust="spacingAndGlyphs"' : "";
    markup += `<g data-player="${escapeText(player.id)}" transform="translate(${p.x*500} ${p.y*height})" style="cursor:${teamView ? "default" : tool === "select" ? "grab" : "crosshair"}">
      <circle r="17" fill="#000" opacity=".12" transform="translate(0 2)"/><circle r="16" fill="${defense ? "#f8f6e8" : "#294a38"}" stroke="${defense ? "#405d4b" : "#e4edda"}" stroke-width="2"/>
      ${photo}<text text-anchor="middle" dominant-baseline="central" y="${below ? 25 : 0}" fill="${below ? "#202720" : defense ? "#36513e" : "#fff"}" ${below ? 'stroke="#fff" stroke-width="3" paint-order="stroke"' : ""} font-size="${below ? 10 : 13}" font-weight="700" font-family="Arial,sans-serif" ${labelFit} pointer-events="none">${escapeText(player.label)}</text></g>`;
  }
  markup += `<g data-ball="true" transform="translate(${frame.ball.x*500} ${frame.ball.y*height})" style="cursor:${teamView ? "default" : tool === "select" ? "grab" : "crosshair"}"><circle r="9" fill="#d97d43" stroke="#f9e3bf" stroke-width="1.5"/><path d="M-8 0H8 M0 -8V8 M-6 -5Q0 0 -6 5 M6 -5Q0 0 6 5" fill="none" stroke="#70452e" stroke-width=".8" pointer-events="none"/></g>`;
  const selected = play.steps[currentStep].annotations[selectedAnnotation];
  if (selected && !teamView && !playing && tool === "select") {
    for (const endpoint of ["from", "via", "to"]) {
      const p = selected[endpoint] || {x:(selected.from.x+selected.to.x)/2, y:(selected.from.y+selected.to.y)/2};
      const label = endpoint === "from" ? "start" : endpoint === "to" ? "end" : "bend";
      markup += `<circle data-endpoint="${endpoint}" cx="${p.x*500}" cy="${p.y*height}" r="7" fill="${endpoint === "via" ? "#c7e38b" : "#fff"}" stroke="#294a38" stroke-width="2" style="cursor:grab"><title>Drag ${label} point</title></circle>`;
    }
  }
  svg.innerHTML = markup;
}
function renderSteps() {
  $("#step-list").replaceChildren();
  play.steps.forEach((step, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `step-card${index === currentStep ? " selected" : ""}`;
    button.setAttribute("aria-pressed", String(index === currentStep));
    const title = document.createElement("strong");
    title.textContent = `Step ${index + 1}`;
    const detail = document.createElement("span");
    detail.textContent = index === play.steps.length-1 ? "Final position" : `${step.duration}s transition`;
    const number = document.createElement("span");
    number.className = "step-number";
    number.textContent = String(index+1).padStart(2,"0");
    button.append(title, detail, number);
    button.addEventListener("click", () => { pause(); currentStep=index; pendingPoint=null; render(); });
    $("#step-list").append(button);
  });
  $("#step-count").textContent = `${String(currentStep+1).padStart(2,"0")} / ${String(play.steps.length).padStart(2,"0")} STEPS`;
  $("#duration").value = play.steps[currentStep].duration;
  $("#duration").disabled = currentStep === play.steps.length-1;
  $("#delete-step").disabled = play.steps.length === 1;
  updatePlayButtons();
}
function renderPlayerEditor() {
  const select = $("#player-select");
  select.replaceChildren();
  for (const player of play.players) {
    const option = document.createElement("option");
    option.value = player.id;
    option.textContent = `${player.team === "offense" ? "Offense" : "Defense"}: ${player.label}`;
    select.append(option);
  }
  const player = play.players.find((item) => item.id === selectedPlayerId) || play.players[0];
  selectedPlayerId = player.id;
  select.value = player.id;
  $("#player-label").value = player.label;
  $("#remove-player-photo").disabled = !player.photo;
}
function render() {
  if (selectionStep !== currentStep || selectionPlay !== play) selectedAnnotation = null;
  selectionStep = currentStep;
  selectionPlay = play;
  $("#play-name").value = play.name;
  $("#team-play-name").textContent = play.name;
  $("#play-subtitle").textContent = play.description || play.category || "Build your play, one step at a time.";
  $("#defense-toggle").checked = play.showDefense;
  $("#out-of-bounds").checked = play.showOutOfBounds === true;
  document.querySelectorAll("[data-court]").forEach((button) => {
    const selected = button.dataset.court === play.courtType;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelectorAll("[data-tool]").forEach((button) => {
    const selected = button.dataset.tool === tool;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  $("#delete-annotation").disabled = selectedAnnotation === null || tool !== "select";
  const selected = play.steps[currentStep].annotations[selectedAnnotation];
  $("#marking-shape").disabled = !selected || tool !== "select" || playing;
  $("#marking-shape").value = selected?.shape || "angle";
  $("#court-hint").textContent = teamView ? "WATCH THE PLAY COME TO LIFE" : tool === "select" ? "DRAG PLAYERS OR SELECT A MARKING TO EDIT" : pendingPoint ? "CLICK THE END POINT" : `CLICK A PLAYER OR COURT TO START A ${tool.toUpperCase()}`;
  renderPlayerEditor();
  renderSteps();
  renderCourt();
}

function pointFromEvent(event) {
  const matrix = svg.getScreenCTM();
  if (!matrix) throw new Error("The court is not visible.");
  const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  return {x:clamp(pt.x/500), y:clamp(pt.y/(play.courtType === "full" ? 940 : 470))};
}
function nearbyPlayer(point, radius) {
  const height = play.courtType === "full" ? 940 : 470;
  let closest = null, distance = radius;
  for (const player of play.players) {
    if (player.team === "defense" && !play.showDefense) continue;
    const position = play.steps[currentStep].positions[player.id];
    const candidate = Math.hypot((position.x-point.x)*500, (position.y-point.y)*height);
    if (candidate < distance) { closest = player.id; distance = candidate; }
  }
  return closest;
}
function ballAtPlayer(position) {
  const offset = position.x > .95 ? -.044 : .044;
  return {x:clamp(position.x+offset), y:position.y};
}
function syncCutDestination(annotation) {
  const next = play.steps[currentStep+1];
  if (annotation.type !== "cut" || !annotation.fromPlayerId) return;
  const annotations = play.steps[currentStep].annotations;
  const index = annotations.indexOf(annotation);
  if (annotations.slice(index+1).some((item) => item.fromPlayerId === annotation.fromPlayerId && ["cut", "dribble", "screen"].includes(item.type))) {
    // The last movement marking is the one used for playback.
    annotations.splice(index, 1);
    annotations.push(annotation);
    if (selectedAnnotation === index) selectedAnnotation = annotations.length-1;
  }
  if (!next) return;
  const id = annotation.fromPlayerId;
  const previous = next.positions[id];
  const position = {x:clamp(annotation.to.x), y:clamp(annotation.to.y)};
  if (previous.x === position.x && previous.y === position.y) return;
  if (next.ballPlayerId === id) {
    next.ball = {x:clamp(position.x+next.ball.x-previous.x), y:clamp(position.y+next.ball.y-previous.y)};
  }
  next.positions[id] = position;
  for (const item of next.annotations) {
    if (item.fromPlayerId === id) item.from = {...position};
    if (item.toPlayerId === id) item.to = {...position};
  }
}
svg.addEventListener("pointerdown", (event) => {
  if (teamView || playing || event.button !== 0) return;
  svg.focus({preventScroll:true});
  const point = pointFromEvent(event);
  const step = play.steps[currentStep];
  if (tool !== "select") {
    const target = event.target.closest("[data-player], [data-ball]");
    const playerId = target?.dataset.player || (target?.dataset.ball ? step.ballPlayerId : null) || (tool === "pass" ? nearbyPlayer(point, 20) : null);
    if (!pendingPoint) {
      pendingPoint = playerId ? {...step.positions[playerId], playerId} : point;
    }
    else {
      const receiver = tool === "pass" ? playerId : null;
      const end = receiver ? step.positions[receiver] : point;
      if (Math.hypot(end.x-pendingPoint.x, end.y-pendingPoint.y) > .005) {
        if (step.annotations.length >= 200) toast("A step can contain at most 200 markings.");
        else {
          const annotation = {type:tool, from:{x:pendingPoint.x, y:pendingPoint.y}, to:{...end}};
          if (pendingPoint.playerId) annotation.fromPlayerId = pendingPoint.playerId;
          if (receiver) annotation.toPlayerId = receiver;
          rememberUndo();
          step.annotations.push(annotation);
          syncCutDestination(annotation);
          setDirty();
        }
      }
      pendingPoint = null;
    }
    render();
    return;
  }
  const target = event.target.closest("[data-player], [data-ball], [data-annotation], [data-endpoint]");
  if (!target) { selectedAnnotation = null; render(); return; }
  pause();
  if (target.dataset.annotation !== undefined) {
    selectedAnnotation = Number(target.dataset.annotation);
    render();
    return;
  }
  if (target.dataset.endpoint) {
    dragging = {endpoint:target.dataset.endpoint, moved:false};
  } else if (target.dataset.ball) {
    selectedAnnotation = null;
    dragging = {ball:true, moved:false};
  } else {
    selectedAnnotation = null;
    const player = target.dataset.player;
    const position = step.positions[player];
    dragging = {player, ballOffset:step.ballPlayerId === player ? {x:step.ball.x-position.x, y:step.ball.y-position.y} : null};
  }
  svg.setPointerCapture(event.pointerId);
  render();
  event.preventDefault();
});
svg.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  const point = pointFromEvent(event);
  const step = play.steps[currentStep];
  if (!dragging.historyRecorded) { rememberUndo(); dragging.historyRecorded = true; }
  if (dragging.endpoint) {
    step.annotations[selectedAnnotation][dragging.endpoint] = point;
    if (dragging.endpoint === "from") delete step.annotations[selectedAnnotation].fromPlayerId;
    if (dragging.endpoint === "to") delete step.annotations[selectedAnnotation].toPlayerId;
    syncCutDestination(step.annotations[selectedAnnotation]);
    dragging.moved = true;
  } else if (dragging.ball) {
    step.ball = point;
    delete step.ballPlayerId;
    dragging.moved = true;
  } else {
    step.positions[dragging.player] = point;
    for (const annotation of step.annotations) {
      if (annotation.fromPlayerId === dragging.player) annotation.from = {...point};
      if (annotation.toPlayerId === dragging.player) annotation.to = {...point};
    }
    if (dragging.ballOffset) step.ball = {x:clamp(point.x+dragging.ballOffset.x), y:clamp(point.y+dragging.ballOffset.y)};
  }
  setDirty();
  renderCourt();
});
svg.addEventListener("pointerup", () => {
  if (!dragging) return;
  const step = play.steps[currentStep];
  const annotation = selectedAnnotation === null ? null : step.annotations[selectedAnnotation];
  if (dragging.moved && (dragging.ball || dragging.endpoint === "from" || (dragging.endpoint === "to" && annotation?.type === "pass"))) {
    const point = dragging.ball ? step.ball : annotation[dragging.endpoint];
    const player = nearbyPlayer(point, dragging.ball ? 30 : 20);
    if (player) {
      if (dragging.ball) {
        step.ballPlayerId = player;
        step.ball = ballAtPlayer(step.positions[player]);
      } else {
        annotation[dragging.endpoint === "from" ? "fromPlayerId" : "toPlayerId"] = player;
        annotation[dragging.endpoint] = {...step.positions[player]};
      }
    }
  }
  if (dragging.moved && dragging.endpoint && annotation) syncCutDestination(annotation);
  dragging = null;
  render();
});
svg.addEventListener("pointercancel", () => { dragging = null; render(); });

$("#toggle-sidebar").addEventListener("click", () => {
  const collapsed = document.querySelector(".app").classList.toggle("sidebar-collapsed");
  $("#toggle-sidebar").setAttribute("aria-expanded", String(!collapsed));
  $("#toggle-sidebar").textContent = collapsed ? "☰ Show sidebar" : "☰ Hide sidebar";
});
$("#player-select").addEventListener("change", (event) => {
  selectedPlayerId = event.target.value;
  renderPlayerEditor();
});
$("#player-label").addEventListener("change", (event) => {
  const player = play.players.find((item) => item.id === selectedPlayerId);
  const label = event.target.value.trim();
  if (!label || label.length > 100) {
    event.target.value = player.label;
    toast("Enter a player marking of 1 to 100 characters.");
    return;
  }
  if (label === player.label) return;
  pause(); rememberUndo(); player.label = label; setDirty(); render();
});
$("#player-photo").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const request = ++photoRequest;
  const targetPlay = play;
  const player = play.players.find((item) => item.id === selectedPlayerId);
  let url;
  try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Choose a JPEG, PNG, or WebP image.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Choose an image smaller than 10 MB.");
    url = URL.createObjectURL(file);
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("The selected image could not be decoded."));
      image.src = url;
    });
    if (request !== photoRequest) return;
    if (play !== targetPlay) throw new Error("The play changed before the photo was ready. Select it again.");
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 32000000) throw new Error("The image must be no larger than 32 megapixels.");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not process the photo.");
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 128, 128);
    context.drawImage(image, (image.naturalWidth-side)/2, (image.naturalHeight-side)/2, side, side, 0, 0, 128, 128);
    const photo = canvas.toDataURL("image/jpeg", .85);
    if (photo.length > 120000 || !photo.startsWith("data:image/jpeg;base64,")) throw new Error("This browser could not encode the photo.");
    pause(); rememberUndo(); player.photo = photo; setDirty(); render(); toast(`Photo added for ${player.label}.`);
  } catch (error) {
    toast(`Could not add photo: ${error.message}`);
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
});
$("#remove-player-photo").addEventListener("click", () => {
  photoRequest++;
  const player = play.players.find((item) => item.id === selectedPlayerId);
  if (!player.photo) return;
  pause(); rememberUndo(); delete player.photo; setDirty(); render();
});

function updatePlayButtons() {
  const label = playing ? "Pause" : "Play";
  $("#play").textContent = playing ? "Ⅱ" : "▶";
  $("#play").setAttribute("aria-label", label);
  $("#play").title = label;
  $("#viewer-play").textContent = `${playing ? "Ⅱ" : "▶"} ${label}`;
  $("#viewer-play").setAttribute("aria-label", `${label} animation`);
  $("#viewer-back").disabled = currentStep === 0 && transitionProgress === 0 && !playing;
  $("#viewer-forward").disabled = currentStep === play.steps.length-1 && transitionProgress === 0;
}
function pause(preserveProgress = false) {
  playing = false;
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  transitionStart = null;
  if (!preserveProgress) transitionProgress = 0;
  updatePlayButtons();
}
function interpolatePoint(start, end, progress) {
  return {x:start.x+(end.x-start.x)*progress, y:start.y+(end.y-start.y)*progress};
}
function curveControl(start, via, end) {
  return {x:2*via.x-(start.x+end.x)/2, y:2*via.y-(start.y+end.y)/2};
}
function curvePoint(start, via, end, t) {
  const control=curveControl(start, via, end);
  return interpolatePoint(interpolatePoint(start,control,t), interpolatePoint(control,end,t), t);
}
function curveLength(start, via, end, width, height) {
  let length=0, previous=start;
  for (let i=1; i<=32; i++) {
    const point=curvePoint(start,via,end,i/32);
    length+=Math.hypot((point.x-previous.x)*width,(point.y-previous.y)*height);
    previous=point;
  }
  return length;
}
function interpolateMovement(start, end, annotation, progress, height) {
  const matchesEnd = (point) => Math.hypot((point.x-end.x)*500, (point.y-end.y)*height) < .01;
  if (!annotation?.via || (!matchesEnd(annotation.to) && !matchesEnd({x:clamp(annotation.to.x), y:clamp(annotation.to.y)}))) {
    return interpolatePoint(start, end, progress);
  }
  const via = annotation.via;
  if (annotation.shape === "curve") {
    const length=curveLength(start,via,end,500,height);
    if (!length) return {...end};
    const target=length*progress;
    let distance=0, previous=start;
    for (let i=1; i<=32; i++) {
      const point=curvePoint(start,via,end,i/32);
      const segment=Math.hypot((point.x-previous.x)*500,(point.y-previous.y)*height);
      if (distance+segment >= target && segment) {
        return curvePoint(start,via,end,(i-1+(target-distance)/segment)/32);
      }
      distance+=segment;
      previous=point;
    }
    return {...end};
  }
  const first = Math.hypot((via.x-start.x)*500, (via.y-start.y)*height);
  const second = Math.hypot((end.x-via.x)*500, (end.y-via.y)*height);
  const distance = (first+second)*progress;
  if (distance < first) return interpolatePoint(start, via, distance/first);
  if (second) return interpolatePoint(via, end, (distance-first)/second);
  return {...end};
}
function animate(timestamp) {
  if (!playing) return;
  const from = play.steps[currentStep], to = play.steps[currentStep+1];
  if (!to) { pause(); render(); return; }
  const reverse = playbackMode === "backward-step";
  const duration = from.duration*1000 / Number($("#speed").value);
  if (transitionStart === null) transitionStart = timestamp - (reverse ? 1-transitionProgress : transitionProgress) * duration;
  const elapsed = (timestamp-transitionStart) / duration;
  const progress = reverse ? Math.max(0, 1-elapsed) : Math.min(1, elapsed);
  transitionProgress = progress;
  const paths = new Map();
  for (const annotation of from.annotations) {
    if (annotation.fromPlayerId && ["cut", "dribble", "screen"].includes(annotation.type)) paths.set(annotation.fromPlayerId, annotation);
  }
  const height = play.courtType === "full" ? 940 : 470;
  const frame = {positions:{}, ball:interpolatePoint(from.ball,to.ball,progress)};
  for (const player of play.players) {
    frame.positions[player.id] = interpolateMovement(from.positions[player.id], to.positions[player.id], paths.get(player.id), progress, height);
  }
  if (from.ballPlayerId && from.ballPlayerId === to.ballPlayerId) {
    const id = from.ballPlayerId;
    const offset = interpolatePoint(
      {x:from.ball.x-from.positions[id].x, y:from.ball.y-from.positions[id].y},
      {x:to.ball.x-to.positions[id].x, y:to.ball.y-to.positions[id].y},
      progress
    );
    frame.ball = {x:frame.positions[id].x+offset.x, y:frame.positions[id].y+offset.y};
  }
  renderCourt(frame);
  if (reverse && progress <= 0) {
    pause(); render(); return;
  }
  if (!reverse && progress >= 1) {
    currentStep++;
    transitionProgress = 0;
    transitionStart = timestamp;
    renderSteps();
    if (playbackMode === "forward-step" || currentStep === play.steps.length-1) { pause(); render(); return; }
  }
  animationFrame = requestAnimationFrame(animate);
}
function startPlayback(mode) {
  if (play.steps.length < 2) { toast(teamView ? "This play has only one step." : "Add another step to animate your play."); return; }
  if (mode === "backward-step" && currentStep === 0 && transitionProgress === 0) return;
  if (mode === "forward-step" && currentStep === play.steps.length-1) return;
  pause(true);
  playbackMode=mode;
  if (mode === "backward-step" && transitionProgress === 0) { currentStep--; transitionProgress=1; }
  if (mode === "continuous" && currentStep === play.steps.length-1) { currentStep=0; transitionProgress=0; }
  pendingPoint=null;
  selectedAnnotation=null;
  $("#delete-annotation").disabled = true;
  $("#marking-shape").disabled = true;
  playing=true;
  updatePlayButtons();
  renderSteps();
  animationFrame=requestAnimationFrame(animate);
}
$("#play").addEventListener("click", () => {
  if (playing) { pause(true); return; }
  startPlayback("continuous");
});
$("#viewer-play").addEventListener("click", () => $("#play").click());
$("#viewer-back").addEventListener("click", () => startPlayback("backward-step"));
$("#viewer-forward").addEventListener("click", () => startPlayback("forward-step"));
$("#stop").addEventListener("click", () => { pause(); currentStep=0; render(); });
$("#back").addEventListener("click", () => { pause(); currentStep=Math.max(0,currentStep-1); render(); });
$("#forward").addEventListener("click", () => { pause(); currentStep=Math.min(play.steps.length-1,currentStep+1); render(); });
$("#speed").addEventListener("change", () => { if (playing) { pause(true); toast("Playback paused; press play to use the new speed."); } });
$("#duration").addEventListener("change", (event) => {
  const value = Number(event.target.value);
  if (!Number.isFinite(value) || value < .1 || value > 60) { toast("Duration must be between 0.1 and 60 seconds."); event.target.value=play.steps[currentStep].duration; return; }
  if (value === play.steps[currentStep].duration) return;
  pause(); rememberUndo(); play.steps[currentStep].duration=value; setDirty(); render();
});
$("#insert-step").addEventListener("click", () => {
  if (play.steps.length >= 100) { toast("A play can contain at most 100 steps."); return; }
  pause(); rememberUndo();
  const step=copy(play.steps[currentStep]);
  for (const annotation of step.annotations) {
    if (["cut", "dribble", "screen"].includes(annotation.type) && annotation.fromPlayerId) {
      const position={x:clamp(annotation.to.x), y:clamp(annotation.to.y)};
      step.positions[annotation.fromPlayerId]=position;
      if (step.ballPlayerId === annotation.fromPlayerId) step.ball=ballAtPlayer(position);
    }
  }
  const pass=[...step.annotations].reverse().find((item) => item.type === "pass" && item.fromPlayerId && item.toPlayerId);
  if (pass) {
    step.ballPlayerId=pass.toPlayerId;
    step.ball=ballAtPlayer(step.positions[pass.toPlayerId]);
  }
  step.annotations=[]; play.steps.splice(currentStep+1,0,step); currentStep++; setDirty(); render();
});
$("#duplicate-step").addEventListener("click", () => {
  if (play.steps.length >= 100) { toast("A play can contain at most 100 steps."); return; }
  pause(); rememberUndo(); play.steps.splice(currentStep+1,0,copy(play.steps[currentStep])); currentStep++; setDirty(); render();
});
$("#delete-step").addEventListener("click", () => {
  if (play.steps.length <= 1) return;
  pause(); rememberUndo(); selectedAnnotation=null; play.steps.splice(currentStep,1); currentStep=Math.min(currentStep,play.steps.length-1); setDirty(); render();
});
$("#play-name").addEventListener("input", (event) => {
  if (!editingPlayName) { rememberUndo(); editingPlayName=true; }
  play.name=event.target.value; setDirty();
});
$("#play-name").addEventListener("blur", () => { editingPlayName=false; });
$("#defense-toggle").addEventListener("change", (event) => { pause(); rememberUndo(); play.showDefense=event.target.checked; setDirty(); render(); });
$("#out-of-bounds").addEventListener("change", (event) => {
  pause();
  rememberUndo();
  play.showOutOfBounds = event.target.checked;
  pendingPoint = null;
  if (!play.showOutOfBounds) {
    const snap = (point) => ({
      x:point.x < 0 ? .04 : point.x > 1 ? .96 : point.x,
      y:point.y < 0 ? .04 : point.y > 1 ? .96 : point.y
    });
    const height = play.courtType === "full" ? 940 : 470;
    for (const step of play.steps) {
      const oldBall = step.ball;
      const oldPlayer = step.ballPlayerId ? step.positions[step.ballPlayerId] : null;
      for (const id of Object.keys(step.positions)) step.positions[id] = snap(step.positions[id]);
      step.ball = snap(step.ball);
      if (oldPlayer && (oldPlayer.x !== step.positions[step.ballPlayerId].x || oldPlayer.y !== step.positions[step.ballPlayerId].y || oldBall.x !== step.ball.x || oldBall.y !== step.ball.y)) {
        const player = step.positions[step.ballPlayerId];
        if (Math.hypot((step.ball.x-player.x)*500, (step.ball.y-player.y)*height) < 20) {
          step.ball = {x:player.x > .5 ? player.x-.044 : player.x+.044, y:player.y};
        }
      }
      for (const annotation of step.annotations) {
        annotation.from = annotation.fromPlayerId ? {...step.positions[annotation.fromPlayerId]} : snap(annotation.from);
        annotation.to = annotation.toPlayerId ? {...step.positions[annotation.toPlayerId]} : snap(annotation.to);
        if (annotation.via) annotation.via = snap(annotation.via);
      }
    }
    toast("Outside positions were moved onto the court in all steps.");
  }
  setDirty(); render();
});
document.querySelectorAll("[data-court]").forEach((button) => button.addEventListener("click", () => { if (play.courtType === button.dataset.court) return; pause(); rememberUndo(); play.courtType=button.dataset.court; setDirty(); render(); }));
document.querySelectorAll("[data-tool]").forEach((button) => button.addEventListener("click", () => { pause(); tool=button.dataset.tool; pendingPoint=null; selectedAnnotation=null; render(); }));
$("#marking-shape").addEventListener("change", (event) => {
  const annotation=play.steps[currentStep].annotations[selectedAnnotation];
  if (!annotation || tool !== "select" || playing) return;
  const shape=event.target.value;
  if ((annotation.shape || "angle") === shape) return;
  pause(); rememberUndo();
  if (shape === "curve") annotation.shape="curve";
  else delete annotation.shape;
  syncCutDestination(annotation);
  setDirty(); render();
});
$("#delete-annotation").addEventListener("click", () => {
  if (selectedAnnotation === null) return;
  pause(); rememberUndo(); play.steps[currentStep].annotations.splice(selectedAnnotation,1); selectedAnnotation=null; setDirty(); render();
});
$("#clear-annotations").addEventListener("click", () => {
  pause(); if (play.steps[currentStep].annotations.length) { rememberUndo(); play.steps[currentStep].annotations=[]; setDirty(); }
  pendingPoint=null; selectedAnnotation=null; render();
});
$("#undo").addEventListener("click", undo);
document.addEventListener("keydown", (event) => {
  if (teamView || document.querySelector("dialog[open]")) return;
  const control = event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])");
  const editingText = control && !(control instanceof HTMLSelectElement) &&
    !(control instanceof HTMLInputElement && ["checkbox", "radio", "file", "button", "submit", "reset", "range", "color"].includes(control.type));
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z") {
    if (editingText) return;
    event.preventDefault(); undo();
  } else if (control) {
    return;
  } else if (event.key === "Escape" && (pendingPoint || selectedAnnotation !== null)) {
    pendingPoint=null; selectedAnnotation=null; render();
  } else if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.altKey && selectedAnnotation !== null && !playing) {
    event.preventDefault(); $("#delete-annotation").click();
  }
});

$("#theme-select").addEventListener("change", (event) => {
  const theme = event.target.value;
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(themeKey, theme); }
  catch (error) { toast(`Could not save theme preference: ${error.message}`); }
});

function saveCurrent() {
  try {
    const clean = validatePlay(play);
    const list = loadLibrary();
    const index = list.findIndex((item) => item.id === clean.id);
    if (index >= 0) list[index] = clean; else list.push(clean);
    saveLibrary(list); play=clean; setDirty(false); updateLibraryCount(); render(); toast(index >= 0 ? "Play updated in your library." : "Play saved to your library.");
  } catch (error) { toast(error.message); }
}
$("#save-play").addEventListener("click", saveCurrent);
$("#new-play").addEventListener("click", () => {
  if (!confirmReplace()) return;
  const fresh = copy(defaultPlay);
  fresh.id=uid(); fresh.name="Untitled Play"; fresh.description=""; fresh.steps=[copy(fresh.steps[0])]; fresh.steps[0].annotations=[];
  updatePlay(fresh);
});
function collectionItem(title, detail) {
  const row=document.createElement("div"); row.className="collection-item";
  const info=document.createElement("div"); info.className="collection-copy";
  const name=document.createElement("strong"); name.textContent=title;
  const desc=document.createElement("small"); desc.textContent=detail;
  info.append(name,desc); row.append(info); return row;
}
function actionButton(label, callback, className="") {
  const button=document.createElement("button"); button.type="button"; button.textContent=label; button.className=className; button.addEventListener("click",callback); return button;
}
function renderLibrary() {
  const container=$("#library-list"); container.replaceChildren();
  let list;
  try { list=loadLibrary(); } catch (error) { container.textContent=error.message; return; }
  if (!list.length) { const empty=document.createElement("div"); empty.className="empty-state"; empty.textContent="No saved plays yet. Save your first play to start your library."; container.append(empty); return; }
  for (const item of list) {
    const row=collectionItem(item.name, `${item.category || "Play"} · ${item.steps.length} ${item.steps.length === 1 ? "step" : "steps"}`);
    row.append(actionButton("Open", () => { if (!confirmReplace()) return; updatePlay(item,true); $("#library-dialog").close(); }));
    row.append(actionButton("Rename", () => {
      const name=prompt("Rename this play:",item.name);
      if (name === null) return;
      if (!name.trim() || name.trim().length > 100) { toast("Enter a name between 1 and 100 characters."); return; }
      try {
        const fresh=loadLibrary(); const found=fresh.find((entry) => entry.id === item.id);
        if (!found) throw new Error("This play no longer exists in the library.");
        found.name=name.trim(); saveLibrary(fresh);
        if (play.id === item.id && !dirty) { play.name=found.name; render(); }
        renderLibrary(); toast("Play renamed.");
      } catch (error) { toast(error.message); }
    }));
    row.append(actionButton("Delete", () => {
      if (!confirm(`Delete "${item.name}" from this browser?`)) return;
      try { saveLibrary(loadLibrary().filter((entry) => entry.id !== item.id)); if (play.id === item.id) setDirty(); updateLibraryCount(); renderLibrary(); toast("Play deleted from library."); } catch (error) { toast(error.message); }
    },"delete"));
    container.append(row);
  }
}
$("#open-library").addEventListener("click", () => { renderLibrary(); $("#library-dialog").showModal(); });
$("#open-library-mobile").addEventListener("click", () => $("#open-library").click());
document.querySelectorAll(".close-dialog").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
$("#export-play").addEventListener("click", () => {
  try {
    const clean=validatePlay(play); const blob=new Blob([JSON.stringify(clean,null,2)+"\n"],{type:"application/json"});
    const url=URL.createObjectURL(blob); const link=document.createElement("a"); link.href=url; link.download=`${clean.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "play"}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  } catch (error) { toast(error.message); }
});
$("#import-button").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", async (event) => {
  const file=event.target.files[0]; event.target.value="";
  if (!file || !confirmReplace()) return;
  try { const imported=validatePlay(JSON.parse(await file.text())); imported.id=uid(); updatePlay(imported); $("#library-dialog").close(); toast("Play imported. Save it to add it to your library."); }
  catch (error) { toast(`Import failed: ${error.message}`); }
});
$("#copy-json").addEventListener("click", async () => {
  try {
    const json=JSON.stringify(validatePlay(play),null,2)+"\n";
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard access requires HTTPS or localhost. Use Export JSON instead.");
    await navigator.clipboard.writeText(json); toast("JSON copied. Add it to your repository's plays folder.");
  } catch (error) { toast(`Could not copy JSON: ${error.message}`); }
});

function detectRepository() {
  const match=location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  if (!match) return;
  $("#repo-owner").value=match[1];
  const first=location.pathname.split("/").filter(Boolean)[0];
  $("#repo-name").value=first && first.toLowerCase() !== "index.html" ? first : `${match[1]}.github.io`;
}
async function fetchJSON(url) {
  const response=await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} while loading ${url}`);
  return response.json();
}
async function fetchManifest(base) {
  const manifest=await fetchJSON(new URL("manifest.json",base));
  if (!manifest || !Array.isArray(manifest.plays)) throw new Error("Manifest must contain a plays array.");
  for (const entry of manifest.plays) {
    if (!entry || typeof entry.file !== "string" || !/^[a-zA-Z0-9_.-]+\.json$/i.test(entry.file) || entry.file.startsWith(".") || typeof entry.title !== "string") throw new Error("Each manifest entry needs a title and a JSON filename within the play folder.");
  }
  return manifest;
}
async function loadManifest(base) {
  const request = ++manifestRequest;
  $("#repo-status").textContent="Loading playbook…";
  $("#repo-list").replaceChildren();
  try {
    const manifest=await fetchManifest(base);
    if (request !== manifestRequest) return;
    $("#repo-status").textContent=`${manifest.plays.length} ${manifest.plays.length === 1 ? "play" : "plays"} available. Branch defaults to main; GitHub Pages does not expose its publishing branch.`;
    if (!manifest.plays.length) { const empty=document.createElement("div"); empty.className="empty-state"; empty.textContent="No plays in this manifest yet."; $("#repo-list").append(empty); }
    for (const entry of manifest.plays) {
      const details=[entry.description, Array.isArray(entry.tags) ? entry.tags.filter((tag) => typeof tag === "string").join(" · ") : ""].filter(Boolean).join(" — ");
      const row=collectionItem(entry.title,details);
      row.append(actionButton("Open", async () => {
        if (!confirmReplace()) return;
        try { const next=validatePlay(await fetchJSON(new URL(entry.file,base))); next.id=uid(); updatePlay(next); $("#repo-dialog").close(); toast("Team play loaded. Save it to your library to keep your edits."); }
        catch (error) { toast(`Could not load play: ${error.message}`); }
      }));
      $("#repo-list").append(row);
    }
  } catch (error) { if (request === manifestRequest) $("#repo-status").textContent=`Could not load the playbook: ${error.message}. Serve the site over HTTP or check the repository and branch.`; }
}
$("#open-repo").addEventListener("click", () => { $("#repo-dialog").showModal(); loadManifest(new URL("plays/",location.href)); });
$("#open-repo-mobile").addEventListener("click", () => $("#open-repo").click());
$("#load-deployed").addEventListener("click", () => loadManifest(new URL("plays/",location.href)));
$("#load-repo").addEventListener("click", () => {
  const owner=$("#repo-owner").value.trim(), repo=$("#repo-name").value.trim(), branch=$("#repo-branch").value.trim();
  if (!/^[a-zA-Z0-9-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo) || !branch || branch.split("/").some((part) => !part || part === "." || part === "..")) { $("#repo-status").textContent="Enter a valid public GitHub owner, repository, and branch."; return; }
  const base=new URL(`https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${branch.split("/").map(encodeURIComponent).join("/")}/plays/`);
  loadManifest(base);
});

function teamFolderURL(folder) {
  const parts=folder.trim().replace(/\/+$/, "").split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\\?#%\x00-\x1f\x7f]/.test(part)) || folder.length > 500) {
    throw new Error("Enter a folder relative to this site, such as plays or teams/tigers.");
  }
  return new URL(`${parts.map(encodeURIComponent).join("/")}/`, new URL(".", location.href));
}

let shareRequest=0;
$("#open-team-share").addEventListener("click", () => $("#team-share-dialog").showModal());
$("#team-share-form").addEventListener("input", () => {
  shareRequest++;
  $("#team-link-result").hidden=true;
});
$("#team-share-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const request=++shareRequest;
  const result=$("#team-link-result");
  const status=$("#team-link-status");
  result.hidden=false;
  $("#team-link").value="";
  $("#copy-team-link").disabled=true;
  status.textContent="Checking the play folder…";
  try {
    const name=$("#team-name").value.trim();
    if (!name) throw new Error("Enter a team name.");
    const folder=$("#team-folder").value.trim().replace(/\/+$/, "");
    const base=teamFolderURL(folder);
    const manifest=await fetchManifest(base);
    if (request !== shareRequest) return;
    const link=new URL("index.html",new URL(".",location.href));
    link.searchParams.set("view","team");
    link.searchParams.set("folder",folder);
    link.searchParams.set("team",name);
    $("#team-link").value=link.href;
    $("#copy-team-link").disabled=false;
    const local=["localhost","127.0.0.1","::1"].includes(location.hostname);
    status.textContent=`${manifest.plays.length} ${manifest.plays.length === 1 ? "play" : "plays"} found.${local ? " This is a local preview link; create a new link on your published site to share it." : " Share this link with your players."}`;
  } catch (error) {
    if (request === shareRequest) status.textContent=`Could not create the link: ${error.message} Check that the folder and its manifest are published.`;
  }
});
$("#copy-team-link").addEventListener("click", async () => {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard access requires HTTPS or localhost. Select the link and copy it manually.");
    await navigator.clipboard.writeText($("#team-link").value);
    toast("Team view link copied.");
  } catch (error) { $("#team-link-status").textContent=error.message; }
});

async function startTeamView() {
  const params=new URLSearchParams(location.search);
  const name=(params.get("team") || "").trim().slice(0,100) || "Team";
  $("#team-view-title").textContent=`${name} playbook.`;
  document.title=`${name} playbook — Coach Tom's CourtLab`;
  $("#play-name").readOnly=true;
  svg.setAttribute("aria-label","Basketball play animation");
  const status=$("#team-view-status"), select=$("#team-play-select");
  let base;
  try {
    base=teamFolderURL(params.get("folder") || "");
    const manifest=await fetchManifest(base);
    select.replaceChildren();
    if (!manifest.plays.length) {
      select.add(new Option("No plays available",""));
      status.textContent="There are no plays in this team's folder yet.";
      return;
    }
    manifest.plays.forEach((entry,index) => select.add(new Option(entry.title,String(index))));
    select.disabled=false;
    let request=0;
    const showPlay=async () => {
      const current=++request;
      pause();
      document.body.classList.remove("team-ready");
      status.textContent="Loading play…";
      try {
        const next=await fetchJSON(new URL(manifest.plays[Number(select.value)].file,base));
        if (current !== request) return;
        updatePlay(next);
        document.body.classList.add("team-ready");
        status.textContent=`${manifest.plays.length} ${manifest.plays.length === 1 ? "play" : "plays"} in your team playbook.`;
      } catch (error) {
        if (current === request) status.textContent=`Could not load this play: ${error.message} Choose another play or contact your coach.`;
      }
    };
    select.addEventListener("change",showPlay);
    await showPlay();
  } catch (error) {
    select.replaceChildren(new Option("Playbook unavailable",""));
    status.textContent=`Could not load the team playbook: ${error.message} Check the link or contact your coach.`;
  }
}

try {
  const theme = localStorage.getItem(themeKey);
  if (theme && ["studio", "forest", "ocean", "sunset"].includes(theme)) {
    document.documentElement.dataset.theme = theme;
    $("#theme-select").value = theme;
  } else if (theme) {
    toast("The saved theme is not recognized. Choose a theme to replace it.");
  }
} catch (error) { toast(`Could not load theme preference: ${error.message}`); }
if (teamView) startTeamView();
else { detectRepository(); updateLibraryCount(); }
render();
