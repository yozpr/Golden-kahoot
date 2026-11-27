'use strict';

const crypto = require('node:crypto');

const FRIENDLY_ADJECTIVES = [
  'Golden', 'Swift', 'Cosmic', 'Clever', 'Brave', 'Lucky', 'Solar', 'Turbo', 'Mighty', 'Pixel',
];
const FRIENDLY_NOUNS = [
  'Falcon', 'Panda', 'Tiger', 'Phoenix', 'Wizard', 'Ninja', 'Fox', 'Lion', 'Dolphin', 'Dragon',
];
const TEAMS = ['Equipa Ouro', 'Equipa Roxa', 'Equipa Azul', 'Equipa Verde'];

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Kahoot-style speed + streak score calculation.
 * @param {{ correct: boolean, basePoints: number, responseTimeMs: number, timeLimitMs: number, streak: number }} params
 * @returns {number}
 */
function calculateScore({ correct, basePoints, responseTimeMs, timeLimitMs, streak }) {
  if (!correct || basePoints <= 0) return 0;
  const clampedTime = Math.max(0, Math.min(responseTimeMs, timeLimitMs));
  const ratio = clampedTime / Math.max(1, timeLimitMs);
  const speedPoints = Math.round((1 - ratio / 2) * basePoints);
  const streakBonus = streak > 1 ? Math.min(500, (streak - 1) * 100) : 0;
  return speedPoints + streakBonus;
}

class GameManager {
  constructor(store, options = {}) {
    this.store = store;
    this.introDurationMs = options.introDurationMs ?? 2500;
    this.games = new Map(); // pin -> game
    this.socketToRole = new Map(); // wsClient -> { pin, role, playerId }
  }

  generatePin() {
    for (let i = 0; i < 50; i++) {
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      if (!this.games.has(pin)) return pin;
    }
    throw new Error('Não foi possível gerar um PIN disponível.');
  }

  generateFriendlyName(existingNicknames) {
    for (let i = 0; i < 50; i++) {
      const adj = FRIENDLY_ADJECTIVES[Math.floor(Math.random() * FRIENDLY_ADJECTIVES.length)];
      const noun = FRIENDLY_NOUNS[Math.floor(Math.random() * FRIENDLY_NOUNS.length)];
      const num = Math.floor(10 + Math.random() * 90);
      const candidate = `${adj}${noun}${num}`;
      if (!existingNicknames.has(candidate.toLowerCase())) return candidate;
    }
    return `Player${Math.floor(1000 + Math.random() * 9000)}`;
  }

  createGame(kahootId, gameOptions = {}) {
    const kahoot = this.store.getKahoot(kahootId);
    if (!kahoot) {
      throw new Error('Kahoot não encontrado.');
    }

    const pin = this.generatePin();
    const hostToken = crypto.randomUUID();
    const options = {
      friendlyNames: Boolean(gameOptions.friendlyNames),
      randomizeQuestions: Boolean(gameOptions.randomizeQuestions),
      randomizeAnswers: Boolean(gameOptions.randomizeAnswers),
      teamMode: Boolean(gameOptions.teamMode),
    };

    let questions = structuredClone(kahoot.questions);
    if (options.randomizeQuestions) {
      questions = shuffleArray(questions);
    }
    if (options.randomizeAnswers) {
      questions = questions.map((q) => {
        if (q.type === 'quiz' && Array.isArray(q.options)) {
          q.options = shuffleArray(q.options);
        }
        return q;
      });
    }

    const game = {
      id: `game-${crypto.randomUUID().slice(0, 8)}`,
      pin,
      hostToken,
      kahootId: kahoot.id,
      kahootTitle: kahoot.title,
      options,
      questions,
      phase: 'lobby', // lobby | question_intro | question | question_results | scoreboard | podium
      locked: false,
      currentQuestionIndex: -1,
      questionStartedAt: 0,
      questionTimer: null,
      introTimer: null,
      hostSocket: null,
      players: new Map(), // playerId -> playerObj
      questionStats: [], // per-question summary for report
      reportId: null,
      createdAt: new Date().toISOString(),
    };

    this.games.set(pin, game);
    return {
      pin,
      hostToken,
      gameId: game.id,
      kahootTitle: game.kahootTitle,
      questionCount: game.questions.length,
      options: game.options,
    };
  }

