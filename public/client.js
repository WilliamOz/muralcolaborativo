const COLORS = ["yellow", "pink", "blue", "green", "orange", "purple"];
const REACTIONS = [
  { key: "like", emoji: "👍" },
  { key: "heart", emoji: "❤️" },
  { key: "laugh", emoji: "😂" },
  { key: "party", emoji: "🎉" }
];

const board = document.querySelector("#board");
const emptyState = document.querySelector("#empty-state");
const noteCounter = document.querySelector("#note-counter");
const form = document.querySelector("#note-form");
const nameInput = document.querySelector("#name-input");
const textInput = document.querySelector("#text-input");
const fontSelect = document.querySelector("#font-select");
const addButton = document.querySelector("#add-button");
const swatches = Array.from(document.querySelectorAll(".swatch"));

const state = {
  socket: null,
  notes: new Map(),
  selectedColor: "yellow",
  reconnectTimer: null,
  dragging: null,
  moveTimer: null
};

connect();
bindForm();
bindColors();

function connect() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  state.socket = new WebSocket(`${protocol}//${window.location.host}`);
  setConnectionState("connecting");

  state.socket.addEventListener("open", () => {
    setConnectionState("online");
  });

  state.socket.addEventListener("message", (event) => {
    const message = parseMessage(event.data);

    if (message) {
      handleServerMessage(message);
    }
  });

  state.socket.addEventListener("close", () => {
    setConnectionState("offline");
    state.reconnectTimer = window.setTimeout(connect, 1000);
  });

  state.socket.addEventListener("error", () => {
    setConnectionState("offline");
  });
}

function bindForm() {
  form.addEventListener("submit", (event) => {
    event.preventDefault();

    const text = textInput.value.trim();

    if (!text || text.length > 240 || !isSocketOpen()) {
      textInput.focus();
      return;
    }

    send({
      type: "note:create",
      payload: {
        text,
        name: nameInput.value.trim(),
        color: state.selectedColor,
        font: fontSelect.value,
        position: nextNotePosition()
      }
    });

    textInput.value = "";
    textInput.focus();
  });
}

function bindColors() {
  swatches.forEach((swatch) => {
    swatch.addEventListener("click", () => {
      const color = swatch.dataset.color;

      if (!COLORS.includes(color)) {
        return;
      }

      state.selectedColor = color;
      swatches.forEach((item) => {
        const selected = item === swatch;
        item.classList.toggle("is-selected", selected);
        item.setAttribute("aria-pressed", String(selected));
      });
    });
  });
}

function handleServerMessage(message) {
  if (message.type === "sync") {
    state.notes.clear();
    board.querySelectorAll(".note").forEach((note) => note.remove());
    message.notes.forEach(upsertNote);
    updateEmptyState();
    return;
  }

  if (message.type === "note:created") {
    upsertNote(message.note);
    updateEmptyState();
    return;
  }

  if (message.type === "note:moved") {
    const note = state.notes.get(message.id);

    if (note) {
      note.position = message.position;
      note.updatedAt = message.updatedAt;
      positionNote(getNoteElement(message.id), note.position);
    }

    return;
  }

  if (message.type === "note:reacted") {
    const note = state.notes.get(message.id);

    if (note) {
      note.reactions = message.reactions;
      note.updatedAt = message.updatedAt;
      updateReactionButtons(getNoteElement(message.id), note.reactions);
    }

    return;
  }

  if (message.type === "note:deleted") {
    state.notes.delete(message.id);
    getNoteElement(message.id)?.remove();
    updateEmptyState();
  }
}

function upsertNote(note) {
  if (!note?.id) {
    return;
  }

  state.notes.set(note.id, note);

  let noteElement = getNoteElement(note.id);

  if (!noteElement) {
    noteElement = createNoteElement(note);
    board.append(noteElement);
  }

  noteElement.dataset.color = note.color;
  noteElement.dataset.font = note.font || "momo";
  noteElement.querySelector(".note-name").textContent = note.name || "Sem nome";
  noteElement.querySelector(".note-date").textContent = formatTime(note.createdAt);
  noteElement.querySelector(".note-text").textContent = note.text;
  updateReactionButtons(noteElement, note.reactions);
  positionNote(noteElement, note.position);
}

function createNoteElement(note) {
  const noteElement = document.createElement("article");
  noteElement.className = "note";
  noteElement.dataset.id = note.id;
  noteElement.dataset.color = note.color;
  noteElement.setAttribute("aria-label", "Post-it");

  const header = document.createElement("header");
  header.className = "note-header";

  const name = document.createElement("span");
  name.className = "note-name";

  const date = document.createElement("time");
  date.className = "note-date";

  const actions = document.createElement("div");
  actions.className = "note-actions";

  const deleteButton = document.createElement("button");
  deleteButton.className = "delete-button";
  deleteButton.type = "button";
  deleteButton.title = "Apagar nota";
  deleteButton.setAttribute("aria-label", "Apagar nota");
  deleteButton.textContent = "x";
  deleteButton.addEventListener("click", () => {
    send({
      type: "note:delete",
      payload: {
        id: noteElement.dataset.id
      }
    });
  });

  actions.append(date, deleteButton);
  header.append(name, actions);

  const text = document.createElement("p");
  text.className = "note-text";

  const reactions = document.createElement("div");
  reactions.className = "reactions";

  REACTIONS.forEach((reaction) => {
    const button = document.createElement("button");
    button.className = "reaction-button";
    button.type = "button";
    button.dataset.reaction = reaction.key;
    button.setAttribute("aria-label", reaction.key);
    button.addEventListener("click", () => {
      send({
        type: "note:react",
        payload: {
          id: noteElement.dataset.id,
          reaction: reaction.key
        }
      });
    });
    reactions.append(button);
  });

  noteElement.addEventListener("pointerdown", startDrag);
  noteElement.append(header, text, reactions);

  return noteElement;
}

