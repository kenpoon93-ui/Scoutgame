/**
 * SCOUT Online - Firebase Realtime Database Multiplayer Layer
 * Pure frontend (GitHub Pages compatible) real-time room & game state sync.
 *
 * Features:
 *  - Rooms stored under `rooms/{roomCode}` in Firebase Realtime Database
 *  - Strict `.trim().toUpperCase()` input normalization & "No room found" validation
 *  - Live `onValue` listener for lobby joins, game start, card plays, and scoring
 *  - Anti-disconnect persistence: stores `playerId` & `roomCode` in `localStorage`;
 *    switching to WhatsApp, locking phone screen, or refreshing never kicks players
 *    or deletes rooms, and automatically reconnects to the player's seat on reload.
 */
(function (global) {
  'use strict';

  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const AVATARS = ['🎪', '🦁', '🎩', '🤹', '🎭', '🐘', '🎺', '🦊', '🌟', '🎯'];
  const STORAGE_PLAYER_ID = 'scout_player_id';
  const STORAGE_ROOM_CODE = 'scout_room_code';
  const INVALID_KEY_CHARS = /[.#$\[\]\/]/;

  function generateRoomCode(len) {
    const length = len || 5;
    let out = '';
    for (let i = 0; i < length; i++) {
      out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return out;
  }

  function getOrCreatePersistentPlayerId() {
    let id = null;
    try {
      id = localStorage.getItem(STORAGE_PLAYER_ID);
      if (!id) {
        // Migrate existing tab session ID if present, else generate new
        const legacy = (typeof sessionStorage !== 'undefined') ? sessionStorage.getItem(STORAGE_PLAYER_ID) : null;
        id = legacy || ('p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8));
        localStorage.setItem(STORAGE_PLAYER_ID, id);
      }
    } catch (e) {
      id = 'p_' + Math.random().toString(36).slice(2, 10);
    }
    return id;
  }

  function saveActiveRoomCode(code) {
    try {
      if (code) localStorage.setItem(STORAGE_ROOM_CODE, code);
      else localStorage.removeItem(STORAGE_ROOM_CODE);
    } catch (e) {}
  }

  function loadSavedRoomCode() {
    try {
      const val = localStorage.getItem(STORAGE_ROOM_CODE);
      return val ? String(val).trim().toUpperCase() : '';
    } catch (e) {
      return '';
    }
  }

  /**
   * Deep-strip `undefined` values before writing to Firebase RTDB (Firebase rejects `undefined`).
   */
  function cleanForFirebase(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /**
   * Normalize a room object read from Firebase RTDB snapshot.
   */
  function normalizeRoom(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const toArr = global.ScoutEngine.toArray;
    const players = toArr(raw.players).map(function (p) {
      return {
        id: p.id,
        name: p.name || 'Player',
        avatar: p.avatar || '🎪',
        isBot: !!p.isBot,
        isHost: p.id === raw.hostId || !!p.isHost,
        connected: true
      };
    });

    return {
      roomCode: raw.roomCode || '',
      hostId: raw.hostId || (players[0] ? players[0].id : ''),
      status: raw.status || (raw.gameState ? 'playing' : 'lobby'),
      createdAt: raw.createdAt || 0,
      updatedAt: raw.updatedAt || 0,
      players: players,
      gameState: raw.gameState ? global.ScoutEngine.normalizeState(raw.gameState) : null,
      lastReaction: raw.lastReaction || null
    };
  }

  function formatFirebaseError(err) {
    const msg = (err && (err.code || err.message)) ? String(err.code || err.message) : 'Unknown network error';
    if (msg.toUpperCase().indexOf('PERMISSION_DENIED') !== -1) {
      return 'Firebase Permission Denied — please enable read/write rules in Firebase Console → Realtime Database → Rules.';
    }
    return 'Firebase error: ' + msg;
  }

  function getFirebaseApi() {
    if (global.ScoutFirebase) return Promise.resolve(global.ScoutFirebase);
    if (global.ScoutFirebaseReady) return global.ScoutFirebaseReady;
    return Promise.reject(new Error('Firebase SDK was not initialized.'));
  }

  function createNetworkController(callbacks) {
    const cb = callbacks || {};
    const selfId = getOrCreatePersistentPlayerId();

    let role = null; // 'host' | 'guest' | null
    let roomCode = '';
    let roomUnsubscribe = null;
    let connUnsubscribe = null;
    let botTimer = null;
    let wasGameInProgress = false;
    let lastSeenReactionId = null;
    let isBusyJoiningOrHosting = false;

    function emitStatus(status, message) {
      if (cb.onStatus) {
        cb.onStatus({
          status: status,
          message: message,
          roomCode: roomCode,
          role: role,
          transportMode: 'firebase'
        });
      }
    }

    function emitError(msg) {
      if (cb.onError) cb.onError(msg);
    }

    function emitLobby(players, gameInProgress) {
      if (cb.onLobbyUpdate) {
        cb.onLobbyUpdate({
          roomCode: roomCode,
          role: role,
          selfId: selfId,
          transportMode: 'firebase',
          players: players,
          gameInProgress: !!gameInProgress
        });
      }
    }

    function emitGameView(view) {
      if (cb.onGameView) cb.onGameView(view, selfId);
    }

    function emitReaction(payload) {
      if (cb.onReaction) cb.onReaction(payload);
    }

    function detachRoomListener() {
      if (botTimer) {
        clearTimeout(botTimer);
        botTimer = null;
      }
      if (roomUnsubscribe) {
        try { roomUnsubscribe(); } catch (e) {}
        roomUnsubscribe = null;
      }
      wasGameInProgress = false;
    }

    // Initialize Firebase connection monitor & automatic session recovery
    initFirebaseSession();

    function initFirebaseSession() {
      emitStatus('connecting', 'Connecting Firebase…');
      getFirebaseApi().then(function (fb) {
        // Watch Firebase live socket status (useful when unlocking phone / returning from WhatsApp)
        try {
          const infoRef = fb.ref(fb.db, '.info/connected');
          connUnsubscribe = fb.onValue(infoRef, function (snap) {
            const online = !!snap.val();
            if (roomCode) {
              emitStatus(online ? 'ready' : 'connecting', online ? ('Room ' + roomCode + ' • Live') : ('Reconnecting ' + roomCode + '…'));
            } else if (online) {
              emitStatus('ready', 'Cloud Sync Ready');
            }
          });
        } catch (e) {
          emitStatus('ready', 'Cloud Sync Ready');
        }

        // Check for auto-reconnect from localStorage unless URL hash points to a different invite room
        const savedCode = loadSavedRoomCode();
        const hash = (typeof window !== 'undefined' && window.location && window.location.hash) ? window.location.hash : '';
        const hashMatch = hash.match(/room=([A-Za-z0-9]+)/);
        const hashCode = hashMatch ? hashMatch[1].trim().toUpperCase() : '';

        if (savedCode && (!hashCode || hashCode === savedCode)) {
          attemptAutoReconnect(fb, savedCode);
        } else {
          emitStatus('ready', 'Cloud Sync Ready');
        }
      }).catch(function (err) {
        emitStatus('disconnected', 'Firebase Offline');
        emitError('Failed to load Firebase SDK: ' + (err && err.message ? err.message : err));
      });
    }

    function attemptAutoReconnect(fb, savedCode) {
      if (!savedCode || INVALID_KEY_CHARS.test(savedCode)) {
        saveActiveRoomCode('');
        emitStatus('ready', 'Cloud Sync Ready');
        return;
      }

      emitStatus('connecting', 'Rejoining room ' + savedCode + '…');
      const roomRef = fb.ref(fb.db, 'rooms/' + savedCode);
      fb.get(roomRef).then(function (snap) {
        // Abort if user manually started hosting/joining another room while fetching
        if (isBusyJoiningOrHosting || roomCode) return;

        if (!snap.exists()) {
          saveActiveRoomCode('');
          emitStatus('ready', 'Cloud Sync Ready');
          return;
        }

        const room = normalizeRoom(snap.val());
        const stillInRoom = room && room.players.some(function (p) { return p.id === selfId; });
        if (!stillInRoom) {
          saveActiveRoomCode('');
          emitStatus('ready', 'Cloud Sync Ready');
          return;
        }

        roomCode = savedCode;
        role = room.hostId === selfId ? 'host' : 'guest';
        subscribeToRoom(fb, savedCode, true);
      }).catch(function () {
        emitStatus('ready', 'Cloud Sync Ready');
      });
    }

    // =========================================================================
    // 1. CREATE ROOM (rooms/{roomCode})
    // =========================================================================

    function hostRoom(playerName, avatar, _unused, customCode) {
      if (isBusyJoiningOrHosting) return;
      isBusyJoiningOrHosting = true;
      detachRoomListener();

      const cleanName = String(playerName || 'Showman').trim().slice(0, 18) || 'Showman';
      const pickedAvatar = avatar || AVATARS[0];

      emitStatus('connecting', 'Creating room…');

      getFirebaseApi().then(function (fb) {
        return pickUnusedRoomCode(fb, customCode, 0).then(function (newCode) {
          const initialRoom = {
            roomCode: newCode,
            hostId: selfId,
            status: 'lobby',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            players: [{
              id: selfId,
              name: cleanName,
              avatar: pickedAvatar,
              isBot: false,
              isHost: true
            }]
          };

          const roomRef = fb.ref(fb.db, 'rooms/' + newCode);
          return fb.set(roomRef, cleanForFirebase(initialRoom)).then(function () {
            isBusyJoiningOrHosting = false;
            roomCode = newCode;
            role = 'host';
            saveActiveRoomCode(newCode);
            subscribeToRoom(fb, newCode, false);
          });
        });
      }).catch(function (err) {
        isBusyJoiningOrHosting = false;
        emitStatus('disconnected', 'Create room failed');
        emitError(formatFirebaseError(err));
      });
    }

    function pickUnusedRoomCode(fb, preferredCode, attempt) {
      const candidate = (preferredCode && attempt === 0)
        ? String(preferredCode).trim().toUpperCase()
        : generateRoomCode(5);

      return fb.get(fb.ref(fb.db, 'rooms/' + candidate)).then(function (snap) {
        if (!snap.exists() || attempt >= 5) {
          return candidate;
        }
        return pickUnusedRoomCode(fb, null, attempt + 1);
      });
    }

    // =========================================================================
    // 2. JOIN ROOM (.trim().toUpperCase() -> check rooms/{roomCode} exists)
    // =========================================================================

    function joinRoom(codeInput, playerName, avatar) {
      const normalizedCode = String(codeInput == null ? '' : codeInput).trim().toUpperCase();
      if (!normalizedCode) {
        emitError('Please enter a room code.');
        return;
      }
      if (INVALID_KEY_CHARS.test(normalizedCode)) {
        emitError('No room found');
        return;
      }
      if (isBusyJoiningOrHosting) return;

      isBusyJoiningOrHosting = true;
      detachRoomListener();

      const cleanName = String(playerName || 'Guest').trim().slice(0, 18) || 'Guest';
      emitStatus('connecting', 'Checking room ' + normalizedCode + '…');

      getFirebaseApi().then(function (fb) {
        const roomRef = fb.ref(fb.db, 'rooms/' + normalizedCode);

        // Step A: Explicitly verify rooms/{roomCode} exists first
        return fb.get(roomRef).then(function (snap) {
          if (!snap.exists()) {
            isBusyJoiningOrHosting = false;
            emitStatus('ready', 'Cloud Sync Ready');
            emitError('No room found');
            return;
          }

          // Step B: Atomically join (or rejoin existing seat) via transaction
          let rejectReason = null;
          return fb.runTransaction(roomRef, function (currentData) {
            rejectReason = null;
            // Important: in Firebase RTDB transactions, initial invocation may pass null before cache sync
            if (currentData === null) {
              return null;
            }

            const room = normalizeRoom(currentData);
            const existing = room.players.find(function (p) { return p.id === selfId; });

            if (existing) {
              // Player is already seated in this room -> seamless reconnect!
              const otherNames = room.players
                .filter(function (p) { return p.id !== selfId; })
                .map(function (p) { return p.name.toLowerCase(); });
              let updatedName = cleanName;
              let sfx = 2;
              while (otherNames.indexOf(updatedName.toLowerCase()) !== -1) {
                updatedName = cleanName.slice(0, 15) + ' ' + sfx;
                sfx++;
              }
              existing.name = updatedName;
              if (room.gameState) {
                const gp = room.gameState.players.find(function (p) { return p.id === selfId; });
                if (gp) gp.name = updatedName;
              }
              room.updatedAt = Date.now();
              return cleanForFirebase(room);
            }

            if (room.status === 'playing' || room.gameState) {
              rejectReason = 'Game is already in progress in room ' + normalizedCode + '.';
              return; // abort transaction
            }

            if (room.players.length >= 5) {
              rejectReason = 'Room ' + normalizedCode + ' is full (maximum 5 players).';
              return; // abort transaction
            }

            const usedNames = room.players.map(function (p) { return p.name.toLowerCase(); });
            let uniqueName = cleanName;
            let suffix = 2;
            while (usedNames.indexOf(uniqueName.toLowerCase()) !== -1) {
              uniqueName = cleanName.slice(0, 15) + ' ' + suffix;
              suffix++;
            }

            const usedAvatars = room.players.map(function (p) { return p.avatar; });
            const pickedAvatar = (avatar && usedAvatars.indexOf(avatar) === -1)
              ? avatar
              : (AVATARS.find(function (a) { return usedAvatars.indexOf(a) === -1; }) || '🎪');

            room.players.push({
              id: selfId,
              name: uniqueName,
              avatar: pickedAvatar,
              isBot: false,
              isHost: false
            });
            room.updatedAt = Date.now();
            return cleanForFirebase(room);
          }).then(function (txResult) {
            isBusyJoiningOrHosting = false;

            if (!txResult.committed) {
              emitStatus('ready', 'Cloud Sync Ready');
              emitError(rejectReason || 'Unable to join room.');
              return;
            }

            if (!txResult.snapshot || !txResult.snapshot.exists()) {
              emitStatus('ready', 'Cloud Sync Ready');
              emitError('No room found');
              return;
            }

            const finalRoom = normalizeRoom(txResult.snapshot.val());
            roomCode = normalizedCode;
            role = (finalRoom && finalRoom.hostId === selfId) ? 'host' : 'guest';
            saveActiveRoomCode(normalizedCode);
            subscribeToRoom(fb, normalizedCode, false);
          });
        });
      }).catch(function (err) {
        isBusyJoiningOrHosting = false;
        emitStatus('disconnected', 'Join failed');
        emitError(formatFirebaseError(err));
      });
    }

    // =========================================================================
    // 3. REAL-TIME SYNC (`onValue` on `rooms/{roomCode}`)
    // =========================================================================

    function subscribeToRoom(fb, targetCode, isAutoReconnect) {
      detachRoomListener();
      roomCode = targetCode;

      const roomRef = fb.ref(fb.db, 'rooms/' + targetCode);
      let isFirstSnapshot = true;

      roomUnsubscribe = fb.onValue(roomRef, function (snapshot) {
        if (!snapshot.exists()) {
          detachRoomListener();
          const oldCode = roomCode;
          roomCode = '';
          role = null;
          saveActiveRoomCode('');
          emitError('Room ' + oldCode + ' was closed.');
          emitStatus('idle', '');
          return;
        }

        const room = normalizeRoom(snapshot.val());
        const meInRoom = room.players.find(function (p) { return p.id === selfId; });

        if (!meInRoom) {
          // Player was removed from lobby by host
          detachRoomListener();
          roomCode = '';
          role = null;
          saveActiveRoomCode('');
          emitError('You were removed from room ' + targetCode + '.');
          emitStatus('idle', '');
          return;
        }

        role = (room.hostId === selfId) ? 'host' : 'guest';

        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          // Seed lastSeenReactionId on first snapshot so old reactions don't replay on refresh
          if (room.lastReaction && room.lastReaction.id) {
            lastSeenReactionId = room.lastReaction.id;
          }
          emitStatus(
            'ready',
            isAutoReconnect ? ('Reconnected: ' + targetCode) : ('Room ' + targetCode + ' • Live')
          );
        } else {
          emitStatus('ready', 'Room ' + targetCode + ' • Live');
          if (room.lastReaction && room.lastReaction.id && room.lastReaction.id !== lastSeenReactionId) {
            lastSeenReactionId = room.lastReaction.id;
            if (room.lastReaction.playerId !== selfId || true) {
              emitReaction(room.lastReaction);
            }
          }
        }

        const hasGame = !!room.gameState;
        emitLobby(room.players, hasGame);

        if (hasGame) {
          wasGameInProgress = true;
          const view = global.ScoutEngine.createPlayerView(room.gameState, selfId);
          // All Firebase seats stay persistent across WhatsApp / screen lock
          const connMap = {};
          room.players.forEach(function (p) { connMap[p.id] = true; });
          view.connectionMap = connMap;
          emitGameView(view);
          scheduleBotTurnIfNeeded(fb, room);
        } else {
          if (wasGameInProgress) {
            wasGameInProgress = false;
            if (cb.onReturnToLobby) cb.onReturnToLobby();
          }
        }
      }, function (err) {
        emitError(formatFirebaseError(err));
      });
    }

    // =========================================================================
    // 4. LOBBY & GAME ACTIONS (Atomic Firebase Transactions)
    // =========================================================================

    function mutateRoomTransaction(mutatorFn) {
      if (!roomCode) {
        emitError('Not currently in a room.');
        return;
      }
      const activeCode = roomCode;
      getFirebaseApi().then(function (fb) {
        const roomRef = fb.ref(fb.db, 'rooms/' + activeCode);
        let actionError = null;

        return fb.runTransaction(roomRef, function (currentData) {
          actionError = null;
          if (currentData === null) return null;

          const room = normalizeRoom(currentData);
          const result = mutatorFn(room);
          if (!result || !result.ok) {
            actionError = (result && result.error) ? result.error : 'Invalid action.';
            return; // abort transaction
          }
          room.updatedAt = Date.now();
          return cleanForFirebase(room);
        }).then(function (txResult) {
          if (!txResult.committed && actionError) {
            emitError(actionError);
          }
        });
      }).catch(function (err) {
        emitError(formatFirebaseError(err));
      });
    }

    function addBot() {
      mutateRoomTransaction(function (room) {
        if (room.hostId !== selfId) return { ok: false, error: 'Only the host can add bots.' };
        if (room.gameState) return { ok: false, error: 'Game already started.' };
        if (room.players.length >= 5) return { ok: false, error: 'Maximum 5 players in SCOUT.' };

        const botNames = ['Ringmaster Bot', 'Acrobat Bot', 'Juggler Bot', 'Magician Bot'];
        const usedNames = room.players.map(function (p) { return p.name; });
        const usedAvatars = room.players.map(function (p) { return p.avatar; });
        const name = botNames.find(function (n) { return usedNames.indexOf(n) === -1; }) || ('Bot ' + room.players.length);
        const avatar = AVATARS.find(function (a) { return usedAvatars.indexOf(a) === -1; }) || '🤖';

        room.players.push({
          id: 'bot_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
          name: name,
          avatar: avatar,
          isBot: true,
          isHost: false
        });
        return { ok: true };
      });
    }

    function removePlayerOrBot(targetId) {
      if (!targetId || targetId === selfId) return;
      mutateRoomTransaction(function (room) {
        if (room.hostId !== selfId) return { ok: false, error: 'Only the host can remove seats.' };
        if (room.gameState) return { ok: false, error: 'Cannot remove players mid-game.' };
        room.players = room.players.filter(function (p) { return p.id !== targetId; });
        return { ok: true };
      });
    }

    function startGame() {
      mutateRoomTransaction(function (room) {
        if (room.hostId !== selfId) return { ok: false, error: 'Only the host can start the game.' };
        if (room.players.length < 2 || room.players.length > 5) {
          return { ok: false, error: 'SCOUT requires 2 to 5 players to start.' };
        }
        room.status = 'playing';
        room.gameState = global.ScoutEngine.createGame(room.players);
        return { ok: true };
      });
    }

    function executeActionOnRoom(room, actorId, action) {
      if (!room.gameState || !action) return { ok: false, error: 'No active game.' };
      const state = room.gameState;

      if (action.type === 'FLIP_HAND_TOGGLE') {
        return global.ScoutEngine.applyFlipDecision(state, actorId, true, false);
      }
      if (action.type === 'LOCK_HAND') {
        return global.ScoutEngine.applyFlipDecision(state, actorId, !!action.flipFirst, true);
      }
      if (action.type === 'SHOW') {
        return global.ScoutEngine.applyShow(state, actorId, action.startIndex, action.endIndex);
      }
      if (action.type === 'SCOUT') {
        return global.ScoutEngine.applyScout(state, actorId, action.side, !!action.flip, action.insertIndex);
      }
      if (action.type === 'SCOUT_AND_SHOW') {
        return global.ScoutEngine.applyScoutAndShow(state, actorId, action.scoutParams, action.showParams);
      }
      if (action.type === 'NEXT_ROUND') {
        if (actorId !== room.hostId) return { ok: false, error: 'Only the host can deal the next round.' };
        if (state.phase !== 'ROUND_END') return { ok: false, error: 'Round is not over yet.' };
        global.ScoutEngine.startNextRound(state);
        return { ok: true };
      }
      if (action.type === 'PLAY_AGAIN') {
        if (actorId !== room.hostId) return { ok: false, error: 'Only the host can start a rematch.' };
        room.status = 'playing';
        room.gameState = global.ScoutEngine.createGame(room.players);
        return { ok: true };
      }
      if (action.type === 'RETURN_TO_LOBBY') {
        if (actorId !== room.hostId) return { ok: false, error: 'Only the host can return to lobby.' };
        room.status = 'lobby';
        room.gameState = null;
        return { ok: true };
      }
      return { ok: false, error: 'Unknown action.' };
    }

    function sendAction(action) {
      mutateRoomTransaction(function (room) {
        return executeActionOnRoom(room, selfId, action);
      });
    }

    function scheduleBotTurnIfNeeded(fb, roomSnapshot) {
      if (botTimer) {
        clearTimeout(botTimer);
        botTimer = null;
      }
      const gs = roomSnapshot.gameState;
      if (!gs || gs.phase !== 'PLAYING') return;
      const current = gs.players[gs.currentPlayerIndex];
      if (!current || !current.isBot) return;

      // Host drives bot after 900ms; if Host is away on WhatsApp, any guest tab backs it up at 2800ms!
      const isHost = roomSnapshot.hostId === selfId;
      const delayMs = isHost ? 900 : 2800;
      const expectedRound = gs.currentRound;
      const expectedTurn = gs.turnNumber;
      const expectedHandCount = current.hand.length;
      const expectedBotId = current.id;
      const activeCode = roomCode;

      botTimer = setTimeout(function () {
        botTimer = null;
        if (!activeCode || roomCode !== activeCode) return;

        const roomRef = fb.ref(fb.db, 'rooms/' + activeCode);
        fb.runTransaction(roomRef, function (currentData) {
          if (currentData === null) return null;
          const liveRoom = normalizeRoom(currentData);
          const liveGs = liveRoom.gameState;
          if (!liveGs || liveGs.phase !== 'PLAYING') return;

          const activeBot = liveGs.players[liveGs.currentPlayerIndex];
          // Strict idempotency guard so two clients can never double-play a bot turn
          if (
            !activeBot ||
            !activeBot.isBot ||
            activeBot.id !== expectedBotId ||
            liveGs.currentRound !== expectedRound ||
            liveGs.turnNumber !== expectedTurn ||
            activeBot.hand.length !== expectedHandCount
          ) {
            return;
          }

          const botMove = global.ScoutEngine.computeBotAction(liveGs);
          if (!botMove) return;
          const res = executeActionOnRoom(liveRoom, activeBot.id, botMove);
          if (!res || !res.ok) return;
          liveRoom.updatedAt = Date.now();
          return cleanForFirebase(liveRoom);
        }).catch(function () {});
      }, delayMs);
    }

    function sendReaction(emoji) {
      if (!roomCode) return;
      const activeCode = roomCode;
      getFirebaseApi().then(function (fb) {
        const roomRef = fb.ref(fb.db, 'rooms/' + activeCode);
        return fb.get(roomRef).then(function (snap) {
          if (!snap.exists()) return;
          const room = normalizeRoom(snap.val());
          const me = room.players.find(function (p) { return p.id === selfId; });
          if (!me) return;
          const reaction = {
            id: Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
            playerId: selfId,
            playerName: me.name,
            avatar: me.avatar,
            emoji: String(emoji || '👏').slice(0, 4),
            ts: Date.now()
          };
          return fb.update(roomRef, { lastReaction: reaction });
        });
      }).catch(function () {});
    }

    /**
     * Explicit Leave Room button ONLY (never triggered on tab blur / WhatsApp switch / refresh).
     */
    function leaveRoom() {
      const leavingCode = roomCode;
      detachRoomListener();
      roomCode = '';
      role = null;
      saveActiveRoomCode('');
      emitStatus('idle', '');

      if (!leavingCode) return;

      // If still in lobby (game not started), politely free up our lobby seat
      getFirebaseApi().then(function (fb) {
        const roomRef = fb.ref(fb.db, 'rooms/' + leavingCode);
        return fb.runTransaction(roomRef, function (currentData) {
          if (currentData === null) return null;
          const room = normalizeRoom(currentData);
          if (room.gameState || room.status === 'playing') {
            // Do not delete or mutate active games so seats stay intact
            return;
          }
          room.players = room.players.filter(function (p) { return p.id !== selfId; });
          const remainingHumans = room.players.filter(function (p) { return !p.isBot; });
          if (remainingHumans.length === 0) {
            // Last human left an unstarted lobby -> clean up empty lobby node
            return null;
          }
          if (room.hostId === selfId) {
            room.hostId = remainingHumans[0].id;
            room.players.forEach(function (p) {
              p.isHost = (p.id === room.hostId);
            });
          }
          room.updatedAt = Date.now();
          return cleanForFirebase(room);
        });
      }).catch(function () {});
    }

    return {
      selfId: selfId,
      AVATARS: AVATARS,
      hostRoom: hostRoom,
      joinRoom: joinRoom,
      leaveRoom: leaveRoom,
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
    cleanForFirebase: cleanForFirebase,
    normalizeRoom: normalizeRoom,
    createNetworkController: createNetworkController
  };
})(typeof window !== 'undefined' ? window : globalThis);
