'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DataStore } = require('../src/store');
const { GameManager, calculateScore } = require('../src/gameManager');

function makeMockSocket() {
  const sent = [];
  return {
    readyState: 1,
    sent,
    sendJson(obj) {
      sent.push(obj);
      return true;
    },
  };
}

describe('calculateScore', () => {
  it('returns 0 for incorrect answers or 0 basePoints', () => {
    assert.equal(calculateScore({ correct: false, basePoints: 1000, responseTimeMs: 500, timeLimitMs: 20000, streak: 2 }), 0);
    assert.equal(calculateScore({ correct: true, basePoints: 0, responseTimeMs: 500, timeLimitMs: 20000, streak: 3 }), 0);
  });

  it('awards speed-based points plus streak bonus', () => {
    const fast = calculateScore({ correct: true, basePoints: 1000, responseTimeMs: 0, timeLimitMs: 20000, streak: 1 });
    assert.equal(fast, 1000);

    const halfTime = calculateScore({ correct: true, basePoints: 1000, responseTimeMs: 10000, timeLimitMs: 20000, streak: 1 });
    assert.equal(halfTime, 750);

    const withStreak = calculateScore({ correct: true, basePoints: 1000, responseTimeMs: 0, timeLimitMs: 20000, streak: 3 });
    assert.equal(withStreak, 1200);
  });
});

