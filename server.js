// ============================================================================
// Time Bomb — 4 joueurs — serveur Node.js / Express / Socket.io
// ============================================================================
// Toute la logique de jeu est autoritaire côté serveur : chaque client ne
// reçoit que la vue à laquelle il a droit (ses propres cartes en clair,
// celles des autres masquées tant qu'elles ne sont pas retournées).
// ============================================================================

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { randomUUID } = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// ----------------------------------------------------------------------------
// Constantes de jeu
// ----------------------------------------------------------------------------
const MAX_PLAYERS = 4;
const CARDS_PER_PLAYER = 4;
const TOTAL_CARDS = MAX_PLAYERS * CARDS_PER_PLAYER; // 16
const MAX_ROUNDS = 4;
const MAX_TURNS_PER_ROUND = 4;
// Nombre de câbles de désamorçage nécessaires, décroissant à chaque manche
// pour faire monter la tension (règle maison assumée, cf. README).
const DEFUSAL_SCHEDULE = [4, 3, 2, 1];

const FLAVOR_NEUTRAL = [
  "un câble gris, banal.",
  "un simple bout de ficelle.",
  "rien d'inquiétant... en apparence.",
  "un fil sans importance.",
];
const FLAVOR_DEFUSAL = [
  "un câble de désamorçage ! Une pince vient de le sectionner.",
  "un câble de désamorçage, coupé net.",
  "un câble de désamorçage — un soupir de soulagement se fait entendre.",
];

const COLORS = ['#e63946', '#2a9d8f', '#f4a300', '#6a4c93'];

// ----------------------------------------------------------------------------
// État en mémoire : une Map de salons (code à 4 chiffres -> Room)
// ----------------------------------------------------------------------------
const rooms = new Map();

