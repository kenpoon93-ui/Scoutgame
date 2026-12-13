/**
 * SCOUT Online - Interactive Circus Table UI Controller
 */
(function (global) {
  'use strict';

  const els = {};
  let net = null;
  let lobbyState = null;
  let gameView = null;
  let selectedAvatar = '🎪';
  let lastTurnKey = '';
  let lastNotifiedMyTurnKey = '';

  // Interactive turn UI state
  const ui = {
    mode: 'SHOW', // 'SHOW' | 'SCOUT' | 'SCOUT_AND_SHOW'
    selStart: null,
    selEnd: null,
    scoutSide: 'left',
    scoutFlip: false,
    scoutInsertIndex: null
  };

  function resetTurnUI() {
    ui.mode = 'SHOW';
    ui.selStart = null;
    ui.selEnd = null;
    ui.scoutSide = 'left';
    ui.scoutFlip = false;
    ui.scoutInsertIndex = null;
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, isError) {
    const stack = $('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = 'toast' + (isError ? ' error' : '');
    div.textContent = msg;
    stack.appendChild(div);
    if (isError && global.ScoutSound) global.ScoutSound.error();
    setTimeout(function () {
      if (div.parentNode) div.parentNode.removeChild(div);
    }, 3800);
  }

  function init() {
    [
      'screen-home', 'screen-lobby', 'screen-game',
      'net-dot', 'net-text', 'btn-mute', 'btn-rules', 'btn-host-tips',
      'input-name', 'avatar-picker', 'btn-create-room', 'input-room-code', 'btn-join-room',
      'lobby-room-code', 'btn-copy-code', 'btn-copy-link', 'lobby-seat-list',
      'lobby-rules-summary', 'btn-add-bot', 'btn-start-game', 'btn-leave-lobby', 'lobby-wait-msg',
      'hud-round', 'hud-mode-pill', 'hud-starter', 'hud-turn-status', 'btn-leave-game',
      'opponents-row', 'stage-owner-pill', 'stage-cards-area', 'stage-footer-hint',
      'log-list', 'player-dock', 'my-stats-bar', 'action-toolbar', 'guidance-banner',
      'hand-row', 'lock-order-note',
      'modal-round', 'round-modal-title', 'round-modal-headline', 'round-score-tbody',
      'round-modal-actions', 'modal-rules', 'btn-close-rules', 'modal-tips', 'btn-close-tips'
    ].forEach(function (id) {
      els[id] = $(id);
    });

    // Load saved name & avatar
    try {
      const savedName = localStorage.getItem('scout_player_name');
      if (savedName) els['input-name'].value = savedName;
      const savedAvatar = localStorage.getItem('scout_player_avatar');
      if (savedAvatar) selectedAvatar = savedAvatar;
    } catch (e) {}

    renderAvatarPicker();

    // Check URL hash for invite room code (#room=XXXXX)
    checkUrlRoomHash();
    window.addEventListener('hashchange', checkUrlRoomHash);

    net = global.ScoutNetwork.createNetworkController({
      onStatus: handleNetStatus,
      onError: function (msg) { showToast(msg, true); },
      onLobbyUpdate: handleLobbyUpdate,
      onGameView: handleGameView,
      onReturnToLobby: function () {
        gameView = null;
        els['modal-round'].classList.add('hidden');
        switchScreen('lobby');
      },
      onReaction: function (payload) {
        showToast(payload.avatar + ' ' + payload.playerName + ': ' + payload.emoji, false);
      }
    });

    bindEvents();
  }

  function checkUrlRoomHash() {
    const hash = window.location.hash || '';
    const match = hash.match(/room=([A-Za-z0-9]{3,10})/);
    if (match && els['input-room-code']) {
      els['input-room-code'].value = match[1].toUpperCase();
    }
  }

  function getPlayerProfile() {
    const raw = (els['input-name'].value || '').trim();
    const name = raw || ('Player ' + Math.floor(10 + Math.random() * 89));
    try {
      localStorage.setItem('scout_player_name', name);
      localStorage.setItem('scout_player_avatar', selectedAvatar);
    } catch (e) {}
    return { name: name, avatar: selectedAvatar };
  }

  function renderAvatarPicker() {
    const avatars = global.ScoutNetwork.AVATARS;
    els['avatar-picker'].innerHTML = avatars.map(function (av) {
      const active = av === selectedAvatar ? ' active' : '';
      return '<button type="button" class="avatar-btn' + active + '" data-avatar="' + av + '">' + av + '</button>';
    }).join('');

    els['avatar-picker'].querySelectorAll('.avatar-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        selectedAvatar = btn.getAttribute('data-avatar');
        if (global.ScoutSound) global.ScoutSound.click();
        renderAvatarPicker();
      });
    });
  }

  function bindEvents() {
    els['btn-mute'].addEventListener('click', function () {
      const muted = global.ScoutSound.toggleMute();
      els['btn-mute'].textContent = muted ? '🔇 Muted' : '🔊 Sound';
    });

    els['btn-rules'].addEventListener('click', function () {
      els['modal-rules'].classList.remove('hidden');
    });
    els['btn-close-rules'].addEventListener('click', function () {
      els['modal-rules'].classList.add('hidden');
    });

    els['btn-host-tips'].addEventListener('click', function () {
      els['modal-tips'].classList.remove('hidden');
    });
    els['btn-close-tips'].addEventListener('click', function () {
      els['modal-tips'].classList.add('hidden');
    });

    // Close modals on backdrop click
    [els['modal-rules'], els['modal-tips']].forEach(function (modal) {
      modal.addEventListener('click', function (ev) {
        if (ev.target === modal) modal.classList.add('hidden');
      });
    });

    els['btn-create-room'].addEventListener('click', function () {
      if (global.ScoutSound) global.ScoutSound.click();
      const profile = getPlayerProfile();
      net.hostRoom(profile.name, profile.avatar, false);
    });

    els['btn-join-room'].addEventListener('click', function () {
      if (global.ScoutSound) global.ScoutSound.click();
      const code = String(els['input-room-code'].value || '').trim().toUpperCase();
      els['input-room-code'].value = code;
      if (!code) {
        showToast('Please enter a room code first.', true);
        return;
      }
      const profile = getPlayerProfile();
      net.joinRoom(code, profile.name, profile.avatar);
    });

    els['input-room-code'].addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') els['btn-join-room'].click();
    });

    els['btn-copy-code'].addEventListener('click', function () {
      const code = net.getRoomCode();
      copyText(code, 'Copied room code: ' + code);
    });

    els['btn-copy-link'].addEventListener('click', function () {
      const code = net.getRoomCode();
      const base = window.location.href.split('#')[0];
      const url = base + '#room=' + code;
      copyText(url, 'Copied invite link for room ' + code + '!');
    });

    els['btn-add-bot'].addEventListener('click', function () {
      if (global.ScoutSound) global.ScoutSound.click();
      net.addBot();
    });

    els['btn-start-game'].addEventListener('click', function () {
      if (global.ScoutSound) global.ScoutSound.special();
      net.startGame();
    });

    els['btn-leave-lobby'].addEventListener('click', function () {
      clearRoomHash();
      net.leaveRoom();
      switchScreen('home');
    });

    els['btn-leave-game'].addEventListener('click', function () {
      if (confirm('Leave the current game room?')) {
        clearRoomHash();
        net.leaveRoom();
        gameView = null;
        els['modal-round'].classList.add('hidden');
        switchScreen('home');
      }
    });

    document.querySelectorAll('.emoji-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        net.sendReaction(btn.getAttribute('data-emoji'));
      });
    });
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(successMsg, false);
      }).catch(function () {
        fallbackCopy(text, successMsg);
      });
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    showToast(successMsg, false);
  }

  function switchScreen(name) {
    els['screen-home'].classList.toggle('hidden', name !== 'home');
    els['screen-lobby'].classList.toggle('hidden', name !== 'lobby');
    els['screen-game'].classList.toggle('hidden', name !== 'game');
  }

  function clearRoomHash() {
    try {
      if (window.location.hash && window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch (e) {}
  }

  function handleNetStatus(info) {
    const dot = els['net-dot'];
    if (info.status === 'idle') {
      dot.className = 'net-dot ready';
      els['net-text'].textContent = 'Cloud Sync Ready';
      gameView = null;
      els['modal-round'].classList.add('hidden');
      switchScreen('home');
    } else {
      dot.className = 'net-dot ' + (info.status || '');
      els['net-text'].textContent = info.message || info.status;
    }
  }

  // =========================================================================
  // LOBBY RENDERING
  // =========================================================================

  function handleLobbyUpdate(data) {
    lobbyState = data;
    if (!data.gameInProgress && !gameView) {
      switchScreen('lobby');
    }
    els['lobby-room-code'].textContent = data.roomCode;

    const isHost = data.role === 'host';
    const players = data.players || [];

    const seatsHtml = [];
    for (let i = 0; i < 5; i++) {
      const p = players[i];
      if (p) {
        const isMe = p.id === data.selfId;
        const tags = [];
        if (p.isHost) tags.push('Host');
        if (isMe) tags.push('You');
        if (p.isBot) tags.push('AI Bot');
        const removeBtn = (isHost && !isMe)
          ? '<button class="btn btn-sm btn-danger btn-kick" data-id="' + escapeHtml(p.id) + '" title="Remove">✕</button>'
          : '';

        seatsHtml.push(
          '<div class="seat-card' + (isMe ? ' self' : '') + '">' +
            '<div class="seat-left">' +
              '<span class="seat-avatar">' + escapeHtml(p.avatar) + '</span>' +
              '<div>' +
                '<div class="seat-name">' + escapeHtml(p.name) + '</div>' +
                '<div class="seat-tag">' + (tags.join(' • ') || 'Player') + '</div>' +
              '</div>' +
            '</div>' +
            removeBtn +
          '</div>'
        );
      } else {
        seatsHtml.push(
          '<div class="seat-card empty">' +
            '<div class="seat-left">' +
              '<span class="seat-avatar">🎟️</span>' +
              '<div>' +
                '<div class="seat-name">Open Seat ' + (i + 1) + '</div>' +
                '<div class="seat-tag">Share room code to invite</div>' +
              '</div>' +
            '</div>' +
          '</div>'
        );
      }
    }
    els['lobby-seat-list'].innerHTML = seatsHtml.join('');

    els['lobby-seat-list'].querySelectorAll('.btn-kick').forEach(function (btn) {
      btn.addEventListener('click', function () {
        net.removePlayerOrBot(btn.getAttribute('data-id'));
      });
    });

    // Dynamic official rules summary by seat count
    const n = players.length;
    let ruleDesc = '';
    if (n < 2) {
      ruleDesc = '<strong>Waiting for players (2–5 players):</strong> Invite at least 1 friend with code <strong>' +
        escapeHtml(data.roomCode) + '</strong> (or add an AI Bot) to begin!';
    } else if (n === 2) {
      ruleDesc = '⚔️ <strong>2-Player Official Duel Rules:</strong> 44 cards (no 9/10) • 11 cards each (remaining 22 saved for Round 2) • <strong>2 Rounds</strong> • Each player gets <strong>3 Scout Chips</strong> per round — Scouting costs 1 chip and grants <strong>another consecutive turn</strong>!';
    } else if (n === 3) {
      ruleDesc = '🎪 <strong>3-Player Official Rules:</strong> 36 cards (all 10s removed) • 12 cards each • <strong>3 Rounds</strong> • 1 <strong>Scout & Show</strong> token per player each round.';
    } else if (n === 4) {
      ruleDesc = '🎪 <strong>4-Player Official Rules:</strong> 44 cards (9/10 removed) • 11 cards each • <strong>4 Rounds</strong> • 1 <strong>Scout & Show</strong> token per player each round.';
    } else {
      ruleDesc = '🎪 <strong>5-Player Official Rules:</strong> Full 45-card deck • 9 cards each • <strong>5 Rounds</strong> • 1 <strong>Scout & Show</strong> token per player each round.';
    }
    els['lobby-rules-summary'].innerHTML = ruleDesc;

    els['btn-add-bot'].classList.toggle('hidden', !isHost);
    els['btn-add-bot'].disabled = n >= 5;
    els['btn-start-game'].classList.toggle('hidden', !isHost);
    els['btn-start-game'].disabled = n < 2 || n > 5;
    els['btn-start-game'].textContent = n >= 2
      ? ('🎪 Start ' + n + '-Player Show!')
      : '🎪 Need 2+ Players';
    els['lobby-wait-msg'].classList.toggle('hidden', isHost);
  }

  // =========================================================================
  // GAME VIEW RENDERING
  // =========================================================================

  function handleGameView(view) {
    const prevActionId = gameView && gameView.actionLog && gameView.actionLog[0] ? gameView.actionLog[0].id : null;
    gameView = view;
    switchScreen('game');

    const me = view.players.find(function (p) { return p.id === net.selfId; });
    const currentTurnPlayer = view.players[view.currentPlayerIndex];
    const isMyTurn = currentTurnPlayer && me && currentTurnPlayer.id === me.id && view.phase === 'PLAYING';

    // Reset staged UI state whenever turn/round/hand changes
    const turnKey = view.currentRound + '_' + view.phase + '_' + view.turnNumber + '_' + (me ? me.handCount : 0);
    if (turnKey !== lastTurnKey) {
      lastTurnKey = turnKey;
      resetTurnUI();
    }

    // Play subtle audio cues on state transitions
    const newestLogId = view.actionLog && view.actionLog[0] ? view.actionLog[0].id : null;
    if (newestLogId && newestLogId !== prevActionId && global.ScoutSound) {
      if (view.phase === 'ROUND_END' || view.phase === 'GAME_OVER') {
        global.ScoutSound.roundEnd();
      } else if (view.lastAction) {
        if (view.lastAction.type === 'SHOW') {
          global.ScoutSound.show(view.lastAction.combo ? view.lastAction.combo.length : 1);
        } else if (view.lastAction.type === 'SCOUT') {
          global.ScoutSound.scout();
        } else if (view.lastAction.type === 'SCOUT_AND_SHOW') {
          global.ScoutSound.special();
        }
      }
    }

    if (isMyTurn && lastNotifiedMyTurnKey !== turnKey) {
      lastNotifiedMyTurnKey = turnKey;
      if (global.ScoutSound) global.ScoutSound.yourTurn();
    }

    renderHUD(view, me, currentTurnPlayer, isMyTurn);
    renderOpponents(view, me, currentTurnPlayer);
    renderStage(view, me, isMyTurn);
    renderActionLog(view);
    renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
    renderRoundModal(view);
  }

  function renderHUD(view, me, currentTurnPlayer, isMyTurn) {
    els['hud-round'].textContent = 'Round ' + view.currentRound + ' / ' + view.totalRounds;

    if (view.isTwoPlayerDuel) {
      els['hud-mode-pill'].className = 'hud-pill duel';
      els['hud-mode-pill'].textContent = '⚔️ 2P Duel' +
        (view.reserveDeckCount > 0 ? ' • ' + view.reserveDeckCount + ' R2 Cards Set Aside' : '');
    } else {
      els['hud-mode-pill'].className = 'hud-pill';
      els['hud-mode-pill'].textContent = '🎪 ' + view.playerCount + ' Players';
    }

    const starter = view.players[view.startingPlayerIndex];
    els['hud-starter'].textContent = '⭐ Starter: ' + (starter ? starter.name : '—');

    if (view.phase === 'FLIP_DECISION') {
      const waitingNames = view.players
        .filter(function (p) { return !p.hasLockedHand; })
        .map(function (p) { return p.name; });
      els['hud-turn-status'].className = 'hud-pill gold';
      els['hud-turn-status'].textContent = '🔄 Hand Orientation (' + waitingNames.length + ' deciding)';
    } else if (view.phase === 'PLAYING') {
      if (isMyTurn) {
        els['hud-turn-status'].className = 'hud-pill gold';
        els['hud-turn-status'].textContent = view.consecutiveScoutsThisTurn > 0
          ? '🎯 YOUR CONSECUTIVE TURN!'
          : '🎯 YOUR TURN!';
      } else {
        els['hud-turn-status'].className = 'hud-pill';
        els['hud-turn-status'].textContent = '⏳ ' + (currentTurnPlayer ? currentTurnPlayer.name : '') + '’s Turn';
      }
    } else {
      els['hud-turn-status'].className = 'hud-pill gold';
      els['hud-turn-status'].textContent = view.phase === 'GAME_OVER' ? '🏆 Final Curtain!' : '🏁 Round Complete';
    }
  }

  function renderOpponents(view, me, currentTurnPlayer) {
    const myIdx = me ? me.seatIndex : 0;
    const orderedOpponents = [];
    for (let offset = 1; offset < view.players.length; offset++) {
      const p = view.players[(myIdx + offset) % view.players.length];
      if (!me || p.id !== me.id) orderedOpponents.push(p);
    }

    els['opponents-row'].innerHTML = orderedOpponents.map(function (p) {
      const isTurn = view.phase === 'PLAYING' && currentTurnPlayer && currentTurnPlayer.id === p.id;
      const isOwner = view.lastShowOwnerId === p.id && view.activeSet && view.activeSet.cards.length > 0;
      const isOnline = !view.connectionMap || view.connectionMap[p.id] !== false;

      let backs = '';
      for (let b = 0; b < p.handCount; b++) {
        backs += '<span class="mini-back"></span>';
      }

      const tokenBadge = view.isTwoPlayerDuel
        ? ('<span class="stat-chip" title="Scout chips remaining">🪙 ' + p.scoutChips + ' left</span>')
        : ('<span class="stat-chip" title="Scout VP chips earned">🪙 +' + p.scoutChips + '</span>' +
           '<span class="stat-chip" style="opacity:' + (p.hasScoutAndShow ? '1' : '0.38') + '">✨ S&amp;S</span>');

      const statusBadge = view.phase === 'FLIP_DECISION'
        ? (p.hasLockedHand ? '<span class="turn-badge" style="background:#34d399">Ready</span>' : '<span class="turn-badge">Choosing…</span>')
        : (isTurn ? '<span class="turn-badge">Turn</span>' : '');

      return (
        '<div class="opp-card' + (isTurn ? ' active-turn' : '') + (isOwner ? ' set-owner' : '') + '">' +
          '<div class="opp-top">' +
            '<div class="opp-identity">' +
              '<span>' + escapeHtml(p.avatar) + '</span>' +
              '<span>' + escapeHtml(p.name) + (isOnline ? '' : ' ⚠️') + '</span>' +
            '</div>' +
            statusBadge +
          '</div>' +
          '<div class="opp-stats">' +
            '<span class="stat-chip">🃏 ' + p.handCount + '</span>' +
            '<span class="stat-chip" title="Captured cards this round">📥 ' + p.capturedCardsCount + '</span>' +
            tokenBadge +
            '<span class="stat-chip" title="Cumulative game score">⭐ ' + p.totalScore + ' pts</span>' +
          '</div>' +
          '<div class="opp-mini-backs">' + backs + '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderCardHtml(card, extraClasses, dataAttrs, topBadgeHtml) {
    const cls = 'scout-card rank-' + card.top + ' bot-rank-' + card.bottom + (extraClasses ? ' ' + extraClasses : '');
    const attrs = dataAttrs || '';
    return (
      '<div class="stage-card-wrap">' +
        (topBadgeHtml || '') +
        '<div class="' + cls + '" ' + attrs + '>' +
          '<div class="card-half-top">' +
            '<div class="card-top-num">' + card.top + '</div>' +
            '<div class="card-active-dot">Active</div>' +
          '</div>' +
          '<div class="card-half-bottom">' +
            '<span class="card-bot-upright-hint">flip ' + card.bottom + '</span>' +
            '<span class="card-bot-num-rotated">' + card.bottom + '</span>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function getActiveCardsFromView(view) {
    return (view && view.activeSet && view.activeSet.cards) ? view.activeSet.cards : [];
  }

  function canPlayerScout(view, me) {
    if (!view || !me || view.phase !== 'PLAYING') return false;
    const activeCards = getActiveCardsFromView(view);
    if (activeCards.length === 0) return false;
    if (view.isTwoPlayerDuel && me.scoutChips <= 0) return false;
    return true;
  }

  function renderStage(view, me, isMyTurn) {
    const activeCards = getActiveCardsFromView(view);
    const owner = view.players.find(function (p) { return p.id === view.lastShowOwnerId; });

    if (activeCards.length === 0) {
      els['stage-owner-pill'].textContent = 'Open Stage';
      els['stage-cards-area'].innerHTML =
        '<div class="empty-stage-msg">' +
          (view.phase === 'FLIP_DECISION'
            ? '🔄 Everyone is choosing their starting hand orientation…'
            : '🎪 Stage is empty — play any matching Set or consecutive Run!') +
        '</div>';
      els['stage-footer-hint'].textContent =
        'Rule reminder: Sets (e.g. 7-7) beat Runs (e.g. 8-9) of the same length, and more cards always beat fewer cards!';
      return;
    }

    const combo = global.ScoutEngine.evaluateCombo(activeCards);
    els['stage-owner-pill'].textContent =
      (owner ? owner.avatar + ' ' + owner.name : 'Stage') + ' • ' + (combo ? combo.label : '');

    const scoutAllowed = isMyTurn && canPlayerScout(view, me);
    const inScoutFlow = scoutAllowed && (ui.mode === 'SCOUT' || ui.mode === 'SCOUT_AND_SHOW');

    els['stage-cards-area'].innerHTML = activeCards.map(function (card, idx) {
      const isLeftEnd = idx === 0;
      const isRightEnd = idx === activeCards.length - 1;
      const isEnd = isLeftEnd || isRightEnd;
      const sideKey = isLeftEnd ? 'left' : 'right';

      let classes = scoutAllowed && isEnd ? 'scoutable-end' : 'readonly';
      let badge = '';
      if (scoutAllowed && isEnd) {
        const isChosen = inScoutFlow && (
          (activeCards.length === 1) ||
          (ui.scoutSide === 'left' && isLeftEnd) ||
          (ui.scoutSide === 'right' && !isLeftEnd && isRightEnd)
        );
        if (isChosen) classes += ' chosen-end';
        const label = activeCards.length === 1 ? '🦅 SCOUT' : (isLeftEnd ? '⬅ SCOUT' : 'SCOUT ➡');
        badge = '<span class="end-scout-tag">' + label + '</span>';
      }

      // Dim card on stage if currently staged inside player's hand preview
      const styleAttr = (inScoutFlow && ui.scoutInsertIndex !== null && (
        (activeCards.length === 1) ||
        (ui.scoutSide === 'left' && isLeftEnd) ||
        (ui.scoutSide === 'right' && !isLeftEnd && isRightEnd)
      )) ? 'style="opacity:0.35"' : '';

      const attrs = (scoutAllowed && isEnd)
        ? ('data-scout-side="' + sideKey + '" ' + styleAttr)
        : styleAttr;

      return renderCardHtml(card, classes, attrs, badge);
    }).join('');

    if (scoutAllowed) {
      els['stage-cards-area'].querySelectorAll('[data-scout-side]').forEach(function (cardEl) {
        cardEl.addEventListener('click', function () {
          const side = cardEl.getAttribute('data-scout-side');
          if (global.ScoutSound) global.ScoutSound.click();
          if (ui.mode === 'SHOW') {
            ui.mode = 'SCOUT';
            ui.selStart = null;
            ui.selEnd = null;
          }
          ui.scoutSide = side;
          // In Scout & Show, reset show selection if scout source changed
          if (ui.mode === 'SCOUT_AND_SHOW') {
            ui.selStart = null;
            ui.selEnd = null;
          }
          renderStage(view, me, isMyTurn);
          renderPlayerDock(view, me, view.players[view.currentPlayerIndex], isMyTurn);
        });
      });
    }

    if (scoutAllowed) {
      els['stage-footer-hint'].textContent =
        'Tip: Click a glowing end card on the stage to Scout it into any gap in your hand, or select adjacent cards below to Show!';
    } else {
      els['stage-footer-hint'].textContent =
        'To beat this set: play more cards (' + (activeCards.length + 1) + '+), or a higher ' +
        (combo && combo.type === 'run' ? 'Run / any Set of ' + activeCards.length : 'Set of ' + activeCards.length) + '.';
    }
  }

  function renderActionLog(view) {
    const logs = view.actionLog || [];
    els['log-list'].innerHTML = logs.map(function (item) {
      return '<div class="log-item ' + escapeHtml(item.type) + '">' + escapeHtml(item.text) + '</div>';
    }).join('');
  }

  // =========================================================================
  // PLAYER HAND & INTERACTIVE TURN CONTROLS
  // =========================================================================

  function describeBestCombosInHand(hand) {
    const found = [];
    let i = 0;
    while (i < hand.length) {
      let best = null;
      for (let j = i + 1; j < hand.length; j++) {
        const c = global.ScoutEngine.evaluateCombo(hand.slice(i, j + 1));
        if (c) best = c;
        else break;
      }
      if (best) {
        found.push(best.label);
        i += best.length;
      } else {
        i++;
      }
    }
    return found.length > 0 ? found.join(', ') : 'Singles only (ready to Scout!)';
  }

  function getStagedScoutData(view, me) {
    const activeCards = getActiveCardsFromView(view);
    if (activeCards.length === 0) return null;
    const takeIdx = ui.scoutSide === 'left' ? 0 : activeCards.length - 1;
    let card = activeCards[takeIdx];
    if (!card) return null;
    if (ui.scoutFlip) {
      card = global.ScoutEngine.flipCard(card);
    }
    const remainingStage = activeCards.filter(function (_, idx) { return idx !== takeIdx; });
    const stagedHand = me.hand.slice();
    if (ui.scoutInsertIndex !== null && ui.scoutInsertIndex >= 0 && ui.scoutInsertIndex <= stagedHand.length) {
      stagedHand.splice(ui.scoutInsertIndex, 0, Object.assign({}, card, { _isStagedNew: true }));
    }
    return {
      rawCard: activeCards[takeIdx],
      orientedCard: card,
      remainingStage: remainingStage,
      stagedHand: stagedHand
    };
  }

  function handleHandCardClick(handArray, clickedIdx) {
    if (global.ScoutSound) global.ScoutSound.click();

    if (ui.selStart === null || ui.selEnd === null) {
      ui.selStart = clickedIdx;
      ui.selEnd = clickedIdx;
      return;
    }

    if (ui.selStart === clickedIdx && ui.selEnd === clickedIdx) {
      ui.selStart = null;
      ui.selEnd = null;
      return;
    }

    if (clickedIdx === ui.selStart) {
      ui.selStart += 1;
      return;
    }
    if (clickedIdx === ui.selEnd) {
      ui.selEnd -= 1;
      return;
    }

    const candidateStart = Math.min(ui.selStart, clickedIdx);
    const candidateEnd = Math.max(ui.selEnd, clickedIdx);
    const candidateCombo = global.ScoutEngine.evaluateCombo(handArray.slice(candidateStart, candidateEnd + 1));

    if (candidateCombo) {
      ui.selStart = candidateStart;
      ui.selEnd = candidateEnd;
    } else {
      // Smart switch: if spanning forms an invalid combo, cleanly start a fresh selection at clickedIdx!
      ui.selStart = clickedIdx;
      ui.selEnd = clickedIdx;
    }
  }

  function renderPlayerDock(view, me, currentTurnPlayer, isMyTurn) {
    if (!me || !me.hand) return;

    els['player-dock'].classList.toggle('my-turn', isMyTurn || (view.phase === 'FLIP_DECISION' && !me.hasLockedHand));

    // My stats bar
    const chipHtml = view.isTwoPlayerDuel
      ? ('<span class="hud-pill duel">🪙 Scout Chips: ' + me.scoutChips + ' / 3</span>')
      : ('<span class="hud-pill">🪙 Scout Chips: +' + me.scoutChips + '</span>' +
         '<span class="ss-token' + (me.hasScoutAndShow ? '' : ' used') + '">✨ Scout &amp; Show ' +
         (me.hasScoutAndShow ? 'Ready' : 'Used') + '</span>');

    els['my-stats-bar'].innerHTML =
      '<span class="my-name-badge">' + escapeHtml(me.avatar) + ' ' + escapeHtml(me.name) + ' (You)</span>' +
      '<span class="hud-pill">📥 Captured: ' + me.capturedCardsCount + '</span>' +
      chipHtml +
      '<span class="hud-pill gold">⭐ Total: ' + me.totalScore + ' pts</span>';

    // -----------------------------------------------------------------------
    // PHASE 1: FLIP_DECISION (Start of Round Hand Orientation)
    // -----------------------------------------------------------------------
    if (view.phase === 'FLIP_DECISION') {
      const combosText = describeBestCombosInHand(me.hand);
      if (!me.hasLockedHand) {
        els['guidance-banner'].className = 'guidance-banner special-mode';
        els['guidance-banner'].innerHTML =
          '<div><strong>🔄 Start of Round ' + view.currentRound + ':</strong> You cannot rearrange cards, ' +
          'but you may flip your <em>entire hand</em> upside-down once! ' +
          '<br><span style="opacity:0.85">Ready combos in current orientation: <strong>' + escapeHtml(combosText) + '</strong></span></div>';

        els['action-toolbar'].innerHTML =
          '<button class="btn btn-teal" id="btn-flip-whole-hand">🔄 Flip Entire Hand 180°</button>' +
          '<button class="btn btn-gold" id="btn-lock-hand">✅ Lock Hand &amp; Ready</button>';

        $('btn-flip-whole-hand').addEventListener('click', function () {
          if (global.ScoutSound) global.ScoutSound.flip();
          net.sendAction({ type: 'FLIP_HAND_TOGGLE' });
        });
        $('btn-lock-hand').addEventListener('click', function () {
          if (global.ScoutSound) global.ScoutSound.click();
          net.sendAction({ type: 'LOCK_HAND', flipFirst: false });
        });
      } else {
        const waitingOn = view.players
          .filter(function (p) { return !p.hasLockedHand; })
          .map(function (p) { return p.name; })
          .join(', ');
        els['guidance-banner'].className = 'guidance-banner ready-good';
        els['guidance-banner'].innerHTML =
          '<div>✅ <strong>Your hand is locked!</strong> Waiting for ' + escapeHtml(waitingOn || 'players') + ' to lock in…</div>';
        els['action-toolbar'].innerHTML = '';
      }

      renderHandCardsOnly(me.hand, true, null, null);
      els['lock-order-note'].textContent = '🔒 Golden Rule of SCOUT: Card order is fixed for the entire round!';
      return;
    }

    // -----------------------------------------------------------------------
    // PHASE 2: PLAYING (SHOW, SCOUT, or SCOUT_AND_SHOW)
    // -----------------------------------------------------------------------
    if (view.phase === 'PLAYING') {
      if (!isMyTurn) {
        els['guidance-banner'].className = 'guidance-banner';
        els['guidance-banner'].innerHTML =
          '<div>⏳ Waiting for <strong>' + escapeHtml(currentTurnPlayer ? currentTurnPlayer.name : 'opponent') +
          '</strong> to make a move. Plan your next Set, Run, or Scout!</div>';
        els['action-toolbar'].innerHTML = '';
        renderHandCardsOnly(me.hand, true, null, null);
        els['lock-order-note'].textContent = '🔒 Cards stay in fixed order — adjacent matching or consecutive numbers can be Shown together.';
        return;
      }

      const activeCards = getActiveCardsFromView(view);
      const activeCombo = activeCards.length > 0 ? global.ScoutEngine.evaluateCombo(activeCards) : null;
      const scoutAllowed = canPlayerScout(view, me);

      // --- MODE A: SHOW ---
      if (ui.mode === 'SHOW') {
        let selectedCombo = null;
        let beats = false;
        if (ui.selStart !== null && ui.selEnd !== null && ui.selEnd < me.hand.length) {
          selectedCombo = global.ScoutEngine.evaluateCombo(me.hand.slice(ui.selStart, ui.selEnd + 1));
          beats = selectedCombo ? global.ScoutEngine.beatsActiveCombo(selectedCombo, activeCombo) : false;
        }

        if (selectedCombo && beats) {
          els['guidance-banner'].className = 'guidance-banner ready-good';
          els['guidance-banner'].innerHTML =
            '<div>✅ <strong>' + escapeHtml(selectedCombo.label) + '</strong> beats the stage! Click <strong>Show Selected</strong> to play it.</div>';
        } else if (selectedCombo && !beats) {
          els['guidance-banner'].className = 'guidance-banner';
          els['guidance-banner'].innerHTML =
            '<div>⚠️ Selected <strong>' + escapeHtml(selectedCombo.label) + '</strong> is weaker than the stage’s <strong>' +
            escapeHtml(activeCombo ? activeCombo.label : '') + '</strong>. Select more cards, higher values, or Scout an end card!</div>';
        } else {
          const hintExtra = (view.isTwoPlayerDuel && me.scoutChips === 0)
            ? ' (0 Scout chips left — you must Show a legal combo!)'
            : '';
          els['guidance-banner'].className = 'guidance-banner';
          els['guidance-banner'].innerHTML =
            '<div>🎯 <strong>Your Turn!</strong> Click adjacent cards in your hand to <strong>Show</strong>' +
            (scoutAllowed ? ', or click a glowing stage end card to <strong>Scout</strong>' : '') + escapeHtml(hintExtra) + '.</div>';
        }

        let toolbarHtml =
          '<button class="btn btn-emerald" id="btn-do-show" ' + (beats ? '' : 'disabled') + '>🎭 Show Selected' +
          (selectedCombo ? ' (' + selectedCombo.length + ')' : '') + '</button>';

        if (scoutAllowed) {
          toolbarHtml +=
            '<button class="btn btn-teal" id="btn-enter-scout">' +
            (view.isTwoPlayerDuel ? '🦅 Scout (-1 Chip, Keep Turn)' : '🦅 Scout End Card') +
            '</button>';
        }

        if (!view.isTwoPlayerDuel && me.hasScoutAndShow && activeCards.length > 0) {
          toolbarHtml += '<button class="btn btn-purple" id="btn-enter-ss">✨ Scout &amp; Show</button>';
        }

        els['action-toolbar'].innerHTML = toolbarHtml;

        $('btn-do-show').addEventListener('click', function () {
          if (!beats) return;
          net.sendAction({
            type: 'SHOW',
            startIndex: ui.selStart,
            endIndex: ui.selEnd
          });
        });

        if ($('btn-enter-scout')) {
          $('btn-enter-scout').addEventListener('click', function () {
            if (global.ScoutSound) global.ScoutSound.click();
            ui.mode = 'SCOUT';
            ui.selStart = null;
            ui.selEnd = null;
            ui.scoutSide = 'left';
            ui.scoutFlip = false;
            ui.scoutInsertIndex = null;
            renderStage(view, me, isMyTurn);
            renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
          });
        }

        if ($('btn-enter-ss')) {
          $('btn-enter-ss').addEventListener('click', function () {
            if (global.ScoutSound) global.ScoutSound.click();
            ui.mode = 'SCOUT_AND_SHOW';
            ui.selStart = null;
            ui.selEnd = null;
            ui.scoutSide = 'left';
            ui.scoutFlip = false;
            ui.scoutInsertIndex = null;
            renderStage(view, me, isMyTurn);
            renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
          });
        }

        renderHandCardsOnly(me.hand, false, ui.selStart, ui.selEnd, function (idx) {
          handleHandCardClick(me.hand, idx);
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
        });
        els['lock-order-note'].textContent = 'Tip: Click a card, then click another card to select the whole adjacent Set or Run in 2 clicks!';
        return;
      }

      // --- MODE B: SCOUT ---
      if (ui.mode === 'SCOUT') {
        const scoutData = getStagedScoutData(view, me);
        if (!scoutData) {
          resetTurnUI();
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
          return;
        }

        const c = scoutData.orientedCard;
        const twoEnds = activeCards.length > 1;
        const submitScout = function () {
          if (ui.scoutInsertIndex === null) return;
          net.sendAction({
            type: 'SCOUT',
            side: ui.scoutSide,
            flip: ui.scoutFlip,
            insertIndex: ui.scoutInsertIndex
          });
        };

        els['guidance-banner'].className = 'guidance-banner scout-mode';
        els['guidance-banner'].innerHTML =
          '<div>🦅 <strong>Scout Mode:</strong> Scouting <strong>[' + c.top + ' / ' + c.bottom + ']</strong> ' +
          '(active side: <strong>' + c.top + '</strong>). ' +
          (ui.scoutInsertIndex === null
            ? 'Click any glowing <strong>+</strong> slot in your hand below to place it!'
            : (view.isTwoPlayerDuel
                ? 'Previewed at slot ' + (ui.scoutInsertIndex + 1) + '! Click the <strong>NEW card / ✅ Confirm</strong> to finish scouting — you keep your turn right after to Show!'
                : 'Previewed at slot ' + (ui.scoutInsertIndex + 1) + '! Click the <strong>NEW card / ✅ Confirm</strong> to finish scouting, or click another <strong>+</strong> slot.')) +
          '</div>';

        els['action-toolbar'].innerHTML =
          (twoEnds
            ? ('<button class="btn btn-sm ' + (ui.scoutSide === 'left' ? 'btn-gold' : '') + '" id="btn-side-left">⬅ Left End</button>' +
               '<button class="btn btn-sm ' + (ui.scoutSide === 'right' ? 'btn-gold' : '') + '" id="btn-side-right">Right End ➡</button>')
            : '') +
          '<button class="btn btn-sm btn-teal" id="btn-flip-scout">🔄 Flip Card (Use ' + c.bottom + ')</button>' +
          '<button class="btn btn-emerald" id="btn-confirm-scout" ' + (ui.scoutInsertIndex === null ? 'disabled' : '') + '>' +
            (view.isTwoPlayerDuel ? '✅ Spend 1 Chip &amp; Scout' : '✅ Confirm Scout') +
          '</button>' +
          '<button class="btn btn-sm btn-danger" id="btn-cancel-mode">Cancel</button>';

        bindScoutToolbarButtons(view, me, currentTurnPlayer, isMyTurn);

        $('btn-confirm-scout').addEventListener('click', submitScout);

        renderHandWithInsertionSlots(
          me.hand,
          c,
          ui.scoutInsertIndex,
          function (slotIdx) {
            if (global.ScoutSound) global.ScoutSound.click();
            ui.scoutInsertIndex = slotIdx;
            renderStage(view, me, isMyTurn);
            renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
          },
          submitScout,
          function () {
            showToast(
              view.isTwoPlayerDuel
                ? 'Click "✅ Confirm Here" (or "Spend 1 Chip & Scout") first — you keep your turn right after to select & Show cards!'
                : 'Click "✅ Confirm Here" (or "Confirm Scout") to finish inserting this card!',
              false
            );
          }
        );
        els['lock-order-note'].textContent = '🦅 Scouting inserts the card permanently at the chosen gap without rearranging your other cards.';
        return;
      }

      // --- MODE C: SCOUT & SHOW (3-5 Players Special Action) ---
      if (ui.mode === 'SCOUT_AND_SHOW') {
        const scoutData = getStagedScoutData(view, me);
        if (!scoutData) {
          resetTurnUI();
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
          return;
        }

        const c = scoutData.orientedCard;
        const twoEnds = activeCards.length > 1;
        const remCombo = scoutData.remainingStage.length > 0
          ? global.ScoutEngine.evaluateCombo(scoutData.remainingStage)
          : null;

        if (ui.scoutInsertIndex === null) {
          // Step 1 of Scout & Show: pick card, flip, and insertion slot
          els['guidance-banner'].className = 'guidance-banner special-mode';
          els['guidance-banner'].innerHTML =
            '<div>✨ <strong>Scout &amp; Show (Step 1 of 2):</strong> Choose Left/Right stage card, optionally flip ' +
            '(currently <strong>' + c.top + '</strong>), and click a <strong>+</strong> slot in your hand!</div>';

          els['action-toolbar'].innerHTML =
            (twoEnds
              ? ('<button class="btn btn-sm ' + (ui.scoutSide === 'left' ? 'btn-gold' : '') + '" id="btn-side-left">⬅ Left End</button>' +
                 '<button class="btn btn-sm ' + (ui.scoutSide === 'right' ? 'btn-gold' : '') + '" id="btn-side-right">Right End ➡</button>')
              : '') +
            '<button class="btn btn-sm btn-teal" id="btn-flip-scout">🔄 Flip Card (Use ' + c.bottom + ')</button>' +
            '<button class="btn btn-sm btn-danger" id="btn-cancel-mode">Cancel</button>';

          bindScoutToolbarButtons(view, me, currentTurnPlayer, isMyTurn);

          renderHandWithInsertionSlots(me.hand, c, null, function (slotIdx) {
            if (global.ScoutSound) global.ScoutSound.click();
            ui.scoutInsertIndex = slotIdx;
            ui.selStart = slotIdx;
            ui.selEnd = slotIdx;
            renderStage(view, me, isMyTurn);
            renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
          });
          els['lock-order-note'].textContent = '✨ Step 1: Drop the scouted card into your hand, then you will immediately select cards to Show!';
          return;
        }

        // Step 2 of Scout & Show: select cards in stagedHand to Show against remainingStage!
        const stagedHand = scoutData.stagedHand;
        let selectedCombo = null;
        let beatsRemaining = false;
        if (ui.selStart !== null && ui.selEnd !== null && ui.selEnd < stagedHand.length) {
          selectedCombo = global.ScoutEngine.evaluateCombo(stagedHand.slice(ui.selStart, ui.selEnd + 1));
          beatsRemaining = selectedCombo ? global.ScoutEngine.beatsActiveCombo(selectedCombo, remCombo) : false;
        }

        els['guidance-banner'].className = 'guidance-banner ' + (beatsRemaining ? 'ready-good' : 'special-mode');
        els['guidance-banner'].innerHTML =
          '<div>✨ <strong>Scout &amp; Show (Step 2 of 2):</strong> Scouted <strong>' + c.top + '</strong> placed at slot ' +
          (ui.scoutInsertIndex + 1) + '. Now select adjacent cards in your previewed hand to beat ' +
          (remCombo ? 'the remaining <strong>' + escapeHtml(remCombo.label) + '</strong>' : 'the empty stage') + '!' +
          (selectedCombo ? ' (Selected: <strong>' + escapeHtml(selectedCombo.label) + '</strong>)' : '') +
          '</div>';

        els['action-toolbar'].innerHTML =
          '<button class="btn btn-sm" id="btn-reposition-ss">⬅ Move Scout Slot</button>' +
          '<button class="btn btn-sm btn-teal" id="btn-flip-scout">🔄 Flip Scouted (' + c.bottom + ')</button>' +
          '<button class="btn btn-purple" id="btn-confirm-ss" ' + (beatsRemaining ? '' : 'disabled') + '>✨ Confirm Scout &amp; Show</button>' +
          '<button class="btn btn-sm btn-danger" id="btn-cancel-mode">Cancel</button>';

        $('btn-reposition-ss').addEventListener('click', function () {
          ui.scoutInsertIndex = null;
          ui.selStart = null;
          ui.selEnd = null;
          renderStage(view, me, isMyTurn);
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
        });

        $('btn-flip-scout').addEventListener('click', function () {
          if (global.ScoutSound) global.ScoutSound.flip();
          ui.scoutFlip = !ui.scoutFlip;
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
        });

        $('btn-cancel-mode').addEventListener('click', function () {
          resetTurnUI();
          renderStage(view, me, isMyTurn);
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
        });

        $('btn-confirm-ss').addEventListener('click', function () {
          if (!beatsRemaining) return;
          net.sendAction({
            type: 'SCOUT_AND_SHOW',
            scoutParams: {
              side: ui.scoutSide,
              flip: ui.scoutFlip,
              insertIndex: ui.scoutInsertIndex
            },
            showParams: {
              startIndex: ui.selStart,
              endIndex: ui.selEnd
            }
          });
        });

        renderHandCardsOnly(stagedHand, false, ui.selStart, ui.selEnd, function (idx) {
          handleHandCardClick(stagedHand, idx);
          renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
        });
        els['lock-order-note'].textContent = '✨ Gold-rimmed card is your staged Scout — select your Show combo and confirm!';
        return;
      }
    }

    // Round end / game over view of remaining hand
    els['guidance-banner'].className = 'guidance-banner';
    els['guidance-banner'].innerHTML = '<div>🏁 Round complete — see scoreboard summary!</div>';
    els['action-toolbar'].innerHTML = '';
    renderHandCardsOnly(me.hand, true, null, null);
  }

  function bindScoutToolbarButtons(view, me, currentTurnPlayer, isMyTurn) {
    if ($('btn-side-left')) {
      $('btn-side-left').addEventListener('click', function () {
        ui.scoutSide = 'left';
        renderStage(view, me, isMyTurn);
        renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
      });
    }
    if ($('btn-side-right')) {
      $('btn-side-right').addEventListener('click', function () {
        ui.scoutSide = 'right';
        renderStage(view, me, isMyTurn);
        renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
      });
    }
    if ($('btn-flip-scout')) {
      $('btn-flip-scout').addEventListener('click', function () {
        if (global.ScoutSound) global.ScoutSound.flip();
        ui.scoutFlip = !ui.scoutFlip;
        renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
      });
    }
    if ($('btn-cancel-mode')) {
      $('btn-cancel-mode').addEventListener('click', function () {
        resetTurnUI();
        renderStage(view, me, isMyTurn);
        renderPlayerDock(view, me, currentTurnPlayer, isMyTurn);
      });
    }
  }

  function renderHandCardsOnly(hand, readonly, selStart, selEnd, onCardClick) {
    els['hand-row'].innerHTML = hand.map(function (card, idx) {
      const isSelected = selStart !== null && selEnd !== null && idx >= selStart && idx <= selEnd;
      let extra = readonly ? 'readonly' : '';
      if (isSelected) extra += ' selected';
      if (card._isStagedNew) extra += ' staged-insert';
      const badge = card._isStagedNew ? '<span class="end-scout-tag" style="background:#fbbf24">NEW</span>' : '';
      return (
        '<div class="hand-card-col">' +
          renderCardHtml(card, extra, 'data-hand-idx="' + idx + '"', badge) +
          '<span class="card-idx-label">#' + (idx + 1) + '</span>' +
        '</div>'
      );
    }).join('');

    if (!readonly && onCardClick) {
      els['hand-row'].querySelectorAll('[data-hand-idx]').forEach(function (el) {
        el.addEventListener('click', function () {
          onCardClick(parseInt(el.getAttribute('data-hand-idx'), 10));
        });
      });
    }
  }

  function renderHandWithInsertionSlots(hand, previewCard, chosenSlot, onSlotClick, onConfirmClick, onOtherCardClick) {
    const htmlParts = [];
    for (let slot = 0; slot <= hand.length; slot++) {
      if (chosenSlot === slot) {
        const confirmBtnHtml = onConfirmClick
          ? '<button type="button" class="inline-confirm-pill" id="btn-inline-confirm-scout">✅ Confirm Here</button>'
          : ('<span class="card-idx-label" style="color:#fbbf24">Slot ' + (slot + 1) + '</span>');
        htmlParts.push(
          '<div class="hand-card-col">' +
            renderCardHtml(
              previewCard,
              'staged-insert',
              onConfirmClick ? 'data-inline-confirm="1" title="Click to confirm inserting here"' : '',
              '<span class="end-scout-tag" style="background:#fbbf24">NEW ✓</span>'
            ) +
            confirmBtnHtml +
          '</div>'
        );
      } else {
        htmlParts.push(
          '<button type="button" class="insert-slot" data-slot="' + slot + '" title="Insert scouted card here">+</button>'
        );
      }

      if (slot < hand.length) {
        htmlParts.push(
          '<div class="hand-card-col">' +
            renderCardHtml(hand[slot], onOtherCardClick ? '' : 'readonly', onOtherCardClick ? 'data-existing-card="1"' : '', '') +
            '<span class="card-idx-label">#' + (slot + 1) + '</span>' +
          '</div>'
        );
      }
    }

    els['hand-row'].innerHTML = htmlParts.join('');
    els['hand-row'].querySelectorAll('[data-slot]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        onSlotClick(parseInt(btn.getAttribute('data-slot'), 10));
      });
    });
    if (onConfirmClick) {
      const inlineBtn = $('btn-inline-confirm-scout');
      if (inlineBtn) inlineBtn.addEventListener('click', onConfirmClick);
      els['hand-row'].querySelectorAll('[data-inline-confirm]').forEach(function (el) {
        el.addEventListener('click', onConfirmClick);
      });
    }
    if (onOtherCardClick && chosenSlot !== null) {
      els['hand-row'].querySelectorAll('[data-existing-card]').forEach(function (el) {
        el.addEventListener('click', onOtherCardClick);
      });
    }
  }

  // =========================================================================
  // ROUND SUMMARY & FINAL SCOREBOARD MODAL
  // =========================================================================

  function renderRoundModal(view) {
    if (view.phase !== 'ROUND_END' && view.phase !== 'GAME_OVER') {
      els['modal-round'].classList.add('hidden');
      return;
    }

    const summary = view.roundSummary;
    if (!summary) return;

    els['modal-round'].classList.remove('hidden');
    const isGameOver = view.phase === 'GAME_OVER';
    const isHost = net.getRole() === 'host';

    if (isGameOver) {
      const winners = view.players
        .filter(function (p) { return view.winnerIds.indexOf(p.id) !== -1; })
        .map(function (p) { return p.avatar + ' ' + p.name; })
        .join(' & ');
      els['round-modal-title'].textContent = '🏆 Winner: ' + winners + '!';
    } else {
      els['round-modal-title'].textContent = '🏁 Round ' + summary.round + ' of ' + view.totalRounds + ' Complete';
    }

    els['round-modal-headline'].textContent = summary.headline;

    const rows = summary.breakdown.slice().sort(function (a, b) {
      return b.totalScore - a.totalScore;
    });

    els['round-score-tbody'].innerHTML = rows.map(function (r) {
      const p = view.players.find(function (pl) { return pl.id === r.playerId; });
      const avatar = p ? p.avatar : '🎪';
      const isWinner = isGameOver && view.winnerIds.indexOf(r.playerId) !== -1;
      const penText = r.isExempt
        ? '<span class="pts-pos">0 (Exempt!)</span>'
        : (r.penalty === 0 ? '0' : '<span class="pts-neg">' + r.penalty + ' (' + r.handLeft + ' left)</span>');
      const roundSign = r.roundPoints >= 0 ? '+' + r.roundPoints : String(r.roundPoints);

      return (
        '<tr>' +
          '<td><strong>' + (isWinner ? '👑 ' : '') + escapeHtml(avatar + ' ' + r.playerName) + '</strong></td>' +
          '<td class="pts-pos">+' + r.capturedPts + '</td>' +
          '<td class="pts-pos">+' + r.chipPts + '</td>' +
          '<td>' + penText + '</td>' +
          '<td><strong>' + roundSign + '</strong></td>' +
          '<td class="pts-total">' + r.totalScore + '</td>' +
        '</tr>'
      );
    }).join('');

    if (isHost) {
      if (isGameOver) {
        els['round-modal-actions'].innerHTML =
          '<button class="btn btn-gold" id="btn-play-again">🔄 Play Rematch</button>' +
          '<button class="btn" id="btn-back-lobby">🏠 Return to Lobby</button>';
        $('btn-play-again').addEventListener('click', function () {
          net.sendAction({ type: 'PLAY_AGAIN' });
        });
        $('btn-back-lobby').addEventListener('click', function () {
          net.sendAction({ type: 'RETURN_TO_LOBBY' });
        });
      } else {
        els['round-modal-actions'].innerHTML =
          '<button class="btn btn-gold" id="btn-next-round">🎪 Deal Round ' + (view.currentRound + 1) + ' →</button>';
        $('btn-next-round').addEventListener('click', function () {
          net.sendAction({ type: 'NEXT_ROUND' });
        });
      }
    } else {
      els['round-modal-actions'].innerHTML =
        '<span style="color:var(--text-muted);font-size:0.9rem">⏳ Waiting for the Host to ' +
        (isGameOver ? 'start a rematch…' : 'deal the next round…') + '</span>';
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(typeof window !== 'undefined' ? window : globalThis);
