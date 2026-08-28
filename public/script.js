// ============================================================================
// Time Bomb — client
// ============================================================================

const socket = io();

const COLORS = ['#e63946', '#2a9d8f', '#f4a300', '#6a4c93'];

const els = {
  screens: {
    home: document.getElementById('screen-home'),
    lobby: document.getElementById('screen-lobby'),
    game: document.getElementById('screen-game'),
    end: document.getElementById('screen-end'),
  },
  pseudoInput: document.getElementById('pseudo-input'),
  colorPicker: document.getElementById('color-picker'),
  btnCreate: document.getElementById('btn-create-room'),
  btnJoin: document.getElementById('btn-join-room'),
  joinCodeInput: document.getElementById('join-code-input'),
  homeError: document.getElementById('home-error'),

  lobbyCode: document.getElementById('lobby-code'),
  lobbySeats: document.getElementById('lobby-seats'),
  hostSettings: document.getElementById('host-settings'),
  terroristPicker: document.getElementById('terrorist-count-picker'),
  btnStart: document.getElementById('btn-start-game'),
  lobbyHint: document.getElementById('lobby-hint'),
  btnLeaveLobby: document.getElementById('btn-leave-lobby'),

  hudRound: document.getElementById('hud-round'),
  hudDefusal: document.getElementById('hud-defusal'),
  hudDefusalTotal: document.getElementById('hud-defusal-total'),
  hudRole: document.getElementById('hud-role'),
  bombGlow: null, // set after first render (created in bomb-core)
  turnIndicator: document.getElementById('turn-indicator'),
  seatsRing: document.getElementById('seats-ring'),
  logList: document.getElementById('log-list'),

  endTitle: document.getElementById('end-title'),
  endSubtitle: document.getElementById('end-subtitle'),
  endRoles: document.getElementById('end-roles'),
  btnPlayAgain: document.getElementById('btn-play-again'),
  endWaitHint: document.getElementById('end-wait-hint'),

  toast: document.getElementById('toast'),

  roleRevealOverlay: document.getElementById('role-reveal-overlay'),
  roleRevealFront: document.getElementById('role-reveal-front'),
  roleRevealIcon: document.getElementById('role-reveal-icon'),
  roleRevealLabel: document.getElementById('role-reveal-label'),
  roleRevealTeammates: document.getElementById('role-reveal-teammates'),
};

let myId = null;
let selectedColor = COLORS[0];
let currentRoom = null; // dernier état reçu du serveur
let lastLogCount = 0;
let previousRoomState = null; // pour détecter le tout début d'une partie
let roleRevealTimer = null;

// ----------------------------------------------------------------------------
// Utilitaires
// ----------------------------------------------------------------------------
function showScreen(name) {
  Object.entries(els.screens).forEach(([key, el]) => {
    el.classList.toggle('active', key === name);
  });
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.remove('show'), 3200);
}

function cardIcon(type) {
  if (type === 'bomb') return '💣';
  if (type === 'defusal') return '✂️';
  return '➖';
}

function cardLabel(type) {
  if (type === 'bomb') return 'Bombe';
  if (type === 'defusal') return 'Désamorçage';
  return 'Neutre';
}

// ----------------------------------------------------------------------------
// Écran d'accueil : sélecteur de couleur
// ----------------------------------------------------------------------------
COLORS.forEach((c, i) => {
  const sw = document.createElement('div');
  sw.className = 'color-swatch' + (i === 0 ? ' selected' : '');
  sw.style.background = c;
  sw.addEventListener('click', () => {
    selectedColor = c;
    document.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('selected'));
    sw.classList.add('selected');
  });
  els.colorPicker.appendChild(sw);
});

function currentPseudo() {
  return els.pseudoInput.value.trim() || 'Joueur';
}

els.btnCreate.addEventListener('click', () => {
  els.homeError.textContent = '';
  socket.emit('create_room', { pseudo: currentPseudo(), color: selectedColor }, (res) => {
    if (!res.ok) { els.homeError.textContent = res.error || 'Erreur inconnue.'; return; }
    showScreen('lobby');
  });
});

els.btnJoin.addEventListener('click', () => {
  els.homeError.textContent = '';
  const code = els.joinCodeInput.value.trim();
  if (code.length !== 4) { els.homeError.textContent = 'Le code doit comporter 4 chiffres.'; return; }
  socket.emit('join_room', { code, pseudo: currentPseudo(), color: selectedColor }, (res) => {
    if (!res.ok) { els.homeError.textContent = res.error || 'Erreur inconnue.'; return; }
    showScreen('lobby');
  });
});

els.joinCodeInput.addEventListener('input', () => {
  els.joinCodeInput.value = els.joinCodeInput.value.replace(/\D/g, '').slice(0, 4);
});

// ----------------------------------------------------------------------------
// Lobby
// ----------------------------------------------------------------------------
els.terroristPicker.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  document.querySelectorAll('#terrorist-count-picker .seg-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  socket.emit('update_settings', { numTerrorists: Number(btn.dataset.value) });
});

