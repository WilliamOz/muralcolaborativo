const crypto = require("crypto");
const fs = require("fs/promises");
const http = require("http");
const path = require("path");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const NOTES_FILE = path.join(DATA_DIR, "notes.json");

const MAX_TEXT_LENGTH = 240;
const MAX_NAME_LENGTH = 32;
const ALLOWED_COLORS = new Set(["yellow", "pink", "blue", "green", "orange", "purple"]);
const ALLOWED_FONTS = new Set(["momo", "system", "serif", "pen", "pencil", "marker"]);
const ALLOWED_REACTIONS = new Set(["like", "heart", "laugh", "party"]);

let notes = [];
let saveQueue = Promise.resolve();

const server = http.createServer(async (request, response) => {
  try {
    await serveStaticFile(request, response);
  } catch (error) {
    console.error(error);
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Erro interno do servidor");
  }
});

const wss = new WebSocketServer({ server });

wss.on("connection", (socket) => {
  send(socket, { type: "sync", notes });

  socket.on("message", async (rawMessage) => {
    const message = parseMessage(rawMessage);

    if (!message) {
      send(socket, { type: "error", message: "Mensagem invalida." });
      return;
    }

    try {
      await handleSocketMessage(socket, message);
    } catch (error) {
      console.error(error);
      send(socket, { type: "error", message: "Nao foi possivel processar a acao." });
    }
  });
});

bootstrap().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function bootstrap() {
  notes = await loadNotes();
  server.listen(PORT, () => {
    console.log(`Mural rodando em http://localhost:${PORT}`);
  });
}

async function serveStaticFile(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (url.pathname === "/health") {
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ ok: true, notes: notes.length }));
    return;
  }

  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Acesso negado");
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    response.writeHead(200, { "Content-Type": getContentType(filePath) });
    response.end(file);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Arquivo nao encontrado");
      return;
    }

    throw error;
  }
}

function getContentType(filePath) {
  const extension = path.extname(filePath);
  const contentTypes = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml"
  };

  return contentTypes[extension] || "application/octet-stream";
}

async function handleSocketMessage(socket, message) {
  if (message.type === "note:create") {
    const note = createNote(message.payload);
    notes.push(note);
    await persistNotes();
    broadcast({ type: "note:created", note });
    return;
  }

  if (message.type === "note:move") {
    const movedNote = moveNote(message.payload);
    await persistNotes();
    broadcast({
      type: "note:moved",
      id: movedNote.id,
      position: movedNote.position,
      updatedAt: movedNote.updatedAt
    });
    return;
  }

  if (message.type === "note:react") {
    const reactedNote = reactToNote(message.payload);
    await persistNotes();
    broadcast({
      type: "note:reacted",
      id: reactedNote.id,
      reactions: reactedNote.reactions,
      updatedAt: reactedNote.updatedAt
    });
    return;
  }

  if (message.type === "note:delete") {
    const deletedNote = deleteNote(message.payload);
    await persistNotes();
    broadcast({ type: "note:deleted", id: deletedNote.id });
    return;
  }

  send(socket, { type: "error", message: "Tipo de acao desconhecido." });
}

function createNote(payload = {}) {
  const text = normalizeText(payload.text, MAX_TEXT_LENGTH);
  const name = normalizeOptionalText(payload.name ?? payload.author, MAX_NAME_LENGTH);
  const color = ALLOWED_COLORS.has(payload.color) ? payload.color : "yellow";
  const font = ALLOWED_FONTS.has(payload.font) ? payload.font : "momo";

  if (!text) {
    throw new Error("Texto obrigatorio.");
  }

  const now = new Date().toISOString();

  return {
    id: crypto.randomUUID(),
    text,
    name,
    color,
    font,
    position: normalizePosition(payload.position),
    reactions: {
      like: 0,
      heart: 0,
      laugh: 0,
      party: 0
    },
    createdAt: now,
    updatedAt: now
  };
}

function moveNote(payload = {}) {
  const note = findNote(payload.id);
  note.position = normalizePosition(payload.position);
  note.updatedAt = new Date().toISOString();
  return note;
}

function reactToNote(payload = {}) {
  const note = findNote(payload.id);
  const reaction = typeof payload.reaction === "string" ? payload.reaction : "";

  if (!ALLOWED_REACTIONS.has(reaction)) {
    throw new Error("Reacao invalida.");
  }

  note.reactions[reaction] = Number(note.reactions[reaction] || 0) + 1;
  note.updatedAt = new Date().toISOString();
  return note;
}

function deleteNote(payload = {}) {
  const note = findNote(payload.id);
  notes = notes.filter((item) => item.id !== note.id);
  return note;
}

function findNote(id) {
  const note = notes.find((item) => item.id === id);

  if (!note) {
    throw new Error("Post-it nao encontrado.");
  }

  return note;
}

function normalizeText(value, maxLength) {
  if (typeof value !== "string") {
    return "";
  }

  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= maxLength ? text : "";
}

function normalizeOptionalText(value, maxLength) {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function normalizePosition(position = {}) {
  return {
    x: clampPercent(position.x, 10),
    y: clampPercent(position.y, 10)
  };
}

function clampPercent(value, fallback) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.max(0, Math.min(100, number));
}

function parseMessage(rawMessage) {
  try {
    return JSON.parse(rawMessage.toString());
  } catch {
    return null;
  }
}

function send(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function broadcast(payload) {
  const message = JSON.stringify(payload);

  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

async function loadNotes() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  try {
    const file = await fs.readFile(NOTES_FILE, "utf8");
    const parsedNotes = JSON.parse(file);
    return Array.isArray(parsedNotes) ? parsedNotes.map(normalizeStoredNote).filter(Boolean) : [];
  } catch (error) {
    if (error.code === "ENOENT") {
      await fs.writeFile(NOTES_FILE, "[]\n", "utf8");
      return [];
    }

    throw error;
  }
}

function normalizeStoredNote(note) {
  if (!note || typeof note !== "object") {
    return null;
  }

  const text = normalizeText(note.text, MAX_TEXT_LENGTH);

  if (!text) {
    return null;
  }

  return {
    id: typeof note.id === "string" ? note.id : crypto.randomUUID(),
    text,
    name: normalizeOptionalText(note.name ?? note.author, MAX_NAME_LENGTH),
    color: ALLOWED_COLORS.has(note.color) ? note.color : "yellow",
    font: ALLOWED_FONTS.has(note.font) ? note.font : "momo",
    position: normalizePosition(note.position),
    reactions: {
      like: Number(note.reactions?.like || 0),
      heart: Number(note.reactions?.heart || 0),
      laugh: Number(note.reactions?.laugh || 0),
      party: Number(note.reactions?.party || 0)
    },
    createdAt: typeof note.createdAt === "string" ? note.createdAt : new Date().toISOString(),
    updatedAt: typeof note.updatedAt === "string" ? note.updatedAt : new Date().toISOString()
  };
}

function persistNotes() {
  saveQueue = saveQueue.then(async () => {
    const temporaryFile = `${NOTES_FILE}.tmp`;
    await fs.writeFile(temporaryFile, `${JSON.stringify(notes, null, 2)}\n`, "utf8");
    await fs.rename(temporaryFile, NOTES_FILE);
  });

  return saveQueue;
}
