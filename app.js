(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const defaultServer = location.protocol === 'https:' ? `wss://${location.host}` : `ws://${location.host}`;
  const SERVER = (window.RUNDENQUIZ_SERVER || params.get('server') || defaultServer).trim();
  const playerId = sessionStorage.getItem('rundenquiz-player-id') || crypto.randomUUID();
  sessionStorage.setItem('rundenquiz-player-id', playerId);
  let socket = null;
  let room = null;
  let currentView = 'welcome';
  let toastTimer;
  let localQuestions = [];
  let hasAnswered = false;
  let createPending = false;
  let pendingCode = params.get('room') || '';

  const safeText = (value) => String(value ?? '');
  const send = (type, data = {}) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      showToast('Noch keine Serververbindung. Siehe README.md.');
      return false;
    }
    socket.send(JSON.stringify({ type, ...data }));
    return true;
  };
  const showToast = (message) => {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 3000);
  };
  const setConnection = (connected, label) => {
    $('connection-dot').classList.toggle('offline', !connected);
    $('connection-label').textContent = label;
  };
  const setView = (view) => {
    currentView = view;
    $('welcome-view').classList.toggle('hidden', view !== 'welcome');
    $('room-view').classList.toggle('hidden', view !== 'room');
  };
  const error = (message) => {
    if (currentView === 'welcome') $('entry-error').textContent = message;
    else $('room-error').textContent = message;
  };
  const getName = () => $('player-name').value.trim().slice(0, 20);
  const connect = (action, data) => {
    if (!SERVER) {
      error('Die WebSocket-Serveradresse fehlt noch. Siehe README.md → Veröffentlichen.');
      return;
    }
    if (!/^wss?:\/\//i.test(SERVER)) {
      error('Die Serveradresse muss mit wss:// beginnen.');
      return;
    }
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: action, playerId, ...data }));
      return;
    }
    pendingCode = data.code || '';
    createPending = action === 'create';
    setConnection(false, 'Verbinde …');
    try { socket = new WebSocket(SERVER); }
    catch { setConnection(false, 'Nicht verbunden'); error('Die Serveradresse ist ungültig.'); return; }
    socket.addEventListener('open', () => {
      setConnection(true, 'Verbunden');
      socket.send(JSON.stringify({ type: action, playerId, ...data }));
    });
    socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      handleMessage(message);
    });
    socket.addEventListener('close', () => {
      setConnection(false, 'Verbindung getrennt');
      if (room) showToast('Die Verbindung wurde unterbrochen. Lade die Seite neu, um erneut beizutreten.');
    });
    socket.addEventListener('error', () => {
      setConnection(false, 'Verbindung fehlgeschlagen');
      error('Server nicht erreichbar. Prüfe die Serveradresse und ob der Server läuft.');
    });
  };
  const handleMessage = (message) => {
    if (message.type === 'error') { error(message.message); return; }
    if (message.type === 'room') {
      room = message.room;
      if (message.playerId) sessionStorage.setItem('rundenquiz-player-id', message.playerId);
      setView('room');
      history.replaceState(null, '', `?room=${encodeURIComponent(room.code)}`);
      $('room-error').textContent = '';
      renderRoom();
    }
  };
  const myPlayer = () => room?.players?.find((player) => player.id === playerId);
  const isOwner = () => room?.ownerId === playerId;
  const isQuestionMaker = () => room?.questionMakerId === playerId;

  function renderRoom() {
    if (!room) return;
    const me = myPlayer();
    $('room-title').textContent = `${me?.name || 'Deine'}s Gruppe`;
    $('room-subtitle').textContent = `Code ${room.code} · ${room.players.length} von 6 Plätzen belegt`;
    $('player-count').textContent = `${room.players.length} / 6`;
    $('connection-label').textContent = 'Mit der Runde verbunden';
    $('players-list').replaceChildren();
    room.players.forEach((player, index) => {
      const row = document.createElement('div'); row.className = 'player-row';
      const avatar = document.createElement('div'); avatar.className = `avatar color-${index % 6}`; avatar.textContent = initials(player.name);
      const info = document.createElement('div'); info.className = 'player-info';
      const name = document.createElement('div'); name.className = 'player-name'; name.textContent = player.name + (player.id === playerId ? ' (du)' : '');
      const role = document.createElement('div'); role.className = 'player-role';
      if (player.id === room.ownerId) { role.textContent = '♛ Gruppenleitung'; role.classList.add('owner'); }
      else if (player.id === room.questionMakerId) { role.textContent = '✎ Fragensteller'; role.classList.add('author'); }
      else role.textContent = player.connected === false ? 'Verbindung getrennt' : 'Mitspieler';
      info.append(name, role); row.append(avatar, info);
      if (isOwner() && player.id !== playerId) {
        const transfer = document.createElement('button'); transfer.className = 'transfer-button'; transfer.textContent = 'Leitung geben';
        transfer.addEventListener('click', () => send('setOwner', { targetId: player.id })); row.append(transfer);
      }
      $('players-list').append(row);
    });
    $('invite-hint').textContent = `${Math.max(0, 6 - room.players.length)} Plätze frei · Link nur für diese Gruppe`;
    renderLeaderControls();
    $('author-panel').classList.toggle('hidden', !(room.phase === 'waiting' && isQuestionMaker()));
    $('waiting-panel').classList.toggle('hidden', room.phase !== 'waiting');
    $('play-panel').classList.toggle('hidden', !['playing', 'reveal'].includes(room.phase));
    $('results-panel').classList.toggle('hidden', room.phase !== 'results');
    if (room.phase === 'waiting') renderWaiting();
    if (room.phase === 'playing' || room.phase === 'reveal') renderQuestion();
    if (room.phase === 'results') renderResults();
  }
  function renderLeaderControls() {
    const select = $('question-maker');
    const previous = room.questionMakerId;
    select.replaceChildren();
    room.players.forEach((player) => {
      const option = document.createElement('option'); option.value = player.id; option.textContent = player.name;
      option.selected = player.id === previous; select.append(option);
    });
    select.disabled = !isOwner() || room.phase !== 'waiting';
    select.onchange = () => send('setQuestionMaker', { targetId: select.value });
    $('leader-panel').classList.toggle('leader-is-view', !isOwner());
    $('start-game').disabled = !isOwner() || room.phase !== 'waiting' || !room.questionCount;
    $('start-game').onclick = () => send('start');
    if (!isOwner()) $('leader-note').textContent = `${room.players.find((p) => p.id === room.ownerId)?.name || 'Die Gruppenleitung'} entscheidet über Rolle und Start.`;
    else $('leader-note').textContent = room.questionCount ? `${room.questionCount} Fragen bereit — du kannst starten.` : 'Wartet, bis der Fragensteller Fragen erstellt.';
  }
  function renderWaiting() {
    const maker = room.players.find((p) => p.id === room.questionMakerId);
    $('waiting-title').textContent = maker ? `${maker.name} erstellt die Fragen.` : 'Wählt einen Fragensteller.';
    $('waiting-copy').textContent = room.questionCount ? `${room.questionCount} Fragen sind bereit. Die Gruppenleitung kann starten, wenn alle da sind.` : 'Teile den Einladungslink. Die Gruppenleitung bestimmt, wer die Fragen erstellt.';
    if (room.questions && isQuestionMaker()) {
      localQuestions = room.questions.map((q) => structuredClone(q));
      renderEditor();
    }
  }
  function questionCard(question, index) {
    const card = document.createElement('article'); card.className = 'question-editor';
    const head = document.createElement('div'); head.className = 'question-editor-head';
    const title = document.createElement('strong'); title.textContent = `FRAGE ${index + 1}`;
    const remove = document.createElement('button'); remove.className = 'remove-question'; remove.type = 'button'; remove.setAttribute('aria-label', 'Frage entfernen'); remove.textContent = '×';
    remove.addEventListener('click', () => { localQuestions.splice(index, 1); renderEditor(); });
    head.append(title, remove);
    const questionInput = document.createElement('input'); questionInput.className = 'text-input editor-question-input'; questionInput.maxLength = 180; questionInput.placeholder = 'Schreibe hier deine Frage …'; questionInput.value = question.text || '';
    questionInput.addEventListener('input', () => { question.text = questionInput.value; });
    const countRow = document.createElement('div'); countRow.className = 'answer-count-row';
    const countLabel = document.createElement('span'); countLabel.textContent = 'ANTWORTEN';
    const segmented = document.createElement('div'); segmented.className = 'segmented';
    [2, 4].forEach((count) => {
      const choice = document.createElement('button'); choice.type = 'button'; choice.textContent = String(count); choice.classList.toggle('active', question.answers.length === count);
      choice.addEventListener('click', () => {
        while (question.answers.length < count) question.answers.push('');
        question.answers = question.answers.slice(0, count);
        if (question.correct >= count) question.correct = 0;
        renderEditor();
      }); segmented.append(choice);
    });
    countRow.append(countLabel, segmented);
    const grid = document.createElement('div'); grid.className = 'answer-editor-grid';
    question.answers.forEach((answer, answerIndex) => {
      const wrapper = document.createElement('label'); wrapper.className = 'answer-editor';
      const input = document.createElement('input'); input.className = 'text-input'; input.maxLength = 100; input.placeholder = `Antwort ${String.fromCharCode(65 + answerIndex)}`; input.value = answer;
      input.addEventListener('input', () => { question.answers[answerIndex] = input.value; });
      const radio = document.createElement('input'); radio.type = 'radio'; radio.name = `correct-${index}`; radio.checked = question.correct === answerIndex; radio.setAttribute('aria-label', 'Richtige Antwort');
      radio.addEventListener('change', () => { question.correct = answerIndex; });
      const marker = document.createElement('span'); marker.className = 'answer-radio'; wrapper.append(input, radio, marker); grid.append(wrapper);
    });
    card.append(head, questionInput, countRow, grid); return card;
  }
  function renderEditor() {
    $('question-editor-list').replaceChildren(...localQuestions.map(questionCard));
    $('question-total').textContent = `${localQuestions.length} ${localQuestions.length === 1 ? 'Frage' : 'Fragen'}`;
  }
  function renderQuestion() {
    const question = room.currentQuestion;
    if (!question) return;
    hasAnswered = room.answers?.some((a) => a.playerId === playerId) || false;
    $('question-counter').textContent = `FRAGE ${room.questionIndex + 1} / ${room.questionCount}`;
    $('progress-fill').style.width = `${((room.questionIndex + 1) / room.questionCount) * 100}%`;
    $('score-label').textContent = `${myPlayer()?.score || 0} Punkte`;
    $('question-text').textContent = question.text;
    $('question-author').textContent = `Frage von ${room.players.find((p) => p.id === room.questionMakerId)?.name || 'eurem Fragensteller'}`;
    $('answer-options').replaceChildren();
    question.answers.forEach((answer, index) => {
      const button = document.createElement('button'); button.className = 'answer-option'; button.disabled = hasAnswered || room.phase === 'reveal';
      const letter = document.createElement('span'); letter.className = 'answer-letter'; letter.textContent = String.fromCharCode(65 + index);
      const text = document.createElement('span'); text.textContent = answer; button.append(letter, text);
      const selected = room.answers?.find((a) => a.playerId === playerId);
      if (selected && selected.optionIndex === index) button.classList.add('selected');
      if (room.phase === 'reveal' && index === question.correct) button.classList.add('correct');
      if (room.phase === 'reveal' && selected?.optionIndex === index && index !== question.correct) button.classList.add('incorrect');
      button.addEventListener('click', () => { if (!hasAnswered) { hasAnswered = true; send('answer', { questionIndex: room.questionIndex, optionIndex: index }); } });
      $('answer-options').append(button);
    });
    const allAnswered = room.answers?.length >= room.players.length;
    $('answer-feedback').textContent = room.phase === 'reveal'
      ? `Richtig ist: ${question.answers[question.correct]} · ${room.answers.length} ${room.answers.length === 1 ? 'Antwort' : 'Antworten'} abgegeben`
      : hasAnswered ? 'Antwort gespeichert — warte auf die anderen.' : 'Wähle eine Antwort aus.';
    const next = $('next-question'); next.classList.toggle('hidden', !(room.phase === 'reveal' && isOwner()));
    next.textContent = room.questionIndex + 1 >= room.questionCount ? 'Ergebnisse ansehen ✦' : 'Nächste Frage →';
    next.onclick = () => send('next');
    if (allAnswered && isOwner() && room.phase === 'playing') send('reveal');
  }
  function renderResults() {
    const sorted = [...room.players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    $('scoreboard').replaceChildren();
    sorted.forEach((player, index) => {
      const row = document.createElement('div'); row.className = 'score-row';
      const place = document.createElement('span'); place.className = 'score-place'; place.textContent = `${index + 1}.`;
      const name = document.createElement('span'); name.className = 'player-name'; name.textContent = player.name;
      const score = document.createElement('span'); score.className = 'score-points'; score.textContent = `${player.score} Pkt.`;
      row.append(place, name, score); $('scoreboard').append(row);
    });
    $('back-to-room').onclick = () => send('reset');
    $('back-to-room').classList.toggle('hidden', !isOwner());
  }
  function initials(name) { return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase(); }
  function inviteLink() { return `${location.origin}${location.pathname}?room=${encodeURIComponent(room.code)}`; }

  $('player-name').value = localStorage.getItem('rundenquiz-name') || '';
  if (pendingCode) $('room-code').value = pendingCode;
  $('create-room').addEventListener('click', () => {
    const name = getName(); if (!name) { $('entry-error').textContent = 'Gib zuerst deinen Namen ein.'; return; }
    localStorage.setItem('rundenquiz-name', name); $('entry-error').textContent = ''; connect('create', { name });
  });
  $('join-room').addEventListener('click', () => {
    const name = getName(), code = $('room-code').value.trim().toUpperCase();
    if (!name) { $('entry-error').textContent = 'Gib zuerst deinen Namen ein.'; return; }
    if (!code) { $('entry-error').textContent = 'Trage den Gruppencode ein.'; return; }
    localStorage.setItem('rundenquiz-name', name); $('entry-error').textContent = ''; connect('join', { name, code });
  });
  $('room-code').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('join-room').click(); });
  $('copy-invite').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(inviteLink()); showToast('Einladungslink kopiert!'); }
    catch { showToast(`Einladungslink: ${inviteLink()}`); }
  });
  $('leave-room').addEventListener('click', () => { socket?.close(); room = null; history.replaceState(null, '', location.pathname); setView('welcome'); setConnection(!!SERVER, SERVER ? 'Bereit zum Spielen' : 'Serveradresse fehlt'); });
  $('add-question').addEventListener('click', () => { if (localQuestions.length >= 50) return showToast('Maximal 50 Fragen pro Runde.'); localQuestions.push({ text: '', answers: ['', ''], correct: 0 }); renderEditor(); });
  $('save-questions').addEventListener('click', () => {
    if (!localQuestions.length) { $('author-note').textContent = 'Füge erst eine Frage hinzu.'; return; }
    if (localQuestions.some((q) => !q.text.trim() || q.answers.some((answer) => !answer.trim()))) { $('author-note').textContent = 'Bitte fülle jede Frage und alle Antwortmöglichkeiten aus.'; return; }
    if (send('setQuestions', { questions: localQuestions })) $('author-note').textContent = 'Fragen werden gespeichert …';
  });
  $('back-to-room').addEventListener('click', () => send('reset'));
  setConnection(false, SERVER ? 'Bereit zum Spielen' : 'Serveradresse fehlt');
})();
