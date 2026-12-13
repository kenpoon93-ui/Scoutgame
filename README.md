# 🎪 SCOUT Online — Multiplayer Circus Card Game (2–5 Players)

Pure frontend online multiplayer version of **SCOUT** (compatible with **GitHub Pages**), powered by **Firebase Realtime Database** for instant cross-device room sync, anti-disconnect auto-reconnect, and full official rules for **2, 3, 4, and 5 players**.

## ✨ Multiplayer & Anti-Disconnect Features
- **Firebase Realtime Database (`rooms/{roomCode}`):** Instant real-time sync across mobile phones, tablets, and desktops via `onValue` and atomic `runTransaction` updates.
- **Mobile-Friendly Room Codes:** Automatic `.trim().toUpperCase()` handling prevents mobile keyboard trailing-space or lowercase issues, showing `"No room found"` only when a room truly does not exist.
- **Anti-Disconnect & Auto-Reconnect (`localStorage`):** Switching to WhatsApp to send the room code, locking your phone screen, or refreshing the page will **never** kick players or delete the room — reopening or refreshing automatically puts you right back in your seat.

## 🃏 Official SCOUT Rules Included (2–5 Players)
- **No Reordering Hand:** Flip your entire hand 180° once at the start of each round, then lock it in.
- **Show / Scout / Scout & Show:**
  - **Show:** Play adjacent cards forming a **Matching Set** or **Consecutive Run** (ascending or descending). Sets beat Runs of equal length; more cards always beat fewer cards.
  - **Scout:** Take the far-left or far-right end card from the Active Set, optionally flip it, and drop it into any `+` gap in your hand.
  - **Scout & Show (3–5 Players):** Once per round, stage a Scout into your hand and immediately Show on the same turn.
- **2-Player Official Duel Mode:** 44 cards (no `9/10`), 11 cards each in Round 1 + remaining 22 cards dealt in Round 2, **3 Scout Chips per round** (spending 1 chip to Scout keeps your turn; unspent chips score `+1` pt).
