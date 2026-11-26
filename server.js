const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 9127);
const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const publicRoot = path.resolve(__dirname, '..');
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/config.js', ['config.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/favicon.ico', [null, null]]
]);
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ ok: true, service: 'rundenquiz' })); return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400); res.end('Bad request'); return; }
  const file = publicFiles.get(pathname);
  if (!file) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
  if (!file[0]) { res.writeHead(204); res.end(); return; }
  const filePath = path.join(publicRoot, file[0]);
  fs.readFile(filePath, (error, data) => {
    if (error) { res.writeHead(500); res.end('Could not load the page.'); return; }
    res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-store' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server, maxPayload: 32_000 });

function makeCode() {
  let code;
  do { code = Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join(''); }
  while (rooms.has(code));
  return code;
}
function send(ws, payload) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function cleanName(value) {
  const name = String(value || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 20);
  return name || 'Spieler';
}
function cleanQuestions(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;
  const questions = [];
  for (const item of value) {
    const text = String(item?.text || '').trim().slice(0, 180);
    const answers = Array.isArray(item?.answers) ? item.answers.map((a) => String(a || '').trim().slice(0, 100)) : [];
    const correct = Number(item?.correct);
    if (!text || ![2, 4].includes(answers.length) || answers.some((a) => !a) || !Number.isInteger(correct) || correct < 0 || correct >= answers.length) return null;
    questions.push({ text, answers, correct });
  }
  return questions;
}
function publicRoom(room, viewerId) {
  const result = {
    code: room.code,
    ownerId: room.ownerId,
    questionMakerId: room.questionMakerId,
    phase: room.phase,
    questionCount: room.questions.length,
    questionIndex: room.questionIndex,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: p.score, connected: !!p.ws })),
    answers: room.answers.map(({ playerId, optionIndex }) => ({ playerId, optionIndex }))
  };
  if (room.phase === 'waiting' && viewerId === room.questionMakerId) result.questions = room.questions;
  if (['playing', 'reveal'].includes(room.phase) && room.questions[room.questionIndex]) {
    const q = room.questions[room.questionIndex];
    result.currentQuestion = { text: q.text, answers: q.answers };
    if (room.phase === 'reveal') result.currentQuestion.correct = q.correct;
  }
  return result;
}
function broadcast(room) {
  for (const player of room.players.values()) send(player.ws, { type: 'room', room: publicRoom(room, player.id), playerId: player.id });
}
function getContext(ws, payload) {
  return ws.context && { room: rooms.get(ws.context.code), player: rooms.get(ws.context.code)?.players.get(ws.context.playerId) };
}
function sendError(ws, message) { send(ws, { type: 'error', message }); }
function attach(ws, room, id, name) {
  const existing = room.players.get(id);
  if (!existing && room.players.size >= 6) { sendError(ws, 'Diese Gruppe ist voll (maximal 6 Spieler).'); return false; }
  if (existing?.ws && existing.ws !== ws) existing.ws.close(4001, 'Session moved');
  const player = existing || { id, name, score: 0, ws };
  player.name = name; player.ws = ws; room.players.set(id, player);
  ws.context = { code: room.code, playerId: id };
  broadcast(room); return true;
}
function nextOwner(room) {
  const next = room.players.values().next().value;
  if (next) { room.ownerId = next.id; if (!room.questionMakerId) room.questionMakerId = next.id; }
}
function handle(ws, payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string') return;
  const id = String(payload.playerId || '').slice(0, 80);
  if (payload.type === 'create') {
    if (!id) return sendError(ws, 'Spielerkennung fehlt.');
    const code = makeCode();
    const room = { code, ownerId: id, questionMakerId: id, players: new Map(), questions: [], phase: 'waiting', questionIndex: 0, answers: [] };
    rooms.set(code, room); attach(ws, room, id, cleanName(payload.name)); return;
  }
  if (payload.type === 'join') {
    const code = String(payload.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const room = rooms.get(code);
    if (!room) return sendError(ws, 'Diese Gruppe gibt es nicht mehr. Bitte frage nach einem neuen Link.');
    if (room.phase !== 'waiting' && !room.players.has(id)) return sendError(ws, 'Das Quiz läuft bereits. Neue Spieler können gerade nicht beitreten.');
    return attach(ws, room, id, cleanName(payload.name));
  }
  const context = getContext(ws, payload);
  const room = context?.room, player = context?.player;
  if (!room || !player) return sendError(ws, 'Du bist keiner Gruppe beigetreten. Lade die Seite neu.');
  if (payload.type === 'setOwner') {
    if (player.id !== room.ownerId || room.phase !== 'waiting') return sendError(ws, 'Nur die Gruppenleitung kann die Leitung übertragen.');
    if (!room.players.has(payload.targetId)) return sendError(ws, 'Spieler nicht gefunden.');
    room.ownerId = payload.targetId; broadcast(room); return;
  }
  if (payload.type === 'setQuestionMaker') {
    if (player.id !== room.ownerId || room.phase !== 'waiting') return sendError(ws, 'Nur die Gruppenleitung kann den Fragensteller wählen.');
    if (!room.players.has(payload.targetId)) return sendError(ws, 'Spieler nicht gefunden.');
    room.questionMakerId = payload.targetId; room.questions = []; broadcast(room); return;
  }
  if (payload.type === 'setQuestions') {
    if (player.id !== room.questionMakerId || room.phase !== 'waiting') return sendError(ws, 'Nur der ausgewählte Fragensteller kann Fragen bearbeiten.');
    const questions = cleanQuestions(payload.questions);
    if (!questions) return sendError(ws, 'Prüfe deine Fragen: Jede Frage braucht 2 oder 4 Antworten und eine richtige Antwort.');
    room.questions = questions; broadcast(room); return;
  }
  if (payload.type === 'start') {
    if (player.id !== room.ownerId || room.phase !== 'waiting') return sendError(ws, 'Nur die Gruppenleitung kann das Quiz starten.');
    if (!room.questions.length) return sendError(ws, 'Der Fragensteller muss zuerst Fragen speichern.');
    room.phase = 'playing'; room.questionIndex = 0; room.answers = [];
    for (const member of room.players.values()) member.score = 0;
    broadcast(room); return;
  }
  if (payload.type === 'answer') {
    if (room.phase !== 'playing' || Number(payload.questionIndex) !== room.questionIndex) return;
    const question = room.questions[room.questionIndex];
    const optionIndex = Number(payload.optionIndex);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= question.answers.length || room.answers.some((a) => a.playerId === player.id)) return;
    room.answers.push({ playerId: player.id, optionIndex });
    if (optionIndex === question.correct) player.score += 1;
    broadcast(room); return;
  }
  if (payload.type === 'reveal') {
    if (player.id !== room.ownerId || room.phase !== 'playing') return;
    room.phase = 'reveal'; broadcast(room); return;
  }
  if (payload.type === 'next') {
    if (player.id !== room.ownerId || room.phase !== 'reveal') return;
    room.questionIndex += 1; room.answers = [];
    room.phase = room.questionIndex >= room.questions.length ? 'results' : 'playing';
    broadcast(room); return;
  }
  if (payload.type === 'reset') {
    if (player.id !== room.ownerId || room.phase !== 'results') return;
    room.phase = 'waiting'; room.questionIndex = 0; room.answers = []; room.questions = [];
    for (const member of room.players.values()) member.score = 0;
    broadcast(room); return;
  }
  if (payload.type === 'leave') leave(ws);
}
function leave(ws) {
  const context = ws.context; if (!context) return;
  const room = rooms.get(context.code); const player = room?.players.get(context.playerId);
  if (!room || !player || player.ws !== ws) return;
  room.players.delete(player.id);
  if (!room.players.size) { rooms.delete(room.code); return; }
  if (room.ownerId === player.id) nextOwner(room);
  if (room.questionMakerId === player.id) room.questionMakerId = room.ownerId;
  if (room.answers.some((a) => a.playerId === player.id)) room.answers = room.answers.filter((a) => a.playerId !== player.id);
  broadcast(room);
}
wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let payload; try { payload = JSON.parse(raw.toString()); } catch { return sendError(ws, 'Ungültige Nachricht.'); }
    try { handle(ws, payload); } catch (error) { console.error('message handler:', error); sendError(ws, 'Da ist etwas schiefgelaufen. Bitte versuche es erneut.'); }
  });
  ws.on('close', () => leave(ws));
});

setInterval(() => {
  for (const [code, room] of rooms) {
    for (const [id, player] of room.players) if (!player.ws || player.ws.readyState !== WebSocket.OPEN) room.players.delete(id);
    if (!room.players.size) rooms.delete(code);
    else { if (!room.players.has(room.ownerId)) nextOwner(room); if (!room.players.has(room.questionMakerId)) room.questionMakerId = room.ownerId; broadcast(room); }
  }
}, 30_000).unref();
server.listen(PORT, '0.0.0.0', () => console.log(`Rundenquiz WebSocket listening on ${PORT}`));
