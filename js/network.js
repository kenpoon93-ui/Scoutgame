/**
 * SCOUT Online - Serverless P2P Multiplayer Layer
 * Primary transport: PeerJS (WebRTC DataChannels over internet, no backend required)
 * Fallback/Local transport: BroadcastChannel (instant multi-tab play even offline)
 *
 * Topology: Host-authoritative star network.
 *  - Host registers Peer ID: "scout-p2p-v1-" + ROOM_CODE
 *  - Guests connect directly to Host via WebRTC DataChannel
 *  - Host validates moves via ScoutEngine and broadcasts personalized player views
 *    (so nobody can inspect opponents' hidden cards in DevTools).
 */
(function (global) {
  'use strict';

  const PEER_PREFIX = 'scout-p2p-v1-';
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const AVATARS = ['🎪', '🦁', '🎩', '🤹', '🎭', '🐘', '🎺', '🦊', '🌟', '🎯'];

  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' }
  ];

  function generateRoomCode(len) {
    const length = len || 5;
    let out = '';
    for (let i = 0; i < length; i++) {
      out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return out;
  }

  function getOrCreateSessionIdentity() {
    let id = null;
    try {
      id = sessionStorage.getItem('scout_player_id');
      if (!id) {
        id = 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
        sessionStorage.setItem('scout_player_id', id);
      }
    } catch (e) {
      id = 'p_' + Math.random().toString(36).slice(2, 10);
    }
    return id;
  }

  function createNetworkController(callbacks) {
    const cb = callbacks || {};
    const selfId = getOrCreateSessionIdentity();

    let role = null; // 'host' | 'guest' | null
    let transportMode = 'p2p'; // 'p2p' | 'local'
    let roomCode = '';
    let peer = null;
    let hostConn = null; // Guest's DataConnection to Host
    let bcChannel = null; // BroadcastChannel for instant same-browser multi-tab sync
    const guestConns = new Map(); // playerId -> DataConnection (for PeerJS guests)
    const localGuestIds = new Set(); // playerIds connected via same-browser BroadcastChannel
    const connToPlayerId = new Map();
    let pendingActionTimer = null;

    // Host state
    let lobbyPlayers = []; // { id, name, avatar, isBot, isHost, connected }
    let fullGameState = null;
    let botTimer = null;

    function emitStatus(status, message) {
      if (cb.onStatus) cb.onStatus({ status: status, message: message, roomCode: roomCode, role: role, transportMode: transportMode });
    }

    function emitError(msg) {
      if (cb.onError) cb.onError(msg);
    }

    function emitLobby(players) {
      if (cb.onLobbyUpdate) cb.onLobbyUpdate({
        roomCode: roomCode,
        role: role,
        selfId: selfId,
        transportMode: transportMode,
        players: players,
        gameInProgress: !!fullGameState
      });
    }

    function emitGameView(view) {
      if (cb.onGameView) cb.onGameView(view, selfId);
    }

    function emitReaction(payload) {
      if (cb.onReaction) cb.onReaction(payload);
    }

    function cleanup() {
      if (botTimer) {
        clearTimeout(botTimer);
        botTimer = null;
      }
      if (pendingActionTimer) {
        clearTimeout(pendingActionTimer);
        pendingActionTimer = null;
      }
      guestConns.forEach(function (conn) {
        try { conn.close(); } catch (e) {}
      });
      guestConns.clear();
      localGuestIds.clear();
      connToPlayerId.clear();
      if (hostConn) {
        try { hostConn.close(); } catch (e) {}
        hostConn = null;
      }
      if (peer) {
        try { peer.destroy(); } catch (e) {}
        peer = null;
      }
      if (bcChannel) {
        try { bcChannel.close(); } catch (e) {}
        bcChannel = null;
      }
      role = null;
      roomCode = '';
      lobbyPlayers = [];
      fullGameState = null;
    }

    // =========================================================================
    // HOST LOGIC
    // =========================================================================

    function hostRoom(playerName, avatar, forceLocalOnly, customCode) {
      cleanup();
      role = 'host';
      roomCode = (customCode || generateRoomCode(5)).toUpperCase();
      lobbyPlayers = [{
        id: selfId,
        name: (playerName || 'Showman').trim().slice(0, 18) || 'Showman',
        avatar: avatar || AVATARS[0],
        isBot: false,
        isHost: true,
        connected: true
      }];

      const canUsePeerJS = !forceLocalOnly && typeof global.Peer === 'function';
      if (!canUsePeerJS) {
        startLocalBroadcastHost();
        return;
      }

      transportMode = 'p2p';
      emitStatus('connecting', 'Opening P2P room ' + roomCode + '…');

      let opened = false;
      const fallbackTimeout = setTimeout(function () {
        if (!opened && role === 'host') {
          emitError('PeerJS signaling server timed out — switched room ' + roomCode + ' to Local Tab Mode.');
          if (peer) {
            try { peer.destroy(); } catch (e) {}
            peer = null;
          }
          startLocalBroadcastHost();
        }
      }, 9000);

      try {
        peer = new global.Peer(PEER_PREFIX + roomCode, {
          debug: 1,
          config: { iceServers: ICE_SERVERS }
        });
      } catch (err) {
        clearTimeout(fallbackTimeout);
        startLocalBroadcastHost();
        return;
      }

      peer.on('open', function () {
        opened = true;
        clearTimeout(fallbackTimeout);
        ensureHostBroadcastListener();
        emitStatus('ready', 'Room ' + roomCode + ' is live (Serverless P2P)');
        emitLobby(lobbyPlayers);
      });

      peer.on('connection', function (conn) {
        setupHostPeerConnection(conn);
      });

      peer.on('error', function (err) {
        clearTimeout(fallbackTimeout);
        if (err && err.type === 'unavailable-id') {
          // Room code collision — try a fresh code automatically
          hostRoom(playerName, avatar, false, generateRoomCode(5));
          return;
        }
        if (!opened) {
          emitError('P2P broker unreachable (' + (err.type || 'network') + '). Switched to Local Tab Mode.');
          startLocalBroadcastHost();
        } else {
          emitError('Network notice: ' + (err.message || err.type || 'Connection error'));
        }
      });
    }

    function ensureHostBroadcastListener() {
      if (bcChannel || typeof BroadcastChannel === 'undefined') return;
      bcChannel = new BroadcastChannel('scout_local_room_' + roomCode);
      bcChannel.onmessage = function (ev) {
        const data = ev.data;
        if (!data || data.to !== 'HOST') return;
        if (data.fromId) localGuestIds.add(data.fromId);
        handleIncomingGuestMessage(data.fromId, data.msg, function (reply) {
          if (bcChannel) bcChannel.postMessage({ to: data.fromId, msg: reply });
        });
      };
    }

    function startLocalBroadcastHost() {
      transportMode = 'local';
      ensureHostBroadcastListener();
      emitStatus('ready', 'Room ' + roomCode + ' ready (Local Browser Mode)');
      emitLobby(lobbyPlayers);
    }

    function setupHostPeerConnection(conn) {
      conn.on('data', function (msg) {
        if (!msg || typeof msg !== 'object') return;
        const senderId = msg.playerId || connToPlayerId.get(conn);
        if (msg.type === 'JOIN_REQUEST' && msg.playerId) {
          connToPlayerId.set(conn, msg.playerId);
          guestConns.set(msg.playerId, conn);
        }
        handleIncomingGuestMessage(senderId, msg, function (reply) {
          if (conn.open) conn.send(reply);
        });
      });

      conn.on('close', function () {
        const pid = connToPlayerId.get(conn);
        connToPlayerId.delete(conn);
        if (pid) {
          guestConns.delete(pid);
          const existing = lobbyPlayers.find(function (p) { return p.id === pid; });
          if (existing) {
            if (!fullGameState) {
              // Remove disconnected player if still in lobby
              lobbyPlayers = lobbyPlayers.filter(function (p) { return p.id !== pid; });
            } else {
              existing.connected = false;
            }
            broadcastLobbyAndViews();
          }
        }
      });
    }

    function sendToGuest(playerId, msg) {
      if ((transportMode === 'local' || localGuestIds.has(playerId)) && bcChannel) {
        bcChannel.postMessage({ to: playerId, msg: msg });
        return;
      }
      const conn = guestConns.get(playerId);
      if (conn && conn.open) {
        conn.send(msg);
      }
    }

    function broadcastToAllGuests(buildMsgForPlayer) {
      lobbyPlayers.forEach(function (p) {
        if (p.id === selfId || p.isBot) return;
        const msg = typeof buildMsgForPlayer === 'function' ? buildMsgForPlayer(p.id) : buildMsgForPlayer;
        if (msg) sendToGuest(p.id, msg);
      });
    }

    function broadcastLobbyAndViews() {
      emitLobby(lobbyPlayers);
      broadcastToAllGuests({
        type: 'LOBBY_STATE',
        roomCode: roomCode,
        players: lobbyPlayers,
        gameInProgress: !!fullGameState
      });

      if (fullGameState) {
        const hostView = global.ScoutEngine.createPlayerView(fullGameState, selfId);
        hostView.connectionMap = buildConnectionMap();
        emitGameView(hostView);

        broadcastToAllGuests(function (pid) {
          const view = global.ScoutEngine.createPlayerView(fullGameState, pid);
          view.connectionMap = buildConnectionMap();
          return {
            type: 'GAME_VIEW',
            view: view
          };
        });

        scheduleBotTurnIfNeeded();
      }
    }

    function buildConnectionMap() {
      const map = {};
      lobbyPlayers.forEach(function (p) {
        map[p.id] = p.isBot ? true : !!p.connected;
      });
      return map;
    }

    function handleIncomingGuestMessage(senderId, msg, replyFn) {
      if (!msg || !msg.type) return;

      if (msg.type === 'JOIN_REQUEST') {
        const pid = msg.playerId;
        const cleanName = (msg.name || 'Guest').trim().slice(0, 18) || 'Guest';
        const existing = lobbyPlayers.find(function (p) { return p.id === pid; });

        if (existing) {
          // Seamless reconnect!
          existing.connected = true;
          existing.name = cleanName;
          if (fullGameState) {
            const gp = fullGameState.players.find(function (p) { return p.id === pid; });
            if (gp) gp.name = cleanName;
          }
          replyFn({ type: 'JOIN_ACCEPTED', roomCode: roomCode, playerId: pid, reconnected: true });
          broadcastLobbyAndViews();
          return;
        }

        if (fullGameState) {
          // Check if there is a disconnected human seat they can take over if desired? No, keep strict ID reconnect or reject new players mid-game
          replyFn({ type: 'JOIN_REJECTED', reason: 'A game is already in progress in room ' + roomCode + '.' });
          return;
        }

        if (lobbyPlayers.length >= 5) {
          replyFn({ type: 'JOIN_REJECTED', reason: 'Room ' + roomCode + ' is full (maximum 5 players).' });
          return;
        }

        const usedNames = lobbyPlayers.map(function (p) { return p.name.toLowerCase(); });
        let uniqueName = cleanName;
        let suffix = 2;
        while (usedNames.indexOf(uniqueName.toLowerCase()) !== -1) {
          uniqueName = cleanName.slice(0, 15) + ' ' + suffix;
          suffix++;
        }

        const usedAvatars = lobbyPlayers.map(function (p) { return p.avatar; });
        const pickedAvatar = (msg.avatar && usedAvatars.indexOf(msg.avatar) === -1)
          ? msg.avatar
          : (AVATARS.find(function (a) { return usedAvatars.indexOf(a) === -1; }) || '🎪');

        lobbyPlayers.push({
          id: pid,
          name: uniqueName,
          avatar: pickedAvatar,
          isBot: false,
          isHost: false,
          connected: true
        });

        replyFn({ type: 'JOIN_ACCEPTED', roomCode: roomCode, playerId: pid, reconnected: false });
        broadcastLobbyAndViews();
        return;
      }

      if (msg.type === 'PLAYER_ACTION') {
        if (!fullGameState) return;
        const result = executeAuthoritativeAction(senderId, msg.action);
        if (!result.ok) {
          replyFn({ type: 'ACTION_ERROR', error: result.error });
        } else {
          broadcastLobbyAndViews();
        }
        return;
      }

      if (msg.type === 'REACTION') {
        const sender = lobbyPlayers.find(function (p) { return p.id === senderId; });
        if (!sender) return;
        const payload = {
          playerId: senderId,
          playerName: sender.name,
          avatar: sender.avatar,
          emoji: String(msg.emoji || '👏').slice(0, 4)
        };
        emitReaction(payload);
        broadcastToAllGuests({ type: 'REACTION', payload: payload });
      }
    }

    function executeAuthoritativeAction(actorId, action) {
      if (!fullGameState || !action) return { ok: false, error: 'No active game.' };

      if (action.type === 'FLIP_HAND_TOGGLE') {
        return global.ScoutEngine.applyFlipDecision(fullGameState, actorId, true, false);
      }
      if (action.type === 'LOCK_HAND') {
        return global.ScoutEngine.applyFlipDecision(fullGameState, actorId, !!action.flipFirst, true);
      }
      if (action.type === 'SHOW') {
        return global.ScoutEngine.applyShow(fullGameState, actorId, action.startIndex, action.endIndex);
      }
      if (action.type === 'SCOUT') {
        return global.ScoutEngine.applyScout(fullGameState, actorId, action.side, !!action.flip, action.insertIndex);
      }
      if (action.type === 'SCOUT_AND_SHOW') {
        return global.ScoutEngine.applyScoutAndShow(fullGameState, actorId, action.scoutParams, action.showParams);
      }
      if (action.type === 'NEXT_ROUND') {
        if (actorId !== selfId) return { ok: false, error: 'Only the host can start the next round.' };
        if (fullGameState.phase !== 'ROUND_END') return { ok: false, error: 'Round is not over yet.' };
        global.ScoutEngine.startNextRound(fullGameState);
        return { ok: true };
      }
      if (action.type === 'PLAY_AGAIN') {
        if (actorId !== selfId) return { ok: false, error: 'Only the host can start a rematch.' };
        fullGameState = global.ScoutEngine.createGame(lobbyPlayers);
        return { ok: true };
      }
      if (action.type === 'RETURN_TO_LOBBY') {
        if (actorId !== selfId) return { ok: false, error: 'Only the host can return to lobby.' };
        fullGameState = null;
        return { ok: true };
      }
      return { ok: false, error: 'Unknown action.' };
    }

    function scheduleBotTurnIfNeeded() {
      if (botTimer) {
        clearTimeout(botTimer);
        botTimer = null;
      }
      if (role !== 'host' || !fullGameState || fullGameState.phase !== 'PLAYING') return;
      const current = fullGameState.players[fullGameState.currentPlayerIndex];
      if (!current || !current.isBot) return;

      botTimer = setTimeout(function () {
        botTimer = null;
        if (!fullGameState || fullGameState.phase !== 'PLAYING') return;
        const activeBot = fullGameState.players[fullGameState.currentPlayerIndex];
        if (!activeBot || !activeBot.isBot) return;

        const botMove = global.ScoutEngine.computeBotAction(fullGameState);
        if (botMove) {
          executeAuthoritativeAction(activeBot.id, botMove);
          broadcastLobbyAndViews();
        }
      }, 950);
    }

    // Host Lobby Controls
    function addBot() {
      if (role !== 'host' || fullGameState) return;
      if (lobbyPlayers.length >= 5) {
        emitError('Maximum 5 players in SCOUT.');
        return;
      }
      const botNames = ['Ringmaster Bot', 'Acrobat Bot', 'Juggler Bot', 'Magician Bot'];
      const usedNames = lobbyPlayers.map(function (p) { return p.name; });
      const usedAvatars = lobbyPlayers.map(function (p) { return p.avatar; });
      const name = botNames.find(function (n) { return usedNames.indexOf(n) === -1; }) || ('Bot ' + (lobbyPlayers.length));
      const avatar = AVATARS.find(function (a) { return usedAvatars.indexOf(a) === -1; }) || '🤖';

      lobbyPlayers.push({
        id: 'bot_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
        name: name,
        avatar: avatar,
        isBot: true,
        isHost: false,
        connected: true
      });
      broadcastLobbyAndViews();
    }

    function removePlayerOrBot(targetId) {
      if (role !== 'host' || fullGameState || targetId === selfId) return;
      lobbyPlayers = lobbyPlayers.filter(function (p) { return p.id !== targetId; });
      const conn = guestConns.get(targetId);
      if (conn) {
        try {
          conn.send({ type: 'KICKED', reason: 'Removed from lobby by host.' });
          conn.close();
        } catch (e) {}
        guestConns.delete(targetId);
      }
      broadcastLobbyAndViews();
    }

    function startGame() {
      if (role !== 'host') return;
      if (lobbyPlayers.length < 2 || lobbyPlayers.length > 5) {
        emitError('SCOUT requires 2 to 5 players to start.');
        return;
      }
      fullGameState = global.ScoutEngine.createGame(lobbyPlayers);
      broadcastLobbyAndViews();
    }

    // =========================================================================
    // GUEST LOGIC
    // =========================================================================

    function joinRoom(codeInput, playerName, avatar, forceLocalOnly) {
      cleanup();
      role = 'guest';
      roomCode = String(codeInput || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!roomCode) {
        emitError('Please enter a valid room code.');
        return;
      }

      const cleanName = (playerName || 'Guest').trim().slice(0, 18) || 'Guest';
      const canUsePeerJS = !forceLocalOnly && typeof global.Peer === 'function';

      if (!canUsePeerJS) {
        joinLocalBroadcastRoom(cleanName, avatar);
        return;
      }

      // Fast-path: check if Host is running in another tab of this exact browser (120ms)
      // so same-PC tabs communicate instantaneously without background WebRTC throttling!
      tryFastLocalProbe(cleanName, avatar, function () {
        connectViaPeerJS(cleanName, avatar);
      });
    }

    function tryFastLocalProbe(cleanName, avatar, onNotLocal) {
      if (typeof BroadcastChannel === 'undefined') {
        onNotLocal();
        return;
      }
      const probe = new BroadcastChannel('scout_local_room_' + roomCode);
      let answered = false;
      const timer = setTimeout(function () {
        if (!answered) {
          try { probe.close(); } catch (e) {}
          onNotLocal();
        }
      }, 120);

      probe.onmessage = function (ev) {
        const data = ev.data;
        if (!data || data.to !== selfId) return;
        if (data.msg && (data.msg.type === 'JOIN_ACCEPTED' || data.msg.type === 'JOIN_REJECTED')) {
          answered = true;
          clearTimeout(timer);
          transportMode = 'local';
          bcChannel = probe;
          bcChannel.onmessage = function (ev2) {
            const d2 = ev2.data;
            if (!d2 || d2.to !== selfId) return;
            handleIncomingHostMessage(d2.msg);
          };
          handleIncomingHostMessage(data.msg);
        }
      };

      probe.postMessage({
        to: 'HOST',
        fromId: selfId,
        msg: {
          type: 'JOIN_REQUEST',
          playerId: selfId,
          name: cleanName,
          avatar: avatar
        }
      });
    }

    function connectViaPeerJS(cleanName, avatar) {
      transportMode = 'p2p';
      emitStatus('connecting', 'Connecting to room ' + roomCode + '…');

      let connected = false;
      const connectTimeout = setTimeout(function () {
        if (!connected && role === 'guest') {
          emitError('Could not reach room ' + roomCode + '. Double-check the 5-letter code and make sure the host has the room open.');
          emitStatus('disconnected', 'Connection timed out');
        }
      }, 11000);

      try {
        peer = new global.Peer(undefined, {
          debug: 1,
          config: { iceServers: ICE_SERVERS }
        });
      } catch (err) {
        clearTimeout(connectTimeout);
        joinLocalBroadcastRoom(cleanName, avatar);
        return;
      }

      peer.on('open', function () {
        hostConn = peer.connect(PEER_PREFIX + roomCode, {
          reliable: true,
          serialization: 'json'
        });

        hostConn.on('open', function () {
          hostConn.send({
            type: 'JOIN_REQUEST',
            playerId: selfId,
            name: cleanName,
            avatar: avatar
          });
        });

        hostConn.on('data', function (msg) {
          if (msg && (msg.type === 'JOIN_ACCEPTED' || msg.type === 'JOIN_REJECTED')) {
            connected = true;
            clearTimeout(connectTimeout);
          }
          handleIncomingHostMessage(msg);
        });

        hostConn.on('close', function () {
          clearTimeout(connectTimeout);
          emitStatus('disconnected', 'Disconnected from host of room ' + roomCode + '.');
        });

        hostConn.on('error', function (err) {
          emitError('Connection error: ' + (err.message || err));
        });
      });

      peer.on('error', function (err) {
        clearTimeout(connectTimeout);
        // Try local BroadcastChannel fallback in case host is running in another tab offline
        tryLocalFallbackBeforeError(cleanName, avatar, function () {
          if (err && err.type === 'peer-unavailable') {
            emitError('Room "' + roomCode + '" was not found online. Check the code with your host!');
            emitStatus('disconnected', 'Room not found');
          } else {
            emitError('P2P connection error: ' + (err.message || err.type || 'Unknown error'));
            emitStatus('disconnected', 'Connection failed');
          }
        });
      });
    }

    function tryLocalFallbackBeforeError(cleanName, avatar, onFail) {
      if (typeof BroadcastChannel === 'undefined') {
        onFail();
        return;
      }
      const probe = new BroadcastChannel('scout_local_room_' + roomCode);
      let answered = false;
      const t = setTimeout(function () {
        if (!answered) {
          try { probe.close(); } catch (e) {}
          onFail();
        }
      }, 600);
      probe.onmessage = function (ev) {
        const data = ev.data;
        if (!data || data.to !== selfId) return;
        if (data.msg && (data.msg.type === 'JOIN_ACCEPTED' || data.msg.type === 'JOIN_REJECTED')) {
          answered = true;
          clearTimeout(t);
          if (peer) {
            try { peer.destroy(); } catch (e) {}
            peer = null;
          }
          transportMode = 'local';
          bcChannel = probe;
          bcChannel.onmessage = function (ev2) {
            const d2 = ev2.data;
            if (!d2 || d2.to !== selfId) return;
            handleIncomingHostMessage(d2.msg);
          };
          handleIncomingHostMessage(data.msg);
        }
      };
      probe.postMessage({
        to: 'HOST',
        fromId: selfId,
        msg: {
          type: 'JOIN_REQUEST',
          playerId: selfId,
          name: cleanName,
          avatar: avatar
        }
      });
    }

    function joinLocalBroadcastRoom(cleanName, avatar) {
      transportMode = 'local';
      if (typeof BroadcastChannel === 'undefined') {
        emitError('Neither PeerJS nor BroadcastChannel is available in this browser.');
        return;
      }
      emitStatus('connecting', 'Joining local room ' + roomCode + '…');
      bcChannel = new BroadcastChannel('scout_local_room_' + roomCode);
      let joined = false;
      const timer = setTimeout(function () {
        if (!joined) {
          emitError('Local room ' + roomCode + ' not found in another tab of this browser.');
          emitStatus('disconnected', 'Local room not found');
        }
      }, 3000);

      bcChannel.onmessage = function (ev) {
        const data = ev.data;
        if (!data || data.to !== selfId) return;
        if (data.msg && (data.msg.type === 'JOIN_ACCEPTED' || data.msg.type === 'JOIN_REJECTED')) {
          joined = true;
          clearTimeout(timer);
        }
        handleIncomingHostMessage(data.msg);
      };

      bcChannel.postMessage({
        to: 'HOST',
        fromId: selfId,
        msg: {
          type: 'JOIN_REQUEST',
          playerId: selfId,
          name: cleanName,
          avatar: avatar
        }
      });
    }

    function handleIncomingHostMessage(msg) {
      if (!msg || !msg.type) return;

      if (msg.type === 'JOIN_ACCEPTED') {
        emitStatus('ready', msg.reconnected ? 'Rejoined room ' + roomCode + '!' : 'Connected to room ' + roomCode + '!');
        return;
      }
      if (msg.type === 'JOIN_REJECTED') {
        emitError(msg.reason || 'Unable to join room.');
        cleanup();
        emitStatus('idle', '');
        return;
      }
      if (msg.type === 'KICKED') {
        emitError(msg.reason || 'Removed from lobby.');
        cleanup();
        emitStatus('idle', '');
        return;
      }
      if (msg.type === 'LOBBY_STATE') {
        lobbyPlayers = msg.players || [];
        emitLobby(lobbyPlayers);
        if (!msg.gameInProgress && cb.onReturnToLobby) {
          cb.onReturnToLobby();
        }
        return;
      }
      if (msg.type === 'GAME_VIEW') {
        if (pendingActionTimer) {
          clearTimeout(pendingActionTimer);
          pendingActionTimer = null;
        }
        emitGameView(msg.view);
        return;
      }
      if (msg.type === 'ACTION_ERROR') {
        if (pendingActionTimer) {
          clearTimeout(pendingActionTimer);
          pendingActionTimer = null;
        }
        emitError(msg.error || 'Invalid move.');
        return;
      }
      if (msg.type === 'REACTION') {
        emitReaction(msg.payload);
      }
    }

    // =========================================================================
    // SHARED PLAYER API (works identically for Host & Guests)
    // =========================================================================

    function sendAction(action) {
      if (role === 'host') {
        const res = executeAuthoritativeAction(selfId, action);
        if (!res.ok) {
          emitError(res.error);
        } else {
          if (action.type === 'RETURN_TO_LOBBY' && cb.onReturnToLobby) {
            cb.onReturnToLobby();
          }
          broadcastLobbyAndViews();
        }
      } else if (role === 'guest') {
        const packet = { type: 'PLAYER_ACTION', playerId: selfId, action: action };
        if (transportMode === 'local' && bcChannel) {
          bcChannel.postMessage({ to: 'HOST', fromId: selfId, msg: packet });
        } else if (hostConn && hostConn.open) {
          if (pendingActionTimer) clearTimeout(pendingActionTimer);
          pendingActionTimer = setTimeout(function () {
            pendingActionTimer = null;
            emitError('Still waiting for Host response — make sure the Host browser tab is open and active.');
          }, 4500);
          hostConn.send(packet);
        } else {
          emitError('Not connected to host.');
        }
      }
    }

    function sendReaction(emoji) {
      if (role === 'host') {
        const me = lobbyPlayers.find(function (p) { return p.id === selfId; });
        const payload = {
          playerId: selfId,
          playerName: me ? me.name : 'Host',
          avatar: me ? me.avatar : '🎪',
          emoji: emoji
        };
        emitReaction(payload);
        broadcastToAllGuests({ type: 'REACTION', payload: payload });
      } else if (role === 'guest') {
        const packet = { type: 'REACTION', playerId: selfId, emoji: emoji };
        if (transportMode === 'local' && bcChannel) {
          bcChannel.postMessage({ to: 'HOST', fromId: selfId, msg: packet });
        } else if (hostConn && hostConn.open) {
          hostConn.send(packet);
        }
      }
    }

    return {
      selfId: selfId,
      AVATARS: AVATARS,
      hostRoom: hostRoom,
      joinRoom: joinRoom,
      leaveRoom: function () {
        cleanup();
        emitStatus('idle', '');
      },
      addBot: addBot,
      removePlayerOrBot: removePlayerOrBot,
      startGame: startGame,
      sendAction: sendAction,
      sendReaction: sendReaction,
      getRole: function () { return role; },
      getRoomCode: function () { return roomCode; }
    };
  }

  global.ScoutNetwork = {
    AVATARS: AVATARS,
    createNetworkController: createNetworkController
  };
})(typeof window !== 'undefined' ? window : globalThis);
