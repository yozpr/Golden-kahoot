// Synthesized Web Audio API sound effects & lobby music for GOLDEN-Kahoot
window.GoldenSound = (() => {
  let ctx = null;
  let muted = false;
  let lobbyInterval = null;

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration = 0.14, type = 'triangle', gainVal = 0.12, delay = 0) {
    const audio = ensureCtx();
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function startLobbyMusic() {
    stopLobbyMusic();
    if (muted) return;
    const notes = [261.63, 329.63, 392.0, 523.25, 392.0, 329.63, 293.66, 392.0];
    let step = 0;
    lobbyInterval = setInterval(() => {
      if (muted) return;
      playTone(notes[step % notes.length], 0.22, 'sine', 0.06);
      step += 1;
    }, 320);
  }

  function stopLobbyMusic() {
    if (lobbyInterval) {
      clearInterval(lobbyInterval);
      lobbyInterval = null;
    }
  }

  return {
    isMuted: () => muted,
    toggleMute: () => {
      muted = !muted;
      if (muted) stopLobbyMusic();
      return muted;
    },
    playJoin: () => {
      playTone(523.25, 0.1, 'triangle', 0.12, 0);
      playTone(659.25, 0.14, 'triangle', 0.12, 0.08);
    },
    playTick: () => playTone(880, 0.06, 'sine', 0.07),
    playCorrect: () => {
      playTone(523.25, 0.12, 'triangle', 0.14, 0);
      playTone(659.25, 0.12, 'triangle', 0.14, 0.1);
      playTone(783.99, 0.22, 'triangle', 0.15, 0.2);
    },
    playWrong: () => {
      playTone(220, 0.18, 'sawtooth', 0.09, 0);
      playTone(174.61, 0.28, 'sawtooth', 0.09, 0.15);
    },
    playPodium: () => {
      [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => {
        playTone(n, 0.25, 'triangle', 0.14, i * 0.13);
      });
    },
    startLobbyMusic,
    stopLobbyMusic,
  };
})();