els.btnStart.addEventListener('click', () => socket.emit('start_game'));
els.btnLeaveLobby.addEventListener('click', () => {
  socket.emit('leave_room');
  location.reload();
});

function renderLobby(room) {
  els.lobbyCode.textContent = room.code;
  els.lobbySeats.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const p = room.players[i];
    const seat = document.createElement('div');
    seat.className = 'lobby-seat' + (p ? ' filled' : '');
    if (p) {
      seat.innerHTML = `
        <div class="seat-token" style="background:${p.color}"></div>
        <div class="seat-name">${escapeHtml(p.pseudo)}</div>
        ${p.id === room.hostId ? '<span class="host-tag">Hôte</span>' : ''}
      `;
    } else {
      seat.innerHTML = `<div class="seat-empty">Place libre</div>`;
    }
    els.lobbySeats.appendChild(seat);
  }

  const isHost = room.hostId === myId;
  els.hostSettings.classList.toggle('hidden', !isHost);
  const canStart = isHost && room.players.length === 4;
  els.btnStart.classList.toggle('hidden', !canStart);
  els.lobbyHint.textContent = room.players.length === 4
    ? (isHost ? 'Prêt ! Lance la partie quand tu veux.' : "L'hôte peut lancer la partie.")
    : `En attente d'autres joueurs (${room.players.length}/4)…`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ----------------------------------------------------------------------------
// Table de jeu
// ----------------------------------------------------------------------------
const SEAT_POS_ORDER = ['bottom', 'right', 'top', 'left'];

function rotatedPlayers(players) {
  const myIdx = players.findIndex((p) => p.id === myId);
  if (myIdx === -1) return players;
  return players.slice(myIdx).concat(players.slice(0, myIdx));
}

function renderGame(room) {
  const g = room.game;
  if (!g) return;

  els.hudRound.textContent = g.round;
  els.hudDefusal.textContent = g.defusalFoundThisRound;
  els.hudDefusalTotal.textContent = g.defusalNeededThisRound;

  els.hudRole.textContent = g.myRole === 'terrorist' ? 'Terroriste 💣' : 'Enquêteur 🔍';
  els.hudRole.className = 'role-pill ' + (g.myRole === 'terrorist' ? 'role-terrorist' : 'role-investigator');
  if (g.myRole === 'terrorist' && g.teammates && g.teammates.length) {
    els.hudRole.textContent += ` (avec ${g.teammates.join(', ')})`;
  }

  const tense = g.defusalNeededThisRound - g.defusalFoundThisRound <= 1 || g.round >= 3;
  const glow = document.querySelector('.bomb-glow');
  if (glow) glow.classList.toggle('tense', tense);

  const isMyTurn = g.activePlayerId === myId;
  els.turnIndicator.classList.toggle('mine', isMyTurn);
  if (isMyTurn) {
    els.turnIndicator.textContent = 'À toi de jouer — choisis une carte chez un adversaire';
  } else {
    const activeP = room.players.find((p) => p.id === g.activePlayerId);
    els.turnIndicator.textContent = activeP ? `Au tour de ${activeP.pseudo}…` : '…';
  }

  const players = rotatedPlayers(room.players);
  els.seatsRing.innerHTML = '';
  players.forEach((p, i) => {
    const pos = SEAT_POS_ORDER[i] || 'bottom';
    const seatEl = document.createElement('div');
    seatEl.className = 'seat';
    seatEl.dataset.pos = pos;
    if (p.id === g.activePlayerId) seatEl.classList.add('active-turn');
    if (!p.connected) seatEl.classList.add('disconnected');

    const isMe = p.id === myId;
    const hand = g.hands[p.id] || [];

    const cardsHtml = hand.map((c) => {
      if (c.revealed) {
        return `
          <div class="card revealed" data-card-id="${c.id}">
            <div class="card-inner">
              <div class="card-face card-back"></div>
              <div class="card-face card-front type-${c.type}"></div>
            </div>
          </div>`;
      }
      if (isMe) {
        // Je vois mes propres cartes (icône discrète), même non retournées officiellement.
        const peekClass = c.type === 'bomb' ? 'peek-bomb' : c.type === 'defusal' ? 'peek-defusal' : 'peek-neutral';
        return `
          <div class="card mine-peek" data-card-id="${c.id}" title="${cardLabel(c.type)}">
            <div class="card-face card-back"></div>
            <div class="peek-icon ${peekClass}">${cardIcon(c.type)}</div>
          </div>`;
      }
      const clickable = isMyTurn && !isMe;
      return `
        <div class="card${clickable ? ' clickable' : ''}" data-card-id="${c.id}" data-target-id="${p.id}">
          <div class="card-face card-back"></div>
        </div>`;
    }).join('');

    seatEl.innerHTML = `
      <div class="hand">${cardsHtml}</div>
      <div class="seat-header">
        <span class="dot" style="background:${p.color}"></span>
        <span>${escapeHtml(p.pseudo)}${isMe ? ' (toi)' : ''}</span>
      </div>
    `;
    els.seatsRing.appendChild(seatEl);
  });

  // Clics sur les cartes des adversaires
  els.seatsRing.querySelectorAll('.card.clickable').forEach((cardEl) => {
    cardEl.addEventListener('click', () => {
      const cardId = cardEl.dataset.cardId;
      const targetId = cardEl.dataset.targetId;
      socket.emit('flip_card', { targetPlayerId: targetId, cardId });
    });
  });

  renderLog(g.log);

  if (g.finished) {
    setTimeout(() => renderEnd(room), 900);
  }
}