describe('GameManager', () => {
  let tmpDir;
  let store;
  let gm;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'golden-kahoot-'));
    store = new DataStore(tmpDir);
    gm = new GameManager(store, { introDurationMs: 0 });
  });

  afterEach(() => {
    gm.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates a game with 6-digit PIN and handles join, duplicate names, lock, and kick', () => {
    const created = gm.createGame('golden-demo-1');
    assert.match(created.pin, /^\d{6}$/);

    const hostWs = makeMockSocket();
    assert.equal(gm.authenticateHost(created.pin, created.hostToken, hostWs), true);

    const p1Ws = makeMockSocket();
    const res1 = gm.joinPlayer({ pin: created.pin, nickname: 'Ana', wsClient: p1Ws });
    assert.equal(res1.ok, true);
    assert.equal(res1.player.nickname, 'Ana');

    const p2Ws = makeMockSocket();
    const dup = gm.joinPlayer({ pin: created.pin, nickname: 'ana', wsClient: p2Ws });
    assert.equal(dup.ok, false);

    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:lock', locked: true }));
    const lockedRes = gm.joinPlayer({ pin: created.pin, nickname: 'Pedro', wsClient: p2Ws });
    assert.equal(lockedRes.ok, false);

    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:kick', playerId: res1.player.id }));
    assert.equal(p1Ws.sent.some((m) => m.type === 'player:kicked'), true);
  });

  it('supports friendly name generation and team mode', () => {
    const created = gm.createGame('golden-science-3', { friendlyNames: true, teamMode: true });
    const p1Ws = makeMockSocket();
    const p2Ws = makeMockSocket();
    const r1 = gm.joinPlayer({ pin: created.pin, nickname: '__auto__', wsClient: p1Ws });
    const r2 = gm.joinPlayer({ pin: created.pin, nickname: '__auto__', wsClient: p2Ws });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.notEqual(r1.player.nickname, r2.player.nickname);
    assert.ok(r1.player.team);
    assert.ok(r2.player.team);
  });

  it('allows players to update nickname and emoji avatar in real time', () => {
    const created = gm.createGame('golden-demo-1');
    const hostWs = makeMockSocket();
    gm.authenticateHost(created.pin, created.hostToken, hostWs);

    const p1Ws = makeMockSocket();
    const r1 = gm.joinPlayer({ pin: created.pin, nickname: 'Joao', avatar: '🦊', wsClient: p1Ws });
    assert.equal(r1.player.avatar, '🦊');

    gm.handleMessage(p1Ws, JSON.stringify({ type: 'player:update_profile', nickname: 'SuperJoao', avatar: '🚀' }));
    assert.equal(r1.player.nickname, 'SuperJoao');
    assert.equal(r1.player.avatar, '🚀');
    assert.equal(p1Ws.sent.some((m) => m.type === 'player:profile_updated' && m.player.avatar === '🚀'), true);
    assert.equal(hostWs.sent.some((m) => m.type === 'host:players' && m.players[0].nickname === 'SuperJoao'), true);
  });

  it('aggregates word_cloud answers case-insensitively in descending order', () => {
    const custom = store.saveKahoot({
      title: 'Word Cloud Test',
      questions: [
        { type: 'word_cloud', title: 'Uma palavra sobre a equipa?', timeLimit: 20, points: 0 },
      ],
    });
    const created = gm.createGame(custom.id);
    const hostWs = makeMockSocket();
    gm.authenticateHost(created.pin, created.hostToken, hostWs);

    const players = ['A', 'B', 'C', 'D', 'E'].map((nick) => {
      const ws = makeMockSocket();
      gm.joinPlayer({ pin: created.pin, nickname: nick, wsClient: ws });
      return ws;
    });

    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:start' }));
    gm.handleMessage(players[0], JSON.stringify({ type: 'player:answer', text: 'Foco' }));
    gm.handleMessage(players[1], JSON.stringify({ type: 'player:answer', text: 'união' }));
    gm.handleMessage(players[2], JSON.stringify({ type: 'player:answer', text: 'foco' }));
    gm.handleMessage(players[3], JSON.stringify({ type: 'player:answer', text: 'FOCO' }));
    gm.handleMessage(players[4], JSON.stringify({ type: 'player:answer', text: 'União' }));

    const resMsg = hostWs.sent.find((m) => m.type === 'game:question_results');
    assert.ok(resMsg);
    assert.equal(resMsg.wordCounts.length, 2);
    assert.equal(resMsg.wordCounts[0].count, 3);
    assert.equal(resMsg.wordCounts[0].word.toLowerCase(), 'foco');
    assert.equal(resMsg.wordCounts[1].count, 2);
    assert.equal(resMsg.wordCounts[1].word.toLowerCase(), 'união');
  });

  it('supports custom poll questions with more than 4 answer options', () => {
    const custom = store.saveKahoot({
      title: 'Sondagem 6 Opções',
      questions: [
        {
          type: 'poll',
          title: 'Qual é o melhor dia para o evento?',
          timeLimit: 20,
          points: 0,
          options: [
            { text: 'Segunda' },
            { text: 'Terça' },
            { text: 'Quarta' },
            { text: 'Quinta' },
            { text: 'Sexta' },
            { text: 'Sábado' },
          ],
        },
      ],
    });
    assert.equal(custom.questions[0].options.length, 6);

    const created = gm.createGame(custom.id);
    const hostWs = makeMockSocket();
    gm.authenticateHost(created.pin, created.hostToken, hostWs);

    const p1 = makeMockSocket();
    const p2 = makeMockSocket();
    gm.joinPlayer({ pin: created.pin, nickname: 'P1', wsClient: p1 });
    gm.joinPlayer({ pin: created.pin, nickname: 'P2', wsClient: p2 });

    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:start' }));
    gm.handleMessage(p1, JSON.stringify({ type: 'player:answer', answerIndex: 4 }));
    gm.handleMessage(p2, JSON.stringify({ type: 'player:answer', answerIndex: 5 }));

    const resMsg = hostWs.sent.find((m) => m.type === 'game:question_results');
    assert.equal(resMsg.counts.length, 6);
    assert.deepEqual(resMsg.counts, [0, 0, 0, 0, 1, 1]);
  });

  it('allows only host/admin to step back (host:prev) and cancel presentation (host:cancel)', () => {
    const created = gm.createGame('golden-demo-1');
    const hostWs = makeMockSocket();
    gm.authenticateHost(created.pin, created.hostToken, hostWs);

    const p1 = makeMockSocket();
    gm.joinPlayer({ pin: created.pin, nickname: 'Joao', wsClient: p1 });

    // Start -> Q1 -> answer -> results -> scoreboard
    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:start' }));
    gm.handleMessage(p1, JSON.stringify({ type: 'player:answer', answerIndex: 1 }));
    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:next' }));
    assert.equal(gm.games.get(created.pin).phase, 'scoreboard');

    // Player tries host:prev / host:cancel -> ignored
    gm.handleMessage(p1, JSON.stringify({ type: 'host:prev' }));
    gm.handleMessage(p1, JSON.stringify({ type: 'host:cancel' }));
    assert.equal(gm.games.get(created.pin).phase, 'scoreboard');

    // Host steps back: scoreboard -> question_results -> question -> lobby
    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:prev' }));
    assert.equal(gm.games.get(created.pin).phase, 'question_results');
    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:prev' }));
    assert.equal(gm.games.get(created.pin).phase, 'question');
    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:prev' }));
    assert.equal(gm.games.get(created.pin).phase, 'lobby');

    // Host cancels presentation
    gm.handleMessage(hostWs, JSON.stringify({ type: 'host:cancel' }));
    assert.equal(gm.games.has(created.pin), false);
    assert.equal(p1.sent.some((m) => m.type === 'game:cancelled'), true);
    assert.equal(hostWs.sent.some((m) => m.type === 'host:cancelled'), true);
  });
});
