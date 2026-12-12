/**
 * SCOUT Online - Synthesized Web Audio Sound Effects (zero external asset files)
 */
(function (global) {
  'use strict';

  let ctx = null;
  let muted = false;

  function getCtx() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (AudioCtx) {
        try { ctx = new AudioCtx(); } catch (e) { ctx = null; }
      }
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
    }
    return ctx;
  }

  function tone(freq, duration, type, volume, delay, slideTo) {
    const c = getCtx();
    if (!c) return;
    const start = c.currentTime + (delay || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || 'triangle';
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
    }
    gain.gain.setValueAtTime(volume || 0.12, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  const ScoutSound = {
    isMuted: function () { return muted; },
    toggleMute: function () {
      muted = !muted;
      return muted;
    },
    click: function () {
      tone(520, 0.045, 'sine', 0.08, 0, 640);
    },
    flip: function () {
      tone(340, 0.08, 'triangle', 0.11, 0, 580);
    },
    show: function (cardCount) {
      const n = Math.min(cardCount || 1, 5);
      for (let i = 0; i < n; i++) {
        tone(392 * Math.pow(1.122, i), 0.13, 'triangle', 0.14, i * 0.055);
      }
    },
    scout: function () {
      tone(587, 0.09, 'sine', 0.12, 0, 440);
      tone(880, 0.11, 'sine', 0.09, 0.08);
    },
    special: function () {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, idx) {
        tone(f, 0.16, 'triangle', 0.14, idx * 0.06);
      });
    },
    yourTurn: function () {
      tone(659.25, 0.1, 'sine', 0.1, 0);
      tone(880, 0.16, 'sine', 0.12, 0.09);
    },
    roundEnd: function () {
      [440, 554.37, 659.25, 880].forEach(function (f, idx) {
        tone(f, 0.22, 'triangle', 0.14, idx * 0.08);
      });
    },
    error: function () {
      tone(220, 0.12, 'sawtooth', 0.09, 0, 170);
    }
  };

  global.ScoutSound = ScoutSound;
})(typeof window !== 'undefined' ? window : globalThis);