  getGameInfo(pin) {
    const game = this.games.get(String(pin).trim());
    if (!game) return null;
    return {
      pin: game.pin,
      kahootTitle: game.kahootTitle,
      phase: game.phase,
      locked: game.locked,
      playerCount: game.players.size,
      options: game.options,
      questionCount: game.questions.length,
    };
  }

  authenticateHost(pin, hostToken, wsClient) {
    const game = this.games.get(String(pin));
    if (!game) {
      wsClient.sendJson({ type: 'error', message: 'Jogo não encontrado.' });
      return false;
    }
    if (game.hostToken !== hostToken) {
      wsClient.sendJson({ type: 'error', message: 'Token de anfitrião inválido.' });
      return false;
    }
    game.hostSocket = wsClient;
    this.socketToRole.set(wsClient, { pin: game.pin, role: 'host' });
    wsClient.sendJson({
      type: 'host:state',
      state: this._buildHostState(game),
    });
    return true;
  }

  joinPlayer({ pin, nickname, avatar, playerId, wsClient }) {
    const cleanPin = String(pin || '').trim();
    const game = this.games.get(cleanPin);
    if (!game) {
      return { ok: false, error: 'PIN de jogo inválido ou expirado.' };
    }

    // Reconnect existing player
    if (playerId && game.players.has(playerId)) {
      const existing = game.players.get(playerId);
      existing.ws = wsClient;
      existing.connected = true;
      this.socketToRole.set(wsClient, { pin: game.pin, role: 'player', playerId: existing.id });
      wsClient.sendJson({
        type: 'player:joined',
        player: this._publicPlayer(existing),
        game: {
          pin: game.pin,
          kahootTitle: game.kahootTitle,
          phase: game.phase,
          options: game.options,
        },
        state: this._buildPlayerState(game, existing),
      });
      this._broadcastHost(game, {
        type: 'host:players',
        players: this._listPublicPlayers(game),
      });
      return { ok: true, player: existing };
    }

    if (game.locked) {
      return { ok: false, error: 'Este jogo está bloqueado pelo anfitrião.' };
    }
    if (game.phase === 'podium') {
      return { ok: false, error: 'Este jogo já terminou.' };
    }

    const existingNames = new Set(
      Array.from(game.players.values()).map((p) => p.nickname.toLowerCase())
    );

    let finalName;
    if (game.options.friendlyNames && !nickname) {
      finalName = this.generateFriendlyName(existingNames);
    } else if (game.options.friendlyNames && nickname === '__auto__') {
      finalName = this.generateFriendlyName(existingNames);
    } else {
      finalName = String(nickname || '').trim().slice(0, 20);
      if (!finalName) {
        return { ok: false, error: 'Por favor, escreve um nome (nickname).' };
      }
      if (existingNames.has(finalName.toLowerCase())) {
        return { ok: false, error: 'Esse nickname já está em uso neste jogo.' };
      }
    }

    const id = playerId || `p-${crypto.randomUUID().slice(0, 8)}`;
    const team = game.options.teamMode
      ? TEAMS[game.players.size % TEAMS.length]
      : null;

    const cleanAvatar = String(avatar || '🦊').trim().slice(0, 8) || '🦊';

    const player = {
      id,
      nickname: finalName,
      avatar: cleanAvatar,
      team,
      score: 0,
      streak: 0,
      bestStreak: 0,
      correctCount: 0,
      answeredCount: 0,
      lastAnswer: null,
      ws: wsClient,
      connected: true,
      joinedAt: Date.now(),
    };

    game.players.set(id, player);
    this.socketToRole.set(wsClient, { pin: game.pin, role: 'player', playerId: id });

    wsClient.sendJson({
      type: 'player:joined',
      player: this._publicPlayer(player),
      game: {
        pin: game.pin,
        kahootTitle: game.kahootTitle,
        phase: game.phase,
        options: game.options,
      },
      state: this._buildPlayerState(game, player),
    });

    this._broadcastHost(game, {
      type: 'host:players',
      players: this._listPublicPlayers(game),
    });

    return { ok: true, player };
  }