function startDrag(event) {
  if (event.target.closest("button")) {
    return;
  }

  const noteElement = event.currentTarget;
  const note = state.notes.get(noteElement.dataset.id);

  if (!note) {
    return;
  }

  const boardRect = board.getBoundingClientRect();
  const noteRect = noteElement.getBoundingClientRect();

  state.dragging = {
    id: note.id,
    pointerId: event.pointerId,
    offsetX: event.clientX - noteRect.left,
    offsetY: event.clientY - noteRect.top,
    boardRect,
    noteWidth: noteRect.width,
    noteHeight: noteRect.height
  };

  noteElement.classList.add("is-dragging");
  noteElement.setPointerCapture(event.pointerId);
  noteElement.addEventListener("pointermove", dragNote);
  noteElement.addEventListener("pointerup", stopDrag);
  noteElement.addEventListener("pointercancel", stopDrag);
}

function dragNote(event) {
  if (!state.dragging || event.pointerId !== state.dragging.pointerId) {
    return;
  }

  const noteElement = event.currentTarget;
  const position = positionFromPointer(event, noteElement);
  positionNote(noteElement, position);
  scheduleMove(noteElement.dataset.id, position);
}

function stopDrag(event) {
  if (!state.dragging || event.pointerId !== state.dragging.pointerId) {
    return;
  }

  const noteElement = event.currentTarget;
  const position = positionFromPointer(event, noteElement);

  noteElement.classList.remove("is-dragging");
  noteElement.releasePointerCapture(event.pointerId);
  noteElement.removeEventListener("pointermove", dragNote);
  noteElement.removeEventListener("pointerup", stopDrag);
  noteElement.removeEventListener("pointercancel", stopDrag);

  window.clearTimeout(state.moveTimer);
  state.dragging = null;
  sendMove(noteElement.dataset.id, position);
}

function positionFromPointer(event, noteElement) {
  const boardRect = board.getBoundingClientRect();
  const noteRect = noteElement.getBoundingClientRect();
  const left = event.clientX - boardRect.left - state.dragging.offsetX;
  const top = event.clientY - boardRect.top - state.dragging.offsetY;
  const maxLeft = Math.max(0, boardRect.width - noteRect.width);
  const maxTop = Math.max(0, boardRect.height - noteRect.height);

  return {
    x: Math.round((clamp(left, 0, maxLeft) / boardRect.width) * 1000) / 10,
    y: Math.round((clamp(top, 0, maxTop) / boardRect.height) * 1000) / 10
  };
}

function positionNote(noteElement, position) {
  if (!noteElement || !position) {
    return;
  }

  noteElement.style.left = `${clamp(Number(position.x), 0, 100)}%`;
  noteElement.style.top = `${clamp(Number(position.y), 0, 100)}%`;
}

function scheduleMove(id, position) {
  if (!isSocketOpen()) {
    return;
  }

  window.clearTimeout(state.moveTimer);
  state.moveTimer = window.setTimeout(() => sendMove(id, position), 90);
}

function sendMove(id, position) {
  send({
    type: "note:move",
    payload: {
      id,
      position
    }
  });
}

function updateReactionButtons(noteElement, reactions = {}) {
  if (!noteElement) {
    return;
  }

  REACTIONS.forEach((reaction) => {
    const button = noteElement.querySelector(`[data-reaction="${reaction.key}"]`);
    button.textContent = `${reaction.emoji} ${Number(reactions[reaction.key] || 0)}`;
  });
}

function nextNotePosition() {
  const noteCount = state.notes.size;

  return {
    x: 5 + ((noteCount * 11) % 72),
    y: 16 + ((noteCount * 13) % 58)
  };
}

function updateEmptyState() {
  emptyState.classList.toggle("is-hidden", state.notes.size > 0);
  noteCounter.textContent = `${state.notes.size} ${state.notes.size === 1 ? "nota" : "notas"}`;
}

function setConnectionState(status) {
  addButton.disabled = status !== "online";
}

function isSocketOpen() {
  return state.socket?.readyState === WebSocket.OPEN;
}

function send(message) {
  if (isSocketOpen()) {
    state.socket.send(JSON.stringify(message));
  }
}

function getNoteElement(id) {
  return board.querySelector(`.note[data-id="${CSS.escape(id)}"]`);
}

function parseMessage(data) {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function formatTime(value) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
