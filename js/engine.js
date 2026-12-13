/**
 * SCOUT Card Game - Official Rules Engine (2 to 5 Players)
 * Supports standard 3-5 player rules and official 2-player Duel rules.
 */
(function (global) {
  'use strict';

  /**
   * Build the official 45-card SCOUT deck: all unique pairs (a, b) where 1 <= a < b <= 10.
   * Player adjustments:
   *  - 5 players: all 45 cards (9 each)
   *  - 4 players: remove (9, 10) -> 44 cards (11 each)
   *  - 3 players: remove all cards containing 10 -> 36 cards (12 each)
   *  - 2 players: remove (9, 10) -> 44 cards (11 each in R1, remaining 22 dealt 11 each in R2)
   */
  function buildDeckForPlayerCount(playerCount) {
    const cards = [];
    let idCounter = 1;
    for (let a = 1; a <= 10; a++) {
      for (let b = a + 1; b <= 10; b++) {
        if (playerCount === 3 && (a === 10 || b === 10)) continue;
        if ((playerCount === 4 || playerCount === 2) && a === 9 && b === 10) continue;
        cards.push({
          id: 'c' + (idCounter++) + '_' + a + '_' + b,
          baseA: a,
          baseB: b,
          top: a,
          bottom: b
        });
      }
    }
    return cards;
  }

  function shuffleAndRandomFlip(cards, rng) {
    const rand = rng || Math.random;
    const arr = cards.map(function (c) {
      const flip = rand() < 0.5;
      return {
        id: c.id,
        baseA: c.baseA,
        baseB: c.baseB,
        top: flip ? c.baseB : c.baseA,
        bottom: flip ? c.baseA : c.baseB
      };
    });
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function flipCard(card) {
    return {
      id: card.id,
      baseA: card.baseA,
      baseB: card.baseB,
      top: card.bottom,
      bottom: card.top
    };
  }

  /**
   * Flipping an entire physical hand 180 degrees reverses card order and swaps top/bottom on each card.
   */
  function flipEntireHand(hand) {
    return hand.slice().reverse().map(flipCard);
  }

  function isOneTwoCard(card) {
    return (card.baseA === 1 && card.baseB === 2);
  }

  /**
   * Evaluates an array of contiguous cards using their current `top` numbers.
   * Returns null if invalid, or:
   *  {
   *    valid: true,
   *    type: 'set' | 'run',
   *    length: number,
   *    low: number,
   *    high: number,
   *    values: number[],
   *    label: string
   *  }
   * Note: A single card has length 1 and type 'set' (single).
   */
  function evaluateCombo(cards) {
    if (!cards || cards.length === 0) return null;
    const values = cards.map(function (c) { return c.top; });
    const len = values.length;

    if (len === 1) {
      return {
        valid: true,
        type: 'set',
        length: 1,
        low: values[0],
        high: values[0],
        values: values,
        label: 'Single ' + values[0]
      };
    }

    // Check matching set
    let allSame = true;
    for (let i = 1; i < len; i++) {
      if (values[i] !== values[0]) {
        allSame = false;
        break;
      }
    }
    if (allSame) {
      return {
        valid: true,
        type: 'set',
        length: len,
        low: values[0],
        high: values[0],
        values: values,
        label: 'Set of ' + len + ' (' + values[0] + 's)'
      };
    }

    // Check consecutive run (ascending +1 or descending -1)
    let isAsc = true;
    let isDesc = true;
    for (let i = 1; i < len; i++) {
      if (values[i] !== values[i - 1] + 1) isAsc = false;
      if (values[i] !== values[i - 1] - 1) isDesc = false;
    }

    if (isAsc || isDesc) {
      const low = Math.min.apply(null, values);
      const high = Math.max.apply(null, values);
      return {
        valid: true,
        type: 'run',
        length: len,
        low: low,
        high: high,
        values: values,
        direction: isAsc ? 'asc' : 'desc',
        label: 'Run of ' + len + ' (' + values.join('–') + ')'
      };
    }

    return null;
  }

  /**
   * Returns true if candidateCombo strictly beats activeCombo under official SCOUT rules.
   */
  function beatsActiveCombo(candidateCombo, activeCombo) {
    if (!candidateCombo || !candidateCombo.valid) return false;
    if (!activeCombo || !activeCombo.valid || activeCombo.length === 0) return true;

    if (candidateCombo.length !== activeCombo.length) {
      return candidateCombo.length > activeCombo.length;
    }

    // Equal length: Set beats Run
    if (candidateCombo.type !== activeCombo.type) {
      return candidateCombo.type === 'set';
    }

    // Equal length and equal type: strictly higher values win
    return candidateCombo.high > activeCombo.high;
  }

  /**
   * Finds all legal contiguous Show moves in a given hand against activeCards.
   */
  function findLegalShows(hand, activeCards) {
    const activeCombo = (activeCards && activeCards.length > 0) ? evaluateCombo(activeCards) : null;
    const moves = [];
    for (let start = 0; start < hand.length; start++) {
      for (let end = start; end < hand.length; end++) {
        const slice = hand.slice(start, end + 1);
        const combo = evaluateCombo(slice);
        if (combo && beatsActiveCombo(combo, activeCombo)) {
          moves.push({
            startIndex: start,
            endIndex: end,
            combo: combo
          });
        }
      }
    }
    return moves;
  }

  /**
   * Heuristic hand strength score for initial flip decision & bot evaluation.
   */
  function scoreHandPotential(hand) {
    let score = 0;
    let i = 0;
    while (i < hand.length) {
      let bestLen = 1;
      let bestType = 'single';
      let bestHigh = hand[i].top;
      for (let j = i + 1; j < hand.length; j++) {
        const c = evaluateCombo(hand.slice(i, j + 1));
        if (c) {
          bestLen = c.length;
          bestType = c.type;
          bestHigh = c.high;
        } else {
          break;
        }
      }
      if (bestLen >= 2) {
        score += bestLen * bestLen * 4 + (bestType === 'set' ? 5 : 2) + bestHigh * 0.3;
        i += bestLen;
      } else {
        score += bestHigh * 0.25;
        i++;
      }
    }
    return score;
  }

  /**
   * Create a new game state from lobby players (2 to 5 players).
   * players: Array<{ id, name, avatar, isBot }>
   */
  function createGame(lobbyPlayers, rng) {
    const count = lobbyPlayers.length;
    if (count < 2 || count > 5) {
      throw new Error('SCOUT requires 2 to 5 players.');
    }

    const players = lobbyPlayers.map(function (p, idx) {
      return {
        id: p.id,
        name: p.name,
        avatar: p.avatar || '🎪',
        isBot: !!p.isBot,
        seatIndex: idx,
        totalScore: 0,
        roundHistory: [],
        hand: [],
        hasLockedHand: false,
        flippedAtStart: false,
        capturedCardsCount: 0,
        scoutChips: 0,
        hasScoutAndShow: false
      };
    });

    const state = {
      playerCount: count,
      isTwoPlayerDuel: count === 2,
      totalRounds: count, // 2 rounds for 2P, 3 for 3P, 4 for 4P, 5 for 5P
      currentRound: 0,
      phase: 'WAITING', // 'FLIP_DECISION' | 'PLAYING' | 'ROUND_END' | 'GAME_OVER'
      players: players,
      startingPlayerIndex: 0,
      currentPlayerIndex: 0,
      activeSet: null, // { cards: Card[], ownerId: string, originalComboLabel: string } | null
      lastShowOwnerId: null, // Tracks who played the active set even if all its cards get scouted!
      twoPlayerReserveDeck: [], // 22 cards set aside in Round 1 for Round 2 in 2-player mode
      turnNumber: 0,
      consecutiveScoutsThisTurn: 0, // Used in 2-player duel
      lastAction: null,
      actionLog: [],
      roundSummary: null,
      winnerIds: []
    };

    startNextRound(state, rng);
    return state;
  }

  function addLog(state, text, type) {
    state.actionLog.unshift({
      id: Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      round: state.currentRound,
      text: text,
      type: type || 'info'
    });
    if (state.actionLog.length > 40) {
      state.actionLog.length = 40;
    }
  }

  function startNextRound(state, rng) {
    const rand = rng || Math.random;
    state.currentRound += 1;
    const count = state.playerCount;
    const cardsPerPlayer = count === 5 ? 9 : (count === 3 ? 12 : 11);

    let dealDeck;
    if (state.isTwoPlayerDuel) {
      if (state.currentRound === 1) {
        const full44 = shuffleAndRandomFlip(buildDeckForPlayerCount(2), rand);
        dealDeck = full44.slice(0, 22);
        state.twoPlayerReserveDeck = full44.slice(22, 44);
      } else {
        dealDeck = state.twoPlayerReserveDeck.slice();
        state.twoPlayerReserveDeck = [];
      }
    } else {
      dealDeck = shuffleAndRandomFlip(buildDeckForPlayerCount(count), rand);
    }

    let oneTwoHolder = -1;
    for (let i = 0; i < count; i++) {
      const p = state.players[i];
      p.hand = dealDeck.slice(i * cardsPerPlayer, (i + 1) * cardsPerPlayer);
      p.hasLockedHand = false;
      p.flippedAtStart = false;
      p.capturedCardsCount = 0;
      if (state.isTwoPlayerDuel) {
        p.scoutChips = 3; // Official 2P rule: start each round with 3 Scout chips
        p.hasScoutAndShow = false; // Not used in 2P
      } else {
        p.scoutChips = 0;
        p.hasScoutAndShow = true;
      }

      for (let c = 0; c < p.hand.length; c++) {
        if (isOneTwoCard(p.hand[c])) {
          oneTwoHolder = i;
        }
      }
    }

    if (state.currentRound === 1) {
      if (oneTwoHolder !== -1) {
        state.startingPlayerIndex = oneTwoHolder;
      } else {
        state.startingPlayerIndex = Math.floor(rand() * count);
      }
    } else {
      state.startingPlayerIndex = (state.startingPlayerIndex + 1) % count;
    }

    state.currentPlayerIndex = state.startingPlayerIndex;
    state.activeSet = null;
    state.lastShowOwnerId = null;
    state.turnNumber = 1;
    state.consecutiveScoutsThisTurn = 0;
    state.roundSummary = null;
    state.phase = 'FLIP_DECISION';
    state.lastAction = {
      type: 'ROUND_START',
      round: state.currentRound
    };

    const starter = state.players[state.startingPlayerIndex];
    addLog(
      state,
      'Round ' + state.currentRound + ' of ' + state.totalRounds + ' dealt! ' +
        starter.name + ' holds the Starting Player marker. Choose your hand orientation!',
      'round'
    );

    // Auto-lock bot hands during FLIP_DECISION
    state.players.forEach(function (p) {
      if (p.isBot) {
        const keepScore = scoreHandPotential(p.hand);
        const flipped = flipEntireHand(p.hand);
        const flipScore = scoreHandPotential(flipped);
        if (flipScore > keepScore) {
          p.hand = flipped;
          p.flippedAtStart = true;
        }
        p.hasLockedHand = true;
      }
    });

    checkAllHandsLocked(state);
  }

  function checkAllHandsLocked(state) {
    if (state.phase !== 'FLIP_DECISION') return;
    const allLocked = state.players.every(function (p) { return p.hasLockedHand; });
    if (allLocked) {
      state.phase = 'PLAYING';
      const starter = state.players[state.currentPlayerIndex];
      addLog(state, 'All hands locked! ' + starter.name + ' opens the stage.', 'turn');
    }
  }

  /**
   * Toggle or confirm initial hand orientation during FLIP_DECISION.
   * action: { type: 'PREVIEW_FLIP' } or { type: 'LOCK_HAND', flip?: boolean }
   */
  function applyFlipDecision(state, playerId, shouldFlip, lockNow) {
    if (state.phase !== 'FLIP_DECISION') {
      return { ok: false, error: 'Hand orientation phase is already finished.' };
    }
    const player = state.players.find(function (p) { return p.id === playerId; });
    if (!player) return { ok: false, error: 'Player not found.' };
    if (player.hasLockedHand) return { ok: false, error: 'Your hand is already locked.' };

    if (shouldFlip) {
      player.hand = flipEntireHand(player.hand);
      player.flippedAtStart = !player.flippedAtStart;
    }

    if (lockNow) {
      player.hasLockedHand = true;
      checkAllHandsLocked(state);
    }
    return { ok: true };
  }

  /**
   * Helper: get active cards currently on the table (may be empty array).
   */
  function getActiveCards(state) {
    return (state.activeSet && state.activeSet.cards) ? state.activeSet.cards : [];
  }

  /**
   * Apply a SHOW action for currentPlayer.
   * startIndex..endIndex inclusive in currentPlayer.hand.
   */
  function applyShow(state, playerId, startIndex, endIndex) {
    if (state.phase !== 'PLAYING') {
      return { ok: false, error: 'Not currently in the playing phase.' };
    }
    const player = state.players[state.currentPlayerIndex];
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'It is not your turn.' };
    }
    if (
      typeof startIndex !== 'number' ||
      typeof endIndex !== 'number' ||
      startIndex < 0 ||
      endIndex < startIndex ||
      endIndex >= player.hand.length
    ) {
      return { ok: false, error: 'Invalid card selection range.' };
    }

    const playedCards = player.hand.slice(startIndex, endIndex + 1);
    const combo = evaluateCombo(playedCards);
    if (!combo) {
      return { ok: false, error: 'Selected cards must form a matching Set or consecutive Run.' };
    }

    const currentActiveCards = getActiveCards(state);
    const activeCombo = currentActiveCards.length > 0 ? evaluateCombo(currentActiveCards) : null;

    if (!beatsActiveCombo(combo, activeCombo)) {
      return { ok: false, error: 'Your ' + combo.label + ' does not beat the active ' + (activeCombo ? activeCombo.label : 'set') + '.' };
    }

    // Capture any remaining cards from the previous active set
    const capturedCount = currentActiveCards.length;
    player.capturedCardsCount += capturedCount;

    // Remove played cards from hand (preserving order of remaining adjacent cards!)
    player.hand.splice(startIndex, endIndex - startIndex + 1);

    state.activeSet = {
      cards: playedCards,
      ownerId: player.id,
      ownerName: player.name,
      combo: combo
    };
    state.lastShowOwnerId = player.id;
    state.consecutiveScoutsThisTurn = 0;

    state.lastAction = {
      type: 'SHOW',
      playerId: player.id,
      playerName: player.name,
      cards: playedCards,
      combo: combo,
      capturedCount: capturedCount
    };

    const captureMsg = capturedCount > 0 ? ' and captured ' + capturedCount + ' card' + (capturedCount > 1 ? 's' : '') : '';
    addLog(state, player.name + ' showed ' + combo.label + captureMsg + '!', 'show');

    // Check Round End Condition 1: Empty Hand
    if (player.hand.length === 0) {
      finishRound(state, {
        reason: 'EMPTY_HAND',
        triggerPlayerId: player.id,
        exemptPlayerId: player.id
      });
      return { ok: true };
    }

    // Advance to next player
    advanceTurnAfterAction(state, 'SHOW');
    return { ok: true };
  }

  /**
   * Apply a SCOUT action for currentPlayer.
   * side: 'left' | 'right' (if activeSet has 1 card, both refer to index 0)
   * flip: boolean (whether to flip the scouted card before inserting)
   * insertIndex: 0..player.hand.length
   */
  function applyScout(state, playerId, side, flip, insertIndex) {
    if (state.phase !== 'PLAYING') {
      return { ok: false, error: 'Not currently in the playing phase.' };
    }
    const player = state.players[state.currentPlayerIndex];
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'It is not your turn.' };
    }

    const activeCards = getActiveCards(state);
    if (activeCards.length === 0) {
      return { ok: false, error: 'There are no cards on the stage to Scout.' };
    }

    if (state.isTwoPlayerDuel && player.scoutChips <= 0) {
      return { ok: false, error: 'You have 0 Scout chips remaining and cannot Scout!' };
    }

    if (side !== 'left' && side !== 'right') {
      return { ok: false, error: 'You can only Scout from the far left or far right end.' };
    }

    if (typeof insertIndex !== 'number' || insertIndex < 0 || insertIndex > player.hand.length) {
      return { ok: false, error: 'Invalid hand insertion slot.' };
    }

    const takeIdx = side === 'left' ? 0 : activeCards.length - 1;
    let takenCard = activeCards.splice(takeIdx, 1)[0];
    if (flip) {
      takenCard = flipCard(takenCard);
    }

    player.hand.splice(insertIndex, 0, takenCard);

    // Update activeSet combo metadata for remaining cards
    if (activeCards.length > 0) {
      state.activeSet.combo = evaluateCombo(activeCards);
    } else {
      state.activeSet = null;
    }

    const owner = state.players.find(function (p) { return p.id === state.lastShowOwnerId; });
    if (state.isTwoPlayerDuel) {
      // 2-player rule: spend 1 of your own Scout chips to the center supply
      player.scoutChips -= 1;
      state.consecutiveScoutsThisTurn += 1;
    } else {
      // 3-5 player rule: owner of active set receives +1 Scout chip from supply
      if (owner && owner.id !== player.id) {
        owner.scoutChips += 1;
      }
    }

    state.lastAction = {
      type: 'SCOUT',
      playerId: player.id,
      playerName: player.name,
      takenValue: takenCard.top,
      ownerId: owner ? owner.id : null,
      isTwoPlayerDuel: state.isTwoPlayerDuel
    };

    if (state.isTwoPlayerDuel) {
      addLog(
        state,
        player.name + ' spent 1 Scout chip to scout a card (' + player.scoutChips + ' chip' + (player.scoutChips === 1 ? '' : 's') + ' left) — takes another turn!',
        'scout'
      );
    } else {
      addLog(
        state,
        player.name + ' scouted an end card' + (owner ? ' (+1 VP chip to ' + owner.name + ')' : '') + '.',
        'scout'
      );
    }

    advanceTurnAfterAction(state, 'SCOUT');
    return { ok: true };
  }

  /**
   * Apply an atomic SCOUT & SHOW action (3-5 players only, once per round).
   * scoutParams: { side: 'left'|'right', flip: boolean, insertIndex: number }
   * showParams: { startIndex: number, endIndex: number } (indices in the NEW hand after insertion!)
   */
  function applyScoutAndShow(state, playerId, scoutParams, showParams) {
    if (state.phase !== 'PLAYING') {
      return { ok: false, error: 'Not currently in the playing phase.' };
    }
    if (state.isTwoPlayerDuel) {
      return { ok: false, error: 'Scout & Show is not used in 2-player games (Scouting already grants another turn).' };
    }
    const player = state.players[state.currentPlayerIndex];
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'It is not your turn.' };
    }
    if (!player.hasScoutAndShow) {
      return { ok: false, error: 'You have already used your Scout & Show token this round.' };
    }

    const activeCards = getActiveCards(state);
    if (activeCards.length === 0) {
      return { ok: false, error: 'There are no cards on the stage to Scout.' };
    }
    if (!scoutParams || (scoutParams.side !== 'left' && scoutParams.side !== 'right')) {
      return { ok: false, error: 'Choose either the left or right end card to Scout.' };
    }
    if (
      typeof scoutParams.insertIndex !== 'number' ||
      scoutParams.insertIndex < 0 ||
      scoutParams.insertIndex > player.hand.length
    ) {
      return { ok: false, error: 'Invalid insertion position.' };
    }

    // Simulate the scout + show first so we never mutate state if the Show half is illegal!
    const simActive = activeCards.slice();
    const takeIdx = scoutParams.side === 'left' ? 0 : simActive.length - 1;
    let takenCard = simActive.splice(takeIdx, 1)[0];
    if (scoutParams.flip) {
      takenCard = flipCard(takenCard);
    }

    const simHand = player.hand.slice();
    simHand.splice(scoutParams.insertIndex, 0, takenCard);

    if (
      !showParams ||
      typeof showParams.startIndex !== 'number' ||
      typeof showParams.endIndex !== 'number' ||
      showParams.startIndex < 0 ||
      showParams.endIndex < showParams.startIndex ||
      showParams.endIndex >= simHand.length
    ) {
      return { ok: false, error: 'Invalid card selection for the Show step.' };
    }

    const playedCards = simHand.slice(showParams.startIndex, showParams.endIndex + 1);
    const combo = evaluateCombo(playedCards);
    if (!combo) {
      return { ok: false, error: 'Selected Show cards must form a Set or Run.' };
    }

    const remainingActiveCombo = simActive.length > 0 ? evaluateCombo(simActive) : null;
    if (!beatsActiveCombo(combo, remainingActiveCombo)) {
      return {
        ok: false,
        error: 'After scouting, your ' + combo.label + ' does not beat the remaining ' +
          (remainingActiveCombo ? remainingActiveCombo.label : 'set') + '.'
      };
    }

    // Commit both steps atomically!
    const prevOwner = state.players.find(function (p) { return p.id === state.lastShowOwnerId; });
    if (prevOwner && prevOwner.id !== player.id) {
      prevOwner.scoutChips += 1;
    }

    const capturedCount = simActive.length;
    player.capturedCardsCount += capturedCount;

    simHand.splice(showParams.startIndex, showParams.endIndex - showParams.startIndex + 1);
    player.hand = simHand;
    player.hasScoutAndShow = false;

    state.activeSet = {
      cards: playedCards,
      ownerId: player.id,
      ownerName: player.name,
      combo: combo
    };
    state.lastShowOwnerId = player.id;

    state.lastAction = {
      type: 'SCOUT_AND_SHOW',
      playerId: player.id,
      playerName: player.name,
      cards: playedCards,
      combo: combo,
      capturedCount: capturedCount
    };

    addLog(
      state,
      '✨ ' + player.name + ' used SCOUT & SHOW' +
        (prevOwner ? ' (+1 chip to ' + prevOwner.name + ')' : '') +
        ' and played ' + combo.label +
        (capturedCount > 0 ? ' (captured ' + capturedCount + ')' : '') + '!',
      'special'
    );

    if (player.hand.length === 0) {
      finishRound(state, {
        reason: 'EMPTY_HAND',
        triggerPlayerId: player.id,
        exemptPlayerId: player.id
      });
      return { ok: true };
    }

    advanceTurnAfterAction(state, 'SCOUT_AND_SHOW');
    return { ok: true };
  }

  /**
   * Advance turn and check Round End Condition 2 (unbeaten set / 2P out of options).
   */
  function advanceTurnAfterAction(state, actionType) {
    if (state.isTwoPlayerDuel) {
      if (actionType === 'SCOUT') {
        // In 2-player SCOUT, scouting keeps your turn!
        // Check if player now has 0 Scout chips AND 0 legal Show moves:
        checkTwoPlayerStuckCondition(state);
        return;
      }
      // After SHOW in 2-player, pass turn to opponent
      state.currentPlayerIndex = (state.currentPlayerIndex + 1) % state.playerCount;
      state.turnNumber += 1;
      checkTwoPlayerStuckCondition(state);
      return;
    }

    // 3-5 players: always rotate clockwise
    state.currentPlayerIndex = (state.currentPlayerIndex + 1) % state.playerCount;
    state.turnNumber += 1;

    const nextPlayer = state.players[state.currentPlayerIndex];
    // Condition 2 (3-5P): Everyone else scouted and turn returned to the player who played the last Show!
    if (state.lastShowOwnerId && nextPlayer.id === state.lastShowOwnerId) {
      finishRound(state, {
        reason: 'UNBEATEN_SET',
        triggerPlayerId: nextPlayer.id,
        exemptPlayerId: nextPlayer.id
      });
    }
  }

  function checkTwoPlayerStuckCondition(state) {
    if (!state.isTwoPlayerDuel || state.phase !== 'PLAYING') return;
    const current = state.players[state.currentPlayerIndex];
    const activeCards = getActiveCards(state);
    const canScout = activeCards.length > 0 && current.scoutChips > 0;
    if (canScout) return;

    const legalShows = findLegalShows(current.hand, activeCards);
    if (legalShows.length === 0) {
      // Current player cannot Show and has 0 Scout chips -> Round ends immediately!
      // The active set owner (opponent) is exempt from the remaining hand penalty.
      finishRound(state, {
        reason: 'OPPONENT_STUCK_2P',
        triggerPlayerId: state.lastShowOwnerId,
        stuckPlayerId: current.id,
        exemptPlayerId: state.lastShowOwnerId
      });
    }
  }

  function finishRound(state, info) {
    state.phase = (state.currentRound >= state.totalRounds) ? 'GAME_OVER' : 'ROUND_END';

    const breakdown = state.players.map(function (p) {
      const isExempt = (p.id === info.exemptPlayerId);
      const capturedPts = p.capturedCardsCount;
      const chipPts = p.scoutChips;
      const handLeft = p.hand.length;
      const penalty = isExempt ? 0 : -handLeft;
      const roundPoints = capturedPts + chipPts + penalty;

      p.totalScore += roundPoints;
      const entry = {
        round: state.currentRound,
        playerId: p.id,
        playerName: p.name,
        capturedPts: capturedPts,
        chipPts: chipPts,
        handLeft: handLeft,
        isExempt: isExempt,
        penalty: penalty,
        roundPoints: roundPoints,
        totalScore: p.totalScore
      };
      p.roundHistory.push(entry);
      return entry;
    });

    const triggerPlayer = state.players.find(function (p) { return p.id === info.triggerPlayerId; });
    let headline = '';
    if (info.reason === 'EMPTY_HAND') {
      headline = (triggerPlayer ? triggerPlayer.name : 'Player') + ' cleared their entire hand!';
    } else if (info.reason === 'UNBEATEN_SET') {
      headline = 'No one could beat ' + (triggerPlayer ? triggerPlayer.name : 'the active') + '’s set! (' +
        (triggerPlayer ? triggerPlayer.name : 'Owner') + ' takes 0 hand penalty)';
    } else if (info.reason === 'OPPONENT_STUCK_2P') {
      const stuckPlayer = state.players.find(function (p) { return p.id === info.stuckPlayerId; });
      headline = (stuckPlayer ? stuckPlayer.name : 'Opponent') + ' is out of Scout chips and cannot beat ' +
        (triggerPlayer ? triggerPlayer.name : 'the active') + '’s set!';
    }

    state.roundSummary = {
      round: state.currentRound,
      reason: info.reason,
      headline: headline,
      exemptPlayerId: info.exemptPlayerId,
      breakdown: breakdown
    };

    addLog(state, '🏁 Round ' + state.currentRound + ' ended: ' + headline, 'round');

    if (state.phase === 'GAME_OVER') {
      let maxScore = -Infinity;
      state.players.forEach(function (p) {
        if (p.totalScore > maxScore) maxScore = p.totalScore;
      });
      state.winnerIds = state.players
        .filter(function (p) { return p.totalScore === maxScore; })
        .map(function (p) { return p.id; });
      const winnerNames = state.players
        .filter(function (p) { return state.winnerIds.indexOf(p.id) !== -1; })
        .map(function (p) { return p.name; })
        .join(' & ');
      addLog(state, '🏆 Final Curtain! ' + winnerNames + ' won the show with ' + maxScore + ' points!', 'win');
    }
  }

  /**
   * Choose and execute an intelligent move for an AI Bot on its turn.
   */
  function computeBotAction(state) {
    if (state.phase !== 'PLAYING') return null;
    const bot = state.players[state.currentPlayerIndex];
    if (!bot || !bot.isBot) return null;

    const activeCards = getActiveCards(state);
    const legalShows = findLegalShows(bot.hand, activeCards);

    // 1. If a single Show empties the bot's hand, play it immediately!
    for (let i = 0; i < legalShows.length; i++) {
      if (legalShows[i].combo.length === bot.hand.length) {
        return {
          type: 'SHOW',
          startIndex: legalShows[i].startIndex,
          endIndex: legalShows[i].endIndex
        };
      }
    }

    // 2. Evaluate best Show (prefer playing multi-card combos or leaving a well-connected hand)
    if (legalShows.length > 0) {
      let bestMove = null;
      let bestValue = -Infinity;

      legalShows.forEach(function (m) {
        const remaining = bot.hand.slice(0, m.startIndex).concat(bot.hand.slice(m.endIndex + 1));
        const remPotential = scoreHandPotential(remaining);
        // Prefer shedding more cards, plus keeping remaining hand synergistic
        const val = m.combo.length * 14 + (m.combo.type === 'set' ? 3 : 1) + m.combo.high * 0.4 + remPotential * 0.35;
        if (val > bestValue) {
          bestValue = val;
          bestMove = m;
        }
      });

      // Play Show if opening the table, or shedding >= 2 cards, or active set has >= 2 cards to capture, or low hand size
      const shouldShow =
        activeCards.length === 0 ||
        bestMove.combo.length >= 2 ||
        activeCards.length >= 2 ||
        bot.hand.length <= 4 ||
        (state.isTwoPlayerDuel && bot.scoutChips <= 1);

      if (shouldShow) {
        return {
          type: 'SHOW',
          startIndex: bestMove.startIndex,
          endIndex: bestMove.endIndex
        };
      }
    }

    // 3. Try Scout & Show if available (3-5 players) and bot couldn't make a strong Show
    if (!state.isTwoPlayerDuel && bot.hasScoutAndShow && activeCards.length > 0 && bot.hand.length <= 7) {
      const sides = activeCards.length === 1 ? ['left'] : ['left', 'right'];
      let bestSS = null;
      let bestSSScore = -Infinity;

      sides.forEach(function (side) {
        [false, true].forEach(function (flip) {
          const simActive = activeCards.slice();
          const idx = side === 'left' ? 0 : simActive.length - 1;
          let card = simActive.splice(idx, 1)[0];
          if (flip) card = flipCard(card);

          for (let ins = 0; ins <= bot.hand.length; ins++) {
            const simHand = bot.hand.slice();
            simHand.splice(ins, 0, card);
            const shows = findLegalShows(simHand, simActive);
            shows.forEach(function (sh) {
              if (sh.combo.length >= 2 || sh.combo.length === simHand.length) {
                const sc = sh.combo.length * 20 + (sh.combo.length === simHand.length ? 500 : 0);
                if (sc > bestSSScore) {
                  bestSSScore = sc;
                  bestSS = {
                    type: 'SCOUT_AND_SHOW',
                    scoutParams: { side: side, flip: flip, insertIndex: ins },
                    showParams: { startIndex: sh.startIndex, endIndex: sh.endIndex }
                  };
                }
              }
            });
          }
        });
      });

      if (bestSS) return bestSS;
    }

    // 4. If legal Show exists (even a 1-card Show) and we cannot Scout (e.g. 2P with 0 chips), must Show!
    const canScout = activeCards.length > 0 && (!state.isTwoPlayerDuel || bot.scoutChips > 0);
    if (!canScout && legalShows.length > 0) {
      return {
        type: 'SHOW',
        startIndex: legalShows[0].startIndex,
        endIndex: legalShows[0].endIndex
      };
    }

    // 5. Otherwise Scout the best card & insertion slot to maximize hand potential
    if (canScout) {
      const sides = activeCards.length === 1 ? ['left'] : ['left', 'right'];
      let bestScout = { side: 'left', flip: false, insertIndex: 0 };
      let bestPotential = -Infinity;

      sides.forEach(function (side) {
        [false, true].forEach(function (flip) {
          let card = activeCards[side === 'left' ? 0 : activeCards.length - 1];
          if (flip) card = flipCard(card);
          for (let ins = 0; ins <= bot.hand.length; ins++) {
            const simHand = bot.hand.slice();
            simHand.splice(ins, 0, card);
            const pot = scoreHandPotential(simHand);
            if (pot > bestPotential) {
              bestPotential = pot;
              bestScout = { side: side, flip: flip, insertIndex: ins };
            }
          }
        });
      });

      return {
        type: 'SCOUT',
        side: bestScout.side,
        flip: bestScout.flip,
        insertIndex: bestScout.insertIndex
      };
    }

    return null;
  }

  /**
   * Convert Firebase RTDB sparse objects / undefined fields back into valid JS arrays.
   */
  function toArray(val) {
    if (!val) return [];
    if (Array.isArray(val)) return val.filter(function (x) { return x !== undefined && x !== null; });
    if (typeof val === 'object') {
      return Object.keys(val)
        .sort(function (a, b) { return Number(a) - Number(b); })
        .map(function (k) { return val[k]; })
        .filter(function (x) { return x !== undefined && x !== null; });
    }
    return [];
  }

  /**
   * Reconstructs a full valid gameState from a Firebase Realtime Database snapshot
   * (where empty arrays like `hand: []` or `twoPlayerReserveDeck: []` are stripped by Firebase).
   */
  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const players = toArray(raw.players).map(function (p, idx) {
      return {
        id: p.id,
        name: p.name || ('Player ' + (idx + 1)),
        avatar: p.avatar || '🎪',
        isBot: !!p.isBot,
        seatIndex: typeof p.seatIndex === 'number' ? p.seatIndex : idx,
        totalScore: typeof p.totalScore === 'number' ? p.totalScore : 0,
        roundHistory: toArray(p.roundHistory),
        hand: toArray(p.hand),
        hasLockedHand: !!p.hasLockedHand,
        flippedAtStart: !!p.flippedAtStart,
        capturedCardsCount: typeof p.capturedCardsCount === 'number' ? p.capturedCardsCount : 0,
        scoutChips: typeof p.scoutChips === 'number' ? p.scoutChips : 0,
        hasScoutAndShow: !!p.hasScoutAndShow
      };
    });

    let activeSet = null;
    if (raw.activeSet && toArray(raw.activeSet.cards).length > 0) {
      const aCards = toArray(raw.activeSet.cards);
      activeSet = {
        cards: aCards,
        ownerId: raw.activeSet.ownerId || null,
        ownerName: raw.activeSet.ownerName || '',
        combo: evaluateCombo(aCards)
      };
    }

    let roundSummary = null;
    if (raw.roundSummary) {
      roundSummary = {
        round: raw.roundSummary.round,
        reason: raw.roundSummary.reason,
        headline: raw.roundSummary.headline || '',
        exemptPlayerId: raw.roundSummary.exemptPlayerId || null,
        breakdown: toArray(raw.roundSummary.breakdown)
      };
    }

    let lastAction = null;
    if (raw.lastAction) {
      lastAction = Object.assign({}, raw.lastAction);
      if (lastAction.cards) lastAction.cards = toArray(lastAction.cards);
      if (lastAction.combo && lastAction.combo.values) {
        lastAction.combo = Object.assign({}, lastAction.combo, {
          values: toArray(lastAction.combo.values)
        });
      }
    }

    return {
      playerCount: typeof raw.playerCount === 'number' ? raw.playerCount : players.length,
      isTwoPlayerDuel: !!raw.isTwoPlayerDuel,
      totalRounds: typeof raw.totalRounds === 'number' ? raw.totalRounds : players.length,
      currentRound: typeof raw.currentRound === 'number' ? raw.currentRound : 1,
      phase: raw.phase || 'FLIP_DECISION',
      players: players,
      startingPlayerIndex: typeof raw.startingPlayerIndex === 'number' ? raw.startingPlayerIndex : 0,
      currentPlayerIndex: typeof raw.currentPlayerIndex === 'number' ? raw.currentPlayerIndex : 0,
      activeSet: activeSet,
      lastShowOwnerId: raw.lastShowOwnerId || null,
      twoPlayerReserveDeck: toArray(raw.twoPlayerReserveDeck),
      turnNumber: typeof raw.turnNumber === 'number' ? raw.turnNumber : 1,
      consecutiveScoutsThisTurn: typeof raw.consecutiveScoutsThisTurn === 'number' ? raw.consecutiveScoutsThisTurn : 0,
      lastAction: lastAction,
      actionLog: toArray(raw.actionLog),
      roundSummary: roundSummary,
      winnerIds: toArray(raw.winnerIds)
    };
  }

  /**
   * Build a sanitized view of gameState for a specific playerId so opponents' hands stay secret in the UI.
   */
  function createPlayerView(rawState, viewerId) {
    const state = normalizeState(rawState);
    if (!state) return null;
    const activeCards = getActiveCards(state);
    return {
      playerCount: state.playerCount,
      isTwoPlayerDuel: state.isTwoPlayerDuel,
      totalRounds: state.totalRounds,
      currentRound: state.currentRound,
      phase: state.phase,
      startingPlayerIndex: state.startingPlayerIndex,
      currentPlayerIndex: state.currentPlayerIndex,
      activeSet: state.activeSet,
      lastShowOwnerId: state.lastShowOwnerId,
      reserveDeckCount: state.twoPlayerReserveDeck ? state.twoPlayerReserveDeck.length : 0,
      turnNumber: state.turnNumber,
      consecutiveScoutsThisTurn: state.consecutiveScoutsThisTurn,
      lastAction: state.lastAction,
      actionLog: state.actionLog,
      roundSummary: state.roundSummary,
      winnerIds: state.winnerIds,
      players: state.players.map(function (p) {
        const isSelf = (p.id === viewerId) || state.phase === 'ROUND_END' || state.phase === 'GAME_OVER';
        return {
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          isBot: p.isBot,
          seatIndex: p.seatIndex,
          totalScore: p.totalScore,
          roundHistory: p.roundHistory,
          handCount: p.hand.length,
          hand: isSelf ? p.hand : null,
          hasLockedHand: p.hasLockedHand,
          flippedAtStart: p.flippedAtStart,
          capturedCardsCount: p.capturedCardsCount,
          scoutChips: p.scoutChips,
          hasScoutAndShow: p.hasScoutAndShow,
          legalShowCount: (p.id === viewerId && state.phase === 'PLAYING')
            ? findLegalShows(p.hand, activeCards).length
            : null
        };
      })
    };
  }

  global.ScoutEngine = {
    buildDeckForPlayerCount: buildDeckForPlayerCount,
    flipCard: flipCard,
    flipEntireHand: flipEntireHand,
    evaluateCombo: evaluateCombo,
    beatsActiveCombo: beatsActiveCombo,
    findLegalShows: findLegalShows,
    createGame: createGame,
    startNextRound: startNextRound,
    applyFlipDecision: applyFlipDecision,
    applyShow: applyShow,
    applyScout: applyScout,
    applyScoutAndShow: applyScoutAndShow,
    computeBotAction: computeBotAction,
    toArray: toArray,
    normalizeState: normalizeState,
    createPlayerView: createPlayerView
  };
})(typeof window !== 'undefined' ? window : globalThis);