  handleMessage(wsClient, rawMsg) {
    let msg;
    try {
      msg = typeof rawMsg === 'string' ? JSON.parse(rawMsg) : JSON.parse(rawMsg.toString('utf8'));
    } catch {
      wsClient.sendJson({ type: 'error', message: 'Mensagem JSON inválida.' });
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'host:auth') {
      this.authenticateHost(msg.pin, msg.hostToken, wsClient);
      return;
    }

    if (msg.type === 'player:join') {
      const res = this.joinPlayer({
        pin: msg.pin,
        nickname: msg.nickname,
        avatar: msg.avatar,
        playerId: msg.playerId,
        wsClient,
      });
      if (!res.ok) {
        wsClient.sendJson({ type: 'player:join_error', message: res.error });
      }
      return;
    }

    const roleInfo = this.socketToRole.get(wsClient);
    if (!roleInfo) {
      wsClient.sendJson({ type: 'error', message: 'Sessão não autenticada.' });
      return;
    }
    const game = this.games.get(roleInfo.pin);
    if (!game) {
      wsClient.sendJson({ type: 'error', message: 'Jogo já não existe.' });
      return;
    }

    if (roleInfo.role === 'host') {
      this._handleHostAction(game, msg);
    } else if (roleInfo.role === 'player') {
      this._handlePlayerAction(game, roleInfo.playerId, msg);
    }
  }

  handleDisconnect(wsClient) {
    const roleInfo = this.socketToRole.get(wsClient);
    if (!roleInfo) return;
    this.socketToRole.delete(wsClient);
    const game = this.games.get(roleInfo.pin);
    if (!game) return;

    if (roleInfo.role === 'host') {
      if (game.hostSocket === wsClient) {
        game.hostSocket = null;
      }
    } else if (roleInfo.role === 'player') {
      const player = game.players.get(roleInfo.playerId);
      if (player && player.ws === wsClient) {
        player.connected = false;
        player.ws = null;
        this._broadcastHost(game, {
          type: 'host:players',
          players: this._listPublicPlayers(game),
        });
      }
    }
  }

  _handleHostAction(game, msg) {
    switch (msg.type) {
      case 'host:lock': {
        game.locked = Boolean(msg.locked);
        this._broadcastHost(game, { type: 'host:locked', locked: game.locked });
        break;
      }
      case 'host:kick': {
        const player = game.players.get(msg.playerId);
        if (player) {
          if (player.ws) {
            player.ws.sendJson({ type: 'player:kicked', message: 'Foste removido do jogo pelo anfitrião.' });
            this.socketToRole.delete(player.ws);
          }
          game.players.delete(msg.playerId);
          this._broadcastHost(game, {
            type: 'host:players',
            players: this._listPublicPlayers(game),
          });
        }
        break;
      }
      case 'host:start': {
        if (game.phase !== 'lobby') return;
        this._startNextQuestion(game);
        break;
      }
      case 'host:skip': {
        if (game.phase === 'question') {
          this._finishQuestion(game);
        } else if (game.phase === 'question_intro') {
          this._clearTimers(game);
          this._beginActiveQuestion(game);
        }
        break;
      }
      case 'host:next': {
        if (game.phase === 'question_results') {
          const isLast = game.currentQuestionIndex >= game.questions.length - 1;
          if (isLast) {
            this._finishGame(game);
          } else {
            game.phase = 'scoreboard';
            const leaderboard = this._getLeaderboard(game);
            this._broadcastHost(game, {
              type: 'game:scoreboard',
              leaderboard,
              teamLeaderboard: this._getTeamLeaderboard(game),
              questionIndex: game.currentQuestionIndex,
              totalQuestions: game.questions.length,
            });
            this._broadcastPlayers(game, (player) => ({
              type: 'game:scoreboard',
              rank: leaderboard.findIndex((p) => p.id === player.id) + 1,
              totalPlayers: leaderboard.length,
              score: player.score,
              leaderGap: leaderboard.length > 0 ? Math.max(0, leaderboard[0].score - player.score) : 0,
            }));
          }
        } else if (game.phase === 'scoreboard') {
          this._startNextQuestion(game);
        }
        break;
      }
      case 'host:end': {
        this._finishGame(game);
        break;
      }
      case 'host:cancel': {
        this._cancelGame(game);
        break;
      }
      case 'host:prev': {
        this._stepBack(game);
        break;
      }
    }
  }

