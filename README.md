# 🎪 SCOUT Online — Serverless P2P Multiplayer (2–5 Players)

An online multiplayer web version of **SCOUT** featuring peer-to-peer rooms (via **PeerJS WebRTC**), hidden-hand privacy, AI bots, and full official rules for **2, 3, 4, and 5 players** (including the official **2-Player Duel** rules).

## 🚀 How to Play Right Now

### 1. Local / Multi-Tab Preview
- Double-click **`index.html`** directly in your browser (or run **`start-local-server.bat`** to open `http://localhost:8080`).
- Click **Create P2P Room** to get a 5-character Room Code (or add AI Bots to practice right away).
- Open a second browser tab, paste the Room Code (or click the copied **Invite Link**), and join!

### 2. Play With Remote Friends Over the Internet (Zero Backend Needed!)
Because networking runs peer-to-peer over WebRTC (`PeerJS`), you don't need any backend server:
- **Instant Free Static Hosting (Recommended):** Drag and drop this `scout-online` folder onto **[Netlify Drop](https://app.netlify.com/drop)**, **Cloudflare Pages**, or **GitHub Pages**.
- Click **Create P2P Room**, then click **🔗 Copy Invite Link** and send it to your friends!
- *(Even without hosting, if you send friends a `.zip` of this folder and they open `index.html` while online, entering your 5-character Room Code connects directly to your room!)*

## 🃏 Included Official SCOUT Rules
- **No Reordering Hand:** Flip your entire hand 180° once at the start of each round, then lock it in.
- **Show / Scout / Scout & Show:**
  - **Show:** Play adjacent cards forming a **Matching Set** or **Consecutive Run** (ascending or descending). Sets beat Runs of equal length; more cards always beat fewer cards.
  - **Scout:** Take the far-left or far-right end card from the Active Set, optionally flip it, and drop it into any `+` gap in your hand.
  - **Scout & Show (3–5 Players):** Once per round, stage a Scout into your hand and immediately Show on the same turn.
- **Scaling for 2–5 Players:**
  - **2 Players (Official Duel Variant):** 44 cards (no `9/10`), 11 cards each in Round 1 + remaining 22 cards dealt in Round 2, **3 Scout Chips per round** (spending 1 chip to Scout grants **another consecutive turn**; unspent chips score +1 pt each).
  - **3 Players:** 36 cards (all `10`s removed), 12 cards each, 3 rounds.
  - **4 Players:** 44 cards (`9/10` removed), 11 cards each, 4 rounds.
  - **5 Players:** Full 45-card deck, 9 cards each, 5 rounds.
