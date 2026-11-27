'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

// Use Node 22 global WebSocket client if available, or minimal helper
async function connectWsClient(url) {
  const ws = new WebSocket(url);
  const queue = [];
  const waiters = [];

  ws.addEventListener('message', (ev) => {
    const data = JSON.parse(ev.data);
    if (waiters.length > 0) {
      const { resolve, predicate } = waiters[0];
      if (!predicate || predicate(data)) {
        waiters.shift();
        resolve(data);
        return;
      }
    }
    queue.push(data);
  });

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  return {
    send: (obj) => ws.send(JSON.stringify(obj)),
    nextMessage: (predicate, timeoutMs = 3000) => {
      const idx = queue.findIndex((m) => !predicate || predicate(m));
      if (idx >= 0) {
        return Promise.resolve(queue.splice(idx, 1)[0]);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS message timeout')), timeoutMs);
        waiters.push({
          predicate,
          resolve: (msg) => {
            clearTimeout(timer);
            resolve(msg);
          },
        });
      });
    },
    close: () => ws.close(),
  };
}

describe('GOLDEN-Kahoot E2E Flow', () => {
  let tmpDir;
  let app;
  let baseUrl;
  let wsUrl;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'golden-e2e-'));
    app = createApp({ dataDir: tmpDir, introDurationMs: 0, heartbeatMs: 0 });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const { port } = app.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs a full multiplayer game from REST creation to podium and saved report', async () => {
    // 1. Health check & Admin auth enforcement
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.app, 'GOLDEN-Kahoot');

    const unauthRes = await fetch(`${baseUrl}/api/kahoots`, { method: 'POST', body: '{}' });
    assert.equal(unauthRes.status, 401);

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Geral@goldenclub.pt', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Geral@goldenclub.pt', password: '1234' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // 2. Create custom kahoot via REST (Admin)
    const createKRes = await fetch(`${baseUrl}/api/kahoots`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'E2E Quiz',
        category: 'Testes',
        questions: [
          {
            type: 'quiz',
            title: '2 + 2 = ?',
            timeLimit: 10,
            points: 1000,
            options: [
              { text: '3', correct: false },
              { text: '4', correct: true },
            ],
          },
          {
            type: 'type_answer',
            title: 'Capital de Portugal?',
            timeLimit: 10,
            points: 1000,
            acceptedAnswers: ['lisboa'],
          },
        ],
      }),
    });
    assert.equal(createKRes.status, 201);
    const { kahoot } = await createKRes.json();

    // 3. Create live game (Admin)
    const gameRes = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kahootId: kahoot.id }),
    });
    assert.equal(gameRes.status, 201);
    const createdGame = await gameRes.json();

    // Public PIN lookup works for guests without token
    const pinInfoRes = await fetch(`${baseUrl}/api/games/${createdGame.pin}`);
    assert.equal(pinInfoRes.status, 200);

    // 4. Connect Host + 2 Players via WebSocket
    const host = await connectWsClient(wsUrl);
    host.send({ type: 'host:auth', pin: createdGame.pin, hostToken: createdGame.hostToken });
    const hostInit = await host.nextMessage((m) => m.type === 'host:state');
    assert.equal(hostInit.state.phase, 'lobby');

    const p1 = await connectWsClient(wsUrl);
    p1.send({ type: 'player:join', pin: createdGame.pin, nickname: 'Joao' });
    const p1Joined = await p1.nextMessage((m) => m.type === 'player:joined');
    assert.equal(p1Joined.player.nickname, 'Joao');

    const p2 = await connectWsClient(wsUrl);
    p2.send({ type: 'player:join', pin: createdGame.pin, nickname: 'Maria' });
    const p2Joined = await p2.nextMessage((m) => m.type === 'player:joined');
    assert.equal(p2Joined.player.nickname, 'Maria');

    // 5. Start game -> Q1
    host.send({ type: 'host:start' });
    await host.nextMessage((m) => m.type === 'game:question');
    await p1.nextMessage((m) => m.type === 'game:question');
    await p2.nextMessage((m) => m.type === 'game:question');

    // Joao answers right (index 1), Maria answers wrong (index 0)
    p1.send({ type: 'player:answer', answerIndex: 1 });
    p2.send({ type: 'player:answer', answerIndex: 0 });

    const q1HostRes = await host.nextMessage((m) => m.type === 'game:question_results');
    assert.equal(q1HostRes.correctPlayers, 1);
    const q1P1Res = await p1.nextMessage((m) => m.type === 'game:question_results');
    assert.equal(q1P1Res.correct, true);
    assert.ok(q1P1Res.earned > 0);

    // 6. Scoreboard -> Q2
    host.send({ type: 'host:next' });
    await host.nextMessage((m) => m.type === 'game:scoreboard');
    host.send({ type: 'host:next' });
    await host.nextMessage((m) => m.type === 'game:question');
    await p1.nextMessage((m) => m.type === 'game:question');
    await p2.nextMessage((m) => m.type === 'game:question');

    p1.send({ type: 'player:answer', text: 'Lisboa' });
    p2.send({ type: 'player:answer', text: 'Porto' });

    const q2HostRes = await host.nextMessage((m) => m.type === 'game:question_results');
    assert.equal(q2HostRes.isLastQuestion, true);

    // 7. Podium -> step back (host:prev) -> results -> next -> Podium
    host.send({ type: 'host:next' });
    const podium1 = await host.nextMessage((m) => m.type === 'game:podium');
    assert.equal(podium1.leaderboard[0].nickname, 'Joao');

    host.send({ type: 'host:prev' });
    const backToRes = await host.nextMessage((m) => m.type === 'game:question_results');
    assert.equal(backToRes.questionIndex, 1);

    host.send({ type: 'host:next' });
    const podium = await host.nextMessage((m) => m.type === 'game:podium');
    assert.equal(podium.leaderboard[0].nickname, 'Joao');
    assert.ok(podium.reportId);

    // 8. Verify saved report via REST (Admin)
    const repRes = await fetch(`${baseUrl}/api/reports/${podium.reportId}`, {
      headers: authHeaders,
    });
    assert.equal(repRes.status, 200);
    const { report } = await repRes.json();
    assert.equal(report.playerCount, 2);
    assert.equal(report.leaderboard[0].nickname, 'Joao');

    host.close();
    p1.close();
    p2.close();
  });

  it('syncs and exports the quiz library via REST', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Geral@goldenclub.pt', password: '1234' }),
    });
    const { token } = await loginRes.json();
    const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    const syncRes = await fetch(`${baseUrl}/api/kahoots/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kahoots: [
          {
            id: 'restored-quiz-1',
            title: 'Quiz Restaurado',
            category: 'História',
            updatedAt: new Date().toISOString(),
            questions: [
              {
                type: 'true_false',
                title: 'Portugal é na Europa.',
                timeLimit: 10,
                points: 1000,
                options: [
                  { text: 'Verdadeiro', correct: true },
                  { text: 'Falso', correct: false },
                ],
              },
            ],
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncData = await syncRes.json();
    assert.ok(syncData.kahoots.some((k) => k.id === 'restored-quiz-1'));

    const exportRes = await fetch(`${baseUrl}/api/library/export`, {
      headers: authHeaders,
    });
    assert.equal(exportRes.status, 200);
    const exportData = await exportRes.json();
    assert.ok(exportData.kahoots.some((k) => k.id === 'restored-quiz-1'));
  });
});