  _cancelGame(game) {
    this._clearTimers(game);
    this._broadcastPlayers(game, () => ({
      type: 'game:cancelled',
      message: 'A apresentação foi cancelada pelo administrador.',
    }));
    this._broadcastHost(game, {
      type: 'host:cancelled',
      message: 'Apresentação cancelada.',
    });
    for (const player of game.players.values()) {
      if (player.ws) this.socketToRole.delete(player.ws);
    }
    if (game.hostSocket) {
      this.socketToRole.delete(game.hostSocket);
    }
    this.games.delete(game.pin);
  }

  _revertQuestionAnswers(game, qIndex) {
    const q = game.questions[qIndex];
    if (!q) return;
    for (const player of game.players.values()) {
      if (player.lastAnswer && player.lastAnswer.questionIndex === qIndex) {
        player.score = Math.max(0, player.score - (player.lastAnswer.earned || 0));
        if (player.lastAnswer.correct && q.type !== 'poll' && q.type !== 'word_cloud') {
          player.correctCount = Math.max(0, player.correctCount - 1);
        }
        player.answeredCount = Math.max(0, player.answeredCount - 1);
        player.lastAnswer = null;
      }
    }
    if (game.questionStats.length > qIndex) {
      game.questionStats.length = qIndex;
    }
  }

  _stepBack(game) {
    this._clearTimers(game);

    if (game.phase === 'podium') {
      if (game.lastQuestionResults) {
        game.phase = 'question_results';
        this._broadcastHost(game, game.lastQuestionResults.hostPayload);
        this._broadcastPlayers(game, (p) => game.lastQuestionResults.playerPayloads.get(p.id) || {
          type: 'game:question_results',
          questionIndex: game.currentQuestionIndex,
          questionType: game.questions[game.currentQuestionIndex]?.type,
          answered: false,
          correct: false,
          earned: 0,
          score: p.score,
          streak: p.streak,
          rank: 1,
          totalPlayers: game.players.size,
          correctAnswers: [],
        });
      } else {
        game.phase = 'lobby';
        game.currentQuestionIndex = -1;
        this._broadcastHost(game, { type: 'host:state', state: this._buildHostState(game) });
        this._broadcastPlayers(game, (p) => ({
          type: 'player:joined',
          player: this._publicPlayer(p),
          game: { pin: game.pin, kahootTitle: game.kahootTitle, phase: 'lobby', options: game.options },
          state: this._buildPlayerState(game, p),
        }));
      }
      return;
    }

    if (game.phase === 'scoreboard') {
      if (game.lastQuestionResults) {
        game.phase = 'question_results';
        this._broadcastHost(game, game.lastQuestionResults.hostPayload);
        this._broadcastPlayers(game, (p) => game.lastQuestionResults.playerPayloads.get(p.id) || {
          type: 'game:question_results',
          questionIndex: game.currentQuestionIndex,
          questionType: game.questions[game.currentQuestionIndex]?.type,
          answered: false,
          correct: false,
          earned: 0,
          score: p.score,
          streak: p.streak,
          rank: 1,
          totalPlayers: game.players.size,
          correctAnswers: [],
        });
      }
      return;
    }

    if (game.phase === 'question_results') {
      this._revertQuestionAnswers(game, game.currentQuestionIndex);
      this._beginActiveQuestion(game);
      return;
    }

    if (game.phase === 'question' || game.phase === 'question_intro') {
      this._revertQuestionAnswers(game, game.currentQuestionIndex);
      if (game.currentQuestionIndex > 0) {
        game.currentQuestionIndex -= 1;
        this._revertQuestionAnswers(game, game.currentQuestionIndex);
        this._beginActiveQuestion(game);
      } else {
        game.phase = 'lobby';
        game.currentQuestionIndex = -1;
        this._broadcastHost(game, { type: 'host:state', state: this._buildHostState(game) });
        this._broadcastPlayers(game, (p) => ({
          type: 'player:joined',
          player: this._publicPlayer(p),
          game: { pin: game.pin, kahootTitle: game.kahootTitle, phase: 'lobby', options: game.options },
          state: this._buildPlayerState(game, p),
        }));
      }
    }
  }