function makeRoomCode() {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (rooms.has(code));
  return code;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickFlavor(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// ----------------------------------------------------------------------------
// Room : un salon de jeu
// ----------------------------------------------------------------------------
class Room {
  constructor(code, hostSocketId) {
    this.code = code;
    this.hostId = hostSocketId;
    this.players = []; // { id (socket.id), pseudo, color, connected }
    this.state = 'lobby'; // 'lobby' | 'playing' | 'ended'
    this.settings = { numTerrorists: 1 };
    this.game = null;
  }

  addPlayer(socketId, pseudo, color) {
    this.players.push({ id: socketId, pseudo, color, connected: true });
  }

  getPlayer(id) {
    return this.players.find((p) => p.id === id);
  }

  isFull() {
    return this.players.length >= MAX_PLAYERS;
  }

  // -- Démarrage de partie ---------------------------------------------------
  startGame() {
    const numTerrorists = this.settings.numTerrorists === 2 ? 2 : 1;
    const ids = shuffle(this.players.map((p) => p.id));
    const roleMap = {};
    ids.forEach((id, i) => {
      roleMap[id] = i < numTerrorists ? 'terrorist' : 'investigator';
    });

    this.state = 'playing';
    this.game = {
      round: 1,
      maxRounds: MAX_ROUNDS,
      turnsThisRound: 0,
      maxTurnsPerRound: MAX_TURNS_PER_ROUND,
      numTerrorists,
      roles: roleMap,
      hands: {},
      activePlayerId: null,
      defusalFoundThisRound: 0,
      defusalNeededThisRound: DEFUSAL_SCHEDULE[0],
      log: [],
      winner: null,
      finished: false,
    };

    this.dealRound();
    this.pushLog(
      `La partie commence ! ${numTerrorists === 2 ? '2 Terroristes' : '1 Terroriste'} se cache${
        numTerrorists === 2 ? 'nt' : ''
      } parmi vous.`,
      'system'
    );
  }

  dealRound() {
    const g = this.game;
    g.defusalNeededThisRound = DEFUSAL_SCHEDULE[g.round - 1] ?? 1;
    g.defusalFoundThisRound = 0;
    g.turnsThisRound = 0;

    const deck = [];
    for (let i = 0; i < g.numTerrorists; i++) deck.push('bomb');
    for (let i = 0; i < g.defusalNeededThisRound; i++) deck.push('defusal');
    while (deck.length < TOTAL_CARDS) deck.push('neutral');
    const shuffled = shuffle(deck);

    g.hands = {};
    this.players.forEach((p, idx) => {
      const cards = shuffled.slice(idx * CARDS_PER_PLAYER, (idx + 1) * CARDS_PER_PLAYER);
      g.hands[p.id] = cards.map((type) => ({ id: randomUUID(), type, revealed: false }));
    });

    // Le premier joueur de chaque manche tourne (rotation), pour équilibrer.
    const starterIdx = (g.round - 1) % this.players.length;
    g.activePlayerId = this.players[starterIdx].id;

    this.pushLog(`— Manche ${g.round}/${MAX_ROUNDS} — Distribution des cartes.`, 'round');
  }

  pushLog(text, type = 'info') {
    this.game.log.push({ id: randomUUID(), text, type, ts: Date.now() });
    if (this.game.log.length > 200) this.game.log.shift();
  }

  // -- Action de jeu : retourner une carte -----------------------------------
  flipCard(actorId, targetPlayerId, cardId) {
    const g = this.game;
    if (!g || g.finished) return { error: "La partie est terminée." };
    if (this.state !== 'playing') return { error: "La partie n'a pas commencé." };
    if (g.activePlayerId !== actorId) return { error: "Ce n'est pas ton tour." };
    if (targetPlayerId === actorId) return { error: "Choisis un adversaire, pas toi-même." };

    const target = this.getPlayer(targetPlayerId);
    const actor = this.getPlayer(actorId);
    if (!target) return { error: 'Joueur cible introuvable.' };

    const hand = g.hands[targetPlayerId];
    const card = hand.find((c) => c.id === cardId);
    if (!card) return { error: 'Carte introuvable.' };
    if (card.revealed) return { error: 'Cette carte est déjà retournée.' };

    card.revealed = true;
    g.turnsThisRound += 1;

    if (card.type === 'bomb') {
      this.pushLog(
        `💥 ${actor.pseudo} a retourné une carte chez ${target.pseudo} : LA BOMBE ! Elle explose.`,
        'bomb'
      );
      g.winner = 'terrorists';
      g.finished = true;
      this.state = 'ended';
      return { ok: true };
    }

    if (card.type === 'defusal') {
      g.defusalFoundThisRound += 1;
      this.pushLog(
        `✂️ ${actor.pseudo} a retourné une carte chez ${target.pseudo} : ${pickFlavor(
          FLAVOR_DEFUSAL
        )}`,
        'defusal'
      );
      if (g.defusalFoundThisRound >= g.defusalNeededThisRound) {
        this.pushLog(
          `✅ Tous les câbles de désamorçage de la manche ont été trouvés ! Les Enquêteurs gagnent.`,
          'win'
        );
        g.winner = 'investigators';
        g.finished = true;
        this.state = 'ended';
        return { ok: true };
      }
    } else {
      this.pushLog(
        `${actor.pseudo} a retourné une carte chez ${target.pseudo} : ${pickFlavor(FLAVOR_NEUTRAL)}`,
        'neutral'
      );
    }

    // Le tour passe au joueur dont la carte vient d'être retournée.
    g.activePlayerId = targetPlayerId;

    // Fin de manche sans résolution ?
    if (g.turnsThisRound >= g.maxTurnsPerRound) {
      if (g.round >= g.maxRounds) {
        this.pushLog(
          `⏱️ La dernière manche s'achève sans que la bombe ni tous les désamorçages n'aient été trouvés. Le temps joue pour les Terroristes : ils gagnent !`,
          'win'
        );
        g.winner = 'terrorists';
        g.finished = true;
        this.state = 'ended';
      } else {
        g.round += 1;
        this.pushLog(
          `Fin de la manche sans résolution. Nouvelle manche, tension accrue (moins de désamorçages en jeu).`,
          'round'
        );
        this.dealRound();
      }
    }

    return { ok: true };
  }

  // -- Construction de la vue envoyée à un joueur donné ----------------------
  viewFor(playerId) {
    const base = {
      code: this.code,
      hostId: this.hostId,
      state: this.state,
      settings: this.settings,
      players: this.players.map((p) => ({
        id: p.id,
        pseudo: p.pseudo,
        color: p.color,
        connected: p.connected,
      })),
    };

    if (!this.game) return { ...base, game: null };

    const g = this.game;
    const revealRoles = g.finished; // à la fin, tout le monde voit tout

    const hands = {};
    for (const p of this.players) {
      hands[p.id] = g.hands[p.id].map((c) => {
        const mine = p.id === playerId;
        if (c.revealed || mine || revealRoles) {
          return { id: c.id, type: c.type, revealed: c.revealed };
        }
        return { id: c.id, type: null, revealed: false };
      });
    }

    let myRole = g.roles[playerId] || null;
    let teammates = [];
    if (myRole === 'terrorist' && g.numTerrorists > 1) {
      teammates = this.players
        .filter((p) => g.roles[p.id] === 'terrorist' && p.id !== playerId)
        .map((p) => p.pseudo);
    }

    return {
      ...base,
      game: {
        round: g.round,
        maxRounds: g.maxRounds,
        turnsThisRound: g.turnsThisRound,
        maxTurnsPerRound: g.maxTurnsPerRound,
        numTerrorists: g.numTerrorists,
        defusalFoundThisRound: g.defusalFoundThisRound,
        defusalNeededThisRound: g.defusalNeededThisRound,
        activePlayerId: g.activePlayerId,
        hands,
        myRole,
        teammates,
        log: g.log,
        winner: g.winner,
        finished: g.finished,
        allRoles: revealRoles ? g.roles : null,
      },
    };
  }

  broadcastState() {
    for (const p of this.players) {
      io.to(p.id).emit('game_state', this.viewFor(p.id));
    }
  }

  isEmpty() {
    return this.players.every((p) => !p.connected);
  }
}

// ----------------------------------------------------------------------------
// Sockets
// ----------------------------------------------------------------------------
io.on('connection', (socket) => {
  socket.data.roomCode = null;

  socket.on('create_room', ({ pseudo, color }, ack) => {
    pseudo = String(pseudo || 'Joueur').trim().slice(0, 20) || 'Joueur';
    const code = makeRoomCode();
    const room = new Room(code, socket.id);
    room.addPlayer(socket.id, pseudo, color || COLORS[0]);
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;
    ack && ack({ ok: true, code });
    room.broadcastState();
  });

  socket.on('join_room', ({ code, pseudo, color }, ack) => {
    code = String(code || '').trim();
    const room = rooms.get(code);
    if (!room) return ack && ack({ ok: false, error: "Ce salon n'existe pas." });
    if (room.state !== 'lobby') return ack && ack({ ok: false, error: 'La partie a déjà commencé.' });
    if (room.isFull()) return ack && ack({ ok: false, error: 'Ce salon est complet (4/4).' });

    pseudo = String(pseudo || 'Joueur').trim().slice(0, 20) || 'Joueur';
    room.addPlayer(socket.id, pseudo, color || COLORS[room.players.length % COLORS.length]);
    socket.join(code);
    socket.data.roomCode = code;
    ack && ack({ ok: true, code });
    room.broadcastState();
  });

  socket.on('update_settings', ({ numTerrorists }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id || room.state !== 'lobby') return;
    room.settings.numTerrorists = numTerrorists === 2 ? 2 : 1;
    room.broadcastState();
  });

  socket.on('start_game', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    if (room.hostId !== socket.id) return;
    if (room.players.length !== MAX_PLAYERS) return;
    if (room.state !== 'lobby') return;
    room.startGame();
    room.broadcastState();
  });

  socket.on('flip_card', ({ targetPlayerId, cardId }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const result = room.flipCard(socket.id, targetPlayerId, cardId);
    if (result.error) {
      io.to(socket.id).emit('action_error', { message: result.error });
      return;
    }
    room.broadcastState();
  });

  socket.on('play_again', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    if (room.hostId !== socket.id) return;
    room.state = 'lobby';
    room.game = null;
    room.broadcastState();
  });

  socket.on('leave_room', () => handleLeave(socket));
  socket.on('disconnect', () => handleLeave(socket));
});

function handleLeave(socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) return;

  const player = room.getPlayer(socket.id);
  if (player) player.connected = false;

  // Retire le joueur de la liste s'il était encore en lobby (évite les
  // salons bloqués sur un fantôme avant que la partie démarre).
  if (room.state === 'lobby') {
    room.players = room.players.filter((p) => p.id !== socket.id);
    if (room.hostId === socket.id && room.players.length > 0) {
      room.hostId = room.players[0].id;
    }
  }

  socket.data.roomCode = null;

  if (room.players.length === 0 || room.isEmpty()) {
    rooms.delete(code);
    return;
  }
  room.broadcastState();
}

server.listen(PORT, () => {
  console.log(`Time Bomb server listening on port ${PORT}`);
});