function renderLog(log) {
  if (log.length === lastLogCount) return;
  lastLogCount = log.length;
  els.logList.innerHTML = log.map((entry) => (
    `<div class="log-entry ${entry.type}">${escapeHtml(entry.text)}</div>`
  )).join('');
  els.logList.scrollTop = els.logList.scrollHeight;
}

// ----------------------------------------------------------------------------
// Fin de partie
// ----------------------------------------------------------------------------
function renderEnd(room) {
  const g = room.game;
  const won = g.winner === 'terrorists' ? 'terrorists' : 'investigators';
  els.endTitle.textContent = won === 'terrorists'
    ? '💥 La bombe a explosé'
    : '✂️ Bombe désamorcée';
  els.endTitle.className = 'end-title ' + won;
  els.endSubtitle.textContent = won === 'terrorists'
    ? 'Les Terroristes ont gagné.'
    : 'Les Enquêteurs ont gagné.';

  els.endRoles.innerHTML = room.players.map((p, i) => {
    const role = g.allRoles ? g.allRoles[p.id] : null;
    const roleLabel = role === 'terrorist' ? 'Terroriste' : 'Enquêteur';
    return `
      <div class="role-flip">
        <div class="role-flip-inner" style="--i:${i}">
          <div class="role-flip-face role-flip-back"></div>
          <div class="role-flip-face role-flip-front ${role}">
            <span class="rname">${escapeHtml(p.pseudo)}</span>
            <span class="rrole">${roleLabel}</span>
          </div>
        </div>
      </div>`;
  }).join('');

  const isHost = room.hostId === myId;
  els.btnPlayAgain.classList.toggle('hidden', !isHost);
  els.endWaitHint.classList.toggle('hidden', isHost);

  showScreen('end');
}

els.btnPlayAgain.addEventListener('click', () => socket.emit('play_again'));

// ----------------------------------------------------------------------------
// Révélation de rôle en début de partie
// ----------------------------------------------------------------------------
function showRoleReveal(room) {
  const g = room.game;
  if (!g) return;

  const isTerrorist = g.myRole === 'terrorist';
  els.roleRevealFront.classList.toggle('terrorist', isTerrorist);
  els.roleRevealFront.classList.toggle('investigator', !isTerrorist);
  els.roleRevealIcon.textContent = isTerrorist ? '💣' : '🔍';
  els.roleRevealLabel.textContent = isTerrorist ? 'Terroriste' : 'Enquêteur';
  els.roleRevealTeammates.textContent = (isTerrorist && g.teammates && g.teammates.length)
    ? `Avec ${g.teammates.join(', ')}`
    : '';

  els.roleRevealOverlay.classList.remove('hidden');
  els.roleRevealOverlay.classList.remove('revealed');

  // On laisse la carte "de dos" s'afficher un court instant avant de la
  // retourner, pour un vrai effet de révélation plutôt qu'un flash.
  clearTimeout(roleRevealTimer);
  requestAnimationFrame(() => {
    roleRevealTimer = setTimeout(() => {
      els.roleRevealOverlay.classList.add('revealed');
    }, 400);
  });

  // Disparition automatique si le joueur ne clique pas.
  clearTimeout(showRoleReveal._autoHide);
  showRoleReveal._autoHide = setTimeout(hideRoleReveal, 5000);
}

function hideRoleReveal() {
  els.roleRevealOverlay.classList.add('hidden');
  els.roleRevealOverlay.classList.remove('revealed');
  clearTimeout(roleRevealTimer);
  clearTimeout(showRoleReveal._autoHide);
}

els.roleRevealOverlay.addEventListener('click', hideRoleReveal);

// ----------------------------------------------------------------------------
// Réception de l'état du salon
// ----------------------------------------------------------------------------
socket.on('connect', () => { myId = socket.id; });

socket.on('game_state', (room) => {
  currentRoom = room;
  if (!myId) myId = socket.id;

  const gameJustStarted = previousRoomState !== 'playing' && room.state === 'playing';

  if (room.state === 'lobby') {
    lastLogCount = 0;
    hideRoleReveal();
    showScreen('lobby');
    renderLobby(room);
  } else if (room.state === 'playing') {
    showScreen('game');
    renderGame(room);
    if (gameJustStarted) showRoleReveal(room);
  } else if (room.state === 'ended') {
    renderGame(room); // met à jour le journal une dernière fois
    renderEnd(room);
  }

  previousRoomState = room.state;
});

socket.on('action_error', ({ message }) => showToast(message));