  _handlePlayerAction(game, playerId, msg) {
    if (msg.type === 'player:update_profile') {
      const player = game.players.get(playerId);
      if (!player) return;

      const nextName = msg.nickname !== undefined ? String(msg.nickname).trim().slice(0, 20) : player.nickname;
      const nextAvatar = msg.avatar !== undefined ? (String(msg.avatar).trim().slice(0, 8) || player.avatar) : player.avatar;

      if (!nextName) {
        player.ws?.sendJson({ type: 'player:profile_error', message: 'O nickname não pode estar vazio.' });
        return;
      }

      const conflict = Array.from(game.players.values()).some(
        (p) => p.id !== playerId && p.nickname.toLowerCase() === nextName.toLowerCase()
      );
      if (conflict) {
        player.ws?.sendJson({ type: 'player:profile_error', message: 'Esse nickname já está em uso.' });
        return;
      }

      player.nickname = nextName;
      player.avatar = nextAvatar;
      player.ws?.sendJson({
        type: 'player:profile_updated',
        player: this._publicPlayer(player),
      });
      this._broadcastHost(game, {
        type: 'host:players',
        players: this._listPublicPlayers(game),
      });
      return;
    }

    if (msg.type !== 'player:answer') return;
    if (game.phase !== 'question') return;

    const player = game.players.get(playerId);
    if (!player || player.lastAnswer?.questionIndex === game.currentQuestionIndex) {
      return; // Already answered this question
    }

    const q = game.questions[game.currentQuestionIndex];
    const responseTimeMs = Math.max(0, Date.now() - game.questionStartedAt);
    const timeLimitMs = q.timeLimit * 1000;

    let correct = false;
    let choiceIndex = null;
    let textAnswer = null;

    if (q.type === 'word_cloud') {
      textAnswer = String(msg.text || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      if (!textAnswer) return;
      correct = true;
    } else if (q.type === 'type_answer') {
      textAnswer = String(msg.text || '').trim();
      const norm = textAnswer.toLowerCase();
      correct = (q.acceptedAnswers || []).some((ans) => ans.trim().toLowerCase() === norm);
    } else if (q.type === 'poll') {
      choiceIndex = Number(msg.answerIndex);
      if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= q.options.length) return;
      correct = true; // Poll has no wrong answer, 0 points
    } else {
      choiceIndex = Number(msg.answerIndex);
      if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= q.options.length) return;
      correct = Boolean(q.options[choiceIndex]?.correct);
    }

    const noPointsType = q.type === 'poll' || q.type === 'word_cloud';
    if (!noPointsType) {
      if (correct) {
        player.streak += 1;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        player.correctCount += 1;
      } else {
        player.streak = 0;
      }
    }
    player.answeredCount += 1;

    const earned = noPointsType
      ? 0
      : calculateScore({
          correct,
          basePoints: q.points,
          responseTimeMs,
          timeLimitMs,
          streak: player.streak,
        });

    player.score += earned;
    player.lastAnswer = {
      questionIndex: game.currentQuestionIndex,
      choiceIndex,
      textAnswer,
      correct,
      earned,
      responseTimeMs,
    };

    if (player.ws) {
      player.ws.sendJson({
        type: 'player:answer_received',
        questionIndex: game.currentQuestionIndex,
      });
    }

    const answeredCount = this._countAnsweredForCurrentQuestion(game);
    const totalConnected = Array.from(game.players.values()).filter((p) => p.connected).length;
    this._broadcastHost(game, {
      type: 'game:answer_count',
      answeredCount,
      totalPlayers: game.players.size,
    });

    if (totalConnected > 0 && answeredCount >= totalConnected) {
      this._finishQuestion(game);
    }
  }

  _startNextQuestion(game) {
    this._clearTimers(game);
    game.currentQuestionIndex += 1;
    if (game.currentQuestionIndex >= game.questions.length) {
      this._finishGame(game);
      return;
    }

    const q = game.questions[game.currentQuestionIndex];
    if (this.introDurationMs <= 0) {
      this._beginActiveQuestion(game);
      return;
    }

    game.phase = 'question_intro';
    const introPayload = {
      type: 'game:question_intro',
      questionIndex: game.currentQuestionIndex,
      totalQuestions: game.questions.length,
      questionType: q.type,
      title: q.title,
      points: q.points,
      durationMs: this.introDurationMs,
    };
    this._broadcastHost(game, introPayload);
    this._broadcastPlayers(game, () => introPayload);

    game.introTimer = setTimeout(() => {
      this._beginActiveQuestion(game);
    }, this.introDurationMs);
    game.introTimer.unref?.();
  }

  _beginActiveQuestion(game) {
    this._clearTimers(game);
    const q = game.questions[game.currentQuestionIndex];
    if (!q) return;

    game.phase = 'question';
    game.questionStartedAt = Date.now();

    const hostQuestion = {
      id: q.id,
      type: q.type,
      title: q.title,
      imageUrl: q.imageUrl || '',
      timeLimit: q.timeLimit,
      points: q.points,
      options: q.options ? q.options.map((o) => ({ text: o.text })) : [],
    };

    this._broadcastHost(game, {
      type: 'game:question',
      questionIndex: game.currentQuestionIndex,
      totalQuestions: game.questions.length,
      question: hostQuestion,
      answeredCount: 0,
      totalPlayers: game.players.size,
    });

    this._broadcastPlayers(game, () => ({
      type: 'game:question',
      questionIndex: game.currentQuestionIndex,
      totalQuestions: game.questions.length,
      question: {
        id: q.id,
        type: q.type,
        title: q.title,
        timeLimit: q.timeLimit,
        points: q.points,
        optionCount: q.options ? q.options.length : 0,
        options: q.options ? q.options.map((o) => ({ text: o.text })) : [],
      },
    }));

    game.questionTimer = setTimeout(() => {
      this._finishQuestion(game);
    }, q.timeLimit * 1000);
    game.questionTimer.unref?.();
  }

  _finishQuestion(game) {
    if (game.phase !== 'question') return;
    this._clearTimers(game);
    game.phase = 'question_results';

    const q = game.questions[game.currentQuestionIndex];
    const counts = q.options ? new Array(q.options.length).fill(0) : [];
    const textAnswers = [];
    const wordMap = new Map(); // normalized -> { word, count }
    let correctPlayers = 0;
    let totalAnswered = 0;

    for (const player of game.players.values()) {
      const ans = player.lastAnswer;
      if (ans && ans.questionIndex === game.currentQuestionIndex) {
        totalAnswered += 1;
        if (ans.correct) correctPlayers += 1;
        if (ans.choiceIndex !== null && counts[ans.choiceIndex] !== undefined) {
          counts[ans.choiceIndex] += 1;
        }
        if (ans.textAnswer !== null) {
          textAnswers.push({ text: ans.textAnswer, correct: ans.correct });
          if (q.type === 'word_cloud') {
            const key = ans.textAnswer.trim().replace(/\s+/g, ' ').toLowerCase();
            if (key) {
              if (!wordMap.has(key)) {
                wordMap.set(key, { word: ans.textAnswer.trim().replace(/\s+/g, ' '), count: 0 });
              }
              wordMap.get(key).count += 1;
            }
          }
        }
      } else if (q.type !== 'poll' && q.type !== 'word_cloud') {
        player.streak = 0;
      }
    }

    const wordCounts = Array.from(wordMap.values()).sort(
      (a, b) => b.count - a.count || a.word.localeCompare(b.word)
    );

    const correctIndices = q.options
      ? q.options.map((o, idx) => (o.correct ? idx : -1)).filter((idx) => idx >= 0)
      : [];

    game.questionStats.push({
      questionId: q.id,
      title: q.title,
      type: q.type,
      totalAnswered,
      correctPlayers,
      accuracy: totalAnswered > 0 ? Math.round((correctPlayers / totalAnswered) * 100) : 0,
      counts,
      wordCounts,
    });

    const leaderboard = this._getLeaderboard(game);

    const hostPayload = {
      type: 'game:question_results',
      questionIndex: game.currentQuestionIndex,
      totalQuestions: game.questions.length,
      questionType: q.type,
      counts,
      correctIndices,
      acceptedAnswers: q.acceptedAnswers || [],
      textAnswers,
      wordCounts,
      correctPlayers,
      totalAnswered,
      isLastQuestion: game.currentQuestionIndex >= game.questions.length - 1,
    };

    const playerPayloads = new Map();
    for (const player of game.players.values()) {
      const ans = player.lastAnswer;
      const answeredThis = ans && ans.questionIndex === game.currentQuestionIndex;
      const rank = leaderboard.findIndex((p) => p.id === player.id) + 1;
      playerPayloads.set(player.id, {
        type: 'game:question_results',
        questionIndex: game.currentQuestionIndex,
        questionType: q.type,
        answered: Boolean(answeredThis),
        correct: answeredThis ? ans.correct : false,
        earned: answeredThis ? ans.earned : 0,
        score: player.score,
        streak: player.streak,
        rank,
        totalPlayers: leaderboard.length,
        correctAnswers:
          q.type === 'type_answer'
            ? q.acceptedAnswers || []
            : correctIndices.map((idx) => q.options[idx]?.text).filter(Boolean),
      });
    }

    game.lastQuestionResults = { hostPayload, playerPayloads };

    this._broadcastHost(game, hostPayload);
    this._broadcastPlayers(game, (player) => playerPayloads.get(player.id));
  }

  _finishGame(game) {
    this._clearTimers(game);
    if (game.phase === 'podium') return;
    game.phase = 'podium';

    const leaderboard = this._getLeaderboard(game);
    const teamLeaderboard = this._getTeamLeaderboard(game);

    const report = {
      id: `rep-${crypto.randomUUID().slice(0, 8)}`,
      gameId: game.id,
      pin: game.pin,
      kahootId: game.kahootId,
      kahootTitle: game.kahootTitle,
      finishedAt: new Date().toISOString(),
      playerCount: leaderboard.length,
      questionCount: game.questions.length,
      leaderboard,
      teamLeaderboard,
      questionStats: game.questionStats,
    };
    this.store.saveReport(report);
    game.reportId = report.id;

    this._broadcastHost(game, {
      type: 'game:podium',
      leaderboard,
      teamLeaderboard,
      reportId: report.id,
    });

    this._broadcastPlayers(game, (player) => ({
      type: 'game:podium',
      rank: leaderboard.findIndex((p) => p.id === player.id) + 1,
      totalPlayers: leaderboard.length,
      score: player.score,
      correctCount: player.correctCount,
      bestStreak: player.bestStreak,
      totalQuestions: game.questions.length,
      podium: leaderboard.slice(0, 3),
    }));
  }

  _countAnsweredForCurrentQuestion(game) {
    let count = 0;
    for (const p of game.players.values()) {
      if (p.lastAnswer && p.lastAnswer.questionIndex === game.currentQuestionIndex) {
        count += 1;
      }
    }
    return count;
  }

  _getLeaderboard(game) {
    return Array.from(game.players.values())
      .map((p) => ({
        id: p.id,
        nickname: p.nickname,
        avatar: p.avatar || '🦊',
        team: p.team,
        score: p.score,
        streak: p.streak,
        bestStreak: p.bestStreak,
        correctCount: p.correctCount,
        accuracy: game.questions.length > 0 ? Math.round((p.correctCount / game.questions.length) * 100) : 0,
      }))
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.nickname.localeCompare(b.nickname));
  }

  _getTeamLeaderboard(game) {
    if (!game.options.teamMode) return [];
    const teams = new Map();
    for (const p of game.players.values()) {
      if (!p.team) continue;
      if (!teams.has(p.team)) {
        teams.set(p.team, { team: p.team, score: 0, members: 0 });
      }
      const entry = teams.get(p.team);
      entry.score += p.score;
      entry.members += 1;
    }
    return Array.from(teams.values())
      .map((t) => ({ ...t, avgScore: t.members > 0 ? Math.round(t.score / t.members) : 0 }))
      .sort((a, b) => b.avgScore - a.avgScore);
  }

  _publicPlayer(p) {
    return {
      id: p.id,
      nickname: p.nickname,
      avatar: p.avatar || '🦊',
      team: p.team,
      score: p.score,
      connected: p.connected,
    };
  }

  _listPublicPlayers(game) {
    return Array.from(game.players.values()).map((p) => this._publicPlayer(p));
  }

  _buildHostState(game) {
    const q = game.questions[game.currentQuestionIndex];
    return {
      pin: game.pin,
      kahootTitle: game.kahootTitle,
      phase: game.phase,
      locked: game.locked,
      options: game.options,
      players: this._listPublicPlayers(game),
      questionIndex: game.currentQuestionIndex,
      totalQuestions: game.questions.length,
      currentQuestion: q
        ? {
            id: q.id,
            type: q.type,
            title: q.title,
            imageUrl: q.imageUrl || '',
            timeLimit: q.timeLimit,
            points: q.points,
            options: q.options ? q.options.map((o) => ({ text: o.text })) : [],
          }
        : null,
      leaderboard: this._getLeaderboard(game),
      reportId: game.reportId,
    };
  }

  _buildPlayerState(game, player) {
    const q = game.questions[game.currentQuestionIndex];
    return {
      phase: game.phase,
      questionIndex: game.currentQuestionIndex,
      totalQuestions: game.questions.length,
      score: player.score,
      streak: player.streak,
      answeredCurrent: Boolean(player.lastAnswer && player.lastAnswer.questionIndex === game.currentQuestionIndex),
      currentQuestion:
        game.phase === 'question' && q
          ? {
              id: q.id,
              type: q.type,
              title: q.title,
              timeLimit: q.timeLimit,
              points: q.points,
              optionCount: q.options ? q.options.length : 0,
              options: q.options ? q.options.map((o) => ({ text: o.text })) : [],
            }
          : null,
    };
  }

  _broadcastHost(game, payload) {
    if (game.hostSocket && game.hostSocket.readyState === 1) {
      game.hostSocket.sendJson(payload);
    }
  }

  _broadcastPlayers(game, buildPayload) {
    for (const player of game.players.values()) {
      if (player.ws && player.ws.readyState === 1) {
        player.ws.sendJson(buildPayload(player));
      }
    }
  }

  _clearTimers(game) {
    if (game.questionTimer) {
      clearTimeout(game.questionTimer);
      game.questionTimer = null;
    }
    if (game.introTimer) {
      clearTimeout(game.introTimer);
      game.introTimer = null;
    }
  }

  shutdown() {
    for (const game of this.games.values()) {
      this._clearTimers(game);
    }
  }
}

module.exports = {
  GameManager,
  calculateScore,
};
