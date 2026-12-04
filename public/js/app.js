(() => {
  'use strict';

  const appEl = document.getElementById('app');
  const toastEl = document.getElementById('toast-container');

  const SHAPES = [
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="12,3 22,21 2,21"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="12,2 22,12 12,22 2,12"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><circle cx="12" cy="12" r="9"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="12,2 15,9 22,9 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9 9,9"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="12,2 21,7 21,17 12,22 3,17 3,7"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="12,2 22,9 18,21 6,21 2,9"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M12 21s-7.5-4.8-9.5-9.2C1 8.4 3.4 5 6.8 5c2 0 3.8 1.1 5.2 2.8C13.4 6.1 15.2 5 17.2 5 20.6 5 23 8.4 21.5 11.8 19.5 16.2 12 21 12 21z"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><polygon points="12,2 22,12 12,22 2,12"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><circle cx="12" cy="12" r="9"/></svg>',
    '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
  ];

  const PLAYER_AVATARS = [
    '🦊', '🐼', '🦁', '🐯', '🐸', '🦄',
    '🐉', '🐙', '🦋', '🐝', '🦖', '🐧',
    '🦉', '🐺', '🐨', '🐵', '🚀', '⚡',
    '🔥', '👑', '🌟', '🎯', '🎮', '💎',
  ];

  const state = {
    route: 'join', // join | login | library | creator | reports | host | player | solo
    adminUser: null,
    pendingRoute: null,
    loginError: '',
    kahoots: [],
    reports: [],
    searchQuery: '',
    selectedCategory: 'Todas',
    // Join / Player state
    joinStep: 'pin', // pin | nickname
    joinPin: '',
    joinAvatar: '🦊',
    joinGameInfo: null,
    joinError: '',
    editingProfile: false,
    profileError: '',
    draftNickname: '',
    draftAvatar: '🦊',
    playerWs: null,
    playerSession: null, // { pin, playerId, nickname, team, score, streak, phase, ... }
    playerTimer: null,
    playerSecondsLeft: 0,
    // Host state
    hostWs: null,
    hostSession: null, // { pin, hostToken, kahootTitle, phase, locked, players, ... }
    hostTimer: null,
    hostSecondsLeft: 0,
    hostResults: null,
    hostScoreboard: null,
    hostPodium: null,
    hostShowQR: false,
    hostZoomQR: false,
    // Host launch modal
    hostModalKahoot: null,
    // Report detail modal
    activeReport: null,
    // Creator state
    editorKahoot: null,
    editorQIndex: 0,
    // Solo practice state
    soloSession: null,
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg) {
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = msg;
    toastEl.appendChild(div);
    setTimeout(() => div.remove(), 3400);
  }

  function clearCountdown(which) {
    if (which === 'host' && state.hostTimer) {
      clearInterval(state.hostTimer);
      state.hostTimer = null;
    }
    if (which === 'player' && state.playerTimer) {
      clearInterval(state.playerTimer);
      state.playerTimer = null;
    }
  }

  function startCountdown(which, seconds) {
    clearCountdown(which);
    if (which === 'host') {
      state.hostSecondsLeft = seconds;
      state.hostTimer = setInterval(() => {
        state.hostSecondsLeft = Math.max(0, state.hostSecondsLeft - 1);
        const el = document.getElementById('host-timer-val');
        if (el) el.textContent = String(state.hostSecondsLeft);
        if (state.hostSecondsLeft <= 5 && state.hostSecondsLeft > 0) {
          window.GoldenSound.playTick();
        }
        if (state.hostSecondsLeft <= 0) clearCountdown('host');
      }, 1000);
    } else {
      state.playerSecondsLeft = seconds;
      state.playerTimer = setInterval(() => {
        state.playerSecondsLeft = Math.max(0, state.playerSecondsLeft - 1);
        const el = document.getElementById('player-timer-val');
        if (el) el.textContent = String(state.playerSecondsLeft);
        if (state.playerSecondsLeft <= 0) clearCountdown('player');
      }, 1000);
    }
  }

  function disconnectHost() {
    clearCountdown('host');
    window.GoldenSound.stopLobbyMusic();
    if (state.hostWs) {
      state.hostWs.close();
      state.hostWs = null;
    }
    state.hostSession = null;
  }

  function disconnectPlayer() {
    clearCountdown('player');
    if (state.playerWs) {
      state.playerWs.close();
      state.playerWs = null;
    }
    state.playerSession = null;
  }

  function navigate(route, params = {}) {
    if (route !== 'host') disconnectHost();
    if (route !== 'player') disconnectPlayer();

    const adminRoutes = ['library', 'creator', 'reports', 'solo'];
    if (adminRoutes.includes(route) && !state.adminUser) {
      state.pendingRoute = route;
      state.loginError = '';
      state.route = 'login';
      window.location.hash = '#/login';
      render();
      return;
    }

    state.route = route;
    window.location.hash = `#/${route}`;

    if (route === 'library') {
      loadKahoots().then(render);
    } else if (route === 'reports') {
      loadReports().then(render);
    } else if (route === 'creator') {
      if (params.kahoot) {
        state.editorKahoot = structuredClone(params.kahoot);
        state.editorQIndex = 0;
      } else if (!state.editorKahoot) {
        state.editorKahoot = newBlankKahoot();
        state.editorQIndex = 0;
      }
      render();
    } else {
      render();
    }
  }

  function newBlankKahoot() {
    return {
      title: 'Novo GOLDEN-Kahoot',
      description: '',
      category: 'Geral',
      coverColor: '#46178f',
      questions: [
        {
          type: 'quiz',
          title: 'Escreve aqui a tua primeira pergunta!',
          timeLimit: 20,
          points: 1000,
          imageUrl: '',
          options: [
            { text: 'Resposta A', correct: true },
            { text: 'Resposta B', correct: false },
            { text: 'Resposta C', correct: false },
            { text: 'Resposta D', correct: false },
          ],
        },
      ],
    };
  }

  const LOCAL_LIB_KEY = 'golden_kahoot_library_v1';

  function readLocalLibrary() {
    try {
      const raw = localStorage.getItem(LOCAL_LIB_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalLibrary(kahoots) {
    try {
      localStorage.setItem(LOCAL_LIB_KEY, JSON.stringify(kahoots || []));
    } catch {
      // Ignore storage quota errors
    }
  }

  async function loadKahoots() {
    try {
      const data = await window.GoldenAPI.listKahoots();
      let serverKahoots = data.kahoots || [];
      const localKahoots = readLocalLibrary();
      const serverById = new Map(serverKahoots.map((k) => [k.id, k]));
      const toRestore = localKahoots.filter((k) => {
        if (!k || !k.id) return false;
        const srv = serverById.get(k.id);
        if (!srv) return true;
        return new Date(k.updatedAt || 0).getTime() > new Date(srv.updatedAt || 0).getTime();
      });

      if (toRestore.length > 0) {
        const synced = await window.GoldenAPI.syncKahoots(toRestore);
        serverKahoots = synced.kahoots || serverKahoots;
        toast(`${toRestore.length} quiz(zes) restaurado(s) na Biblioteca!`);
      }

      state.kahoots = serverKahoots;
      writeLocalLibrary(serverKahoots);
    } catch (err) {
      const fallback = readLocalLibrary();
      if (fallback.length > 0) {
        state.kahoots = fallback;
      }
      toast(err.message);
    }
  }

  async function loadReports() {
    try {
      const data = await window.GoldenAPI.listReports();
      state.reports = data.reports || [];
    } catch (err) {
      toast(err.message);
    }
  }

  function renderNavbar() {
    const muted = window.GoldenSound.isMuted();
    return `
      <header class="topbar">
        <div class="brand-logo" data-nav="join">
          <span class="crown">★</span>
          <span><span class="gold-text">GOLDEN</span>-Kahoot!</span>
        </div>
        <nav class="topbar-nav">
          <button class="nav-btn ${state.route === 'join' ? 'active' : ''}" data-nav="join">Entrar (PIN)</button>
          <button class="nav-btn ${state.route === 'library' ? 'active' : ''}" data-nav="library">Biblioteca</button>
          <button class="nav-btn ${state.route === 'creator' ? 'active' : ''}" data-nav="creator">+ Criar</button>
          <button class="nav-btn ${state.route === 'reports' ? 'active' : ''}" data-nav="reports">Relatórios</button>
          ${
            state.adminUser
              ? `<span style="font-size:12px;font-weight:800;color:var(--gold-bright);padding:0 6px;">👑 ${esc(state.adminUser.email)}</span>
                 <button class="nav-btn" id="btn-admin-logout">Sair</button>`
              : `<button class="nav-btn ${state.route === 'login' ? 'active' : ''}" data-nav="login">🔐 Admin</button>`
          }
          <button class="nav-btn" id="btn-toggle-sound" title="Som">${muted ? '🔇 Mudo' : '🔊 Som'}</button>
        </nav>
      </header>
    `;
  }

  // ==================== ADMIN LOGIN VIEW ====================
  function renderLoginView() {
    return `
      ${renderNavbar()}
      <main class="join-page">
        <div class="join-card" style="max-width:380px;padding:28px;">
          <h2 style="font-size:22px;font-weight:900;color:var(--purple-dark);">🔐 Acesso Administrador</h2>
          <p style="font-size:13px;color:#666;">Apenas o administrador pode criar, editar e apresentar quizzes.</p>
          ${state.loginError ? `<div class="error-banner">${esc(state.loginError)}</div>` : ''}
          <form id="form-admin-login" style="display:flex;flex-direction:column;gap:12px;">
            <input
              id="input-admin-email"
              class="form-control"
              type="email"
              placeholder="Email do administrador"
              required
              autofocus
            />
            <input
              id="input-admin-pass"
              class="form-control"
              type="password"
              placeholder="Password"
              required
            />
            <button type="submit" class="btn btn-gold">Entrar como Admin</button>
          </form>
        </div>
      </main>
    `;
  }

  // ==================== JOIN (kahoot.it) VIEW ====================
  function renderJoinView() {
    const isNick = state.joinStep === 'nickname';
    return `
      <main class="join-page">
        <div class="brand-logo join-logo">
          <span class="crown" style="width:52px;height:52px;font-size:28px;">★</span>
          <span><span class="gold-text">GOLDEN</span>-Kahoot!</span>
        </div>
        <div class="join-card">
          ${state.joinError ? `<div class="error-banner">${esc(state.joinError)}</div>` : ''}
          ${
            !isNick
              ? `
              <form id="form-pin" style="display:flex;flex-direction:column;gap:12px;">
                <input
                  id="input-pin"
                  class="join-input"
                  type="text"
                  inputmode="numeric"
                  maxlength="6"
                  placeholder="PIN do jogo"
                  value="${esc(state.joinPin)}"
                  autofocus
                />
                <button type="submit" class="btn btn-primary">Entrar</button>
              </form>
            `
              : `
              <div style="font-size:13px;font-weight:800;color:#46178f;">
                ${esc(state.joinGameInfo?.kahootTitle || 'GOLDEN-Kahoot')} · PIN ${esc(state.joinPin)}
              </div>
              <form id="form-nickname" style="display:flex;flex-direction:column;gap:12px;">
                <div class="emoji-library-label">Escolhe a tua figura (${esc(state.joinAvatar)})</div>
                <div class="emoji-grid">
                  ${PLAYER_AVATARS.map(
                    (em) => `<button type="button" class="emoji-btn ${state.joinAvatar === em ? 'selected' : ''}" data-join-avatar="${em}">${em}</button>`
                  ).join('')}
                </div>
                ${
                  state.joinGameInfo?.options?.friendlyNames
                    ? `<button type="button" id="btn-auto-nick" class="btn btn-gold">🎲 Gerar Nickname Aleatório</button>
                       <div style="font-size:12px;color:#666;font-weight:700;">Modo de nomes amigáveis ativo</div>`
                    : `<input
                        id="input-nickname"
                        class="join-input"
                        type="text"
                        maxlength="20"
                        placeholder="Nickname"
                        autofocus
                      />
                      <button type="submit" class="btn btn-primary">OK, vamos lá!</button>`
                }
                <button type="button" id="btn-back-pin" class="btn btn-sm" style="background:#eee;color:#333;">← Mudar PIN</button>
              </form>
            `
          }
        </div>

        <div class="join-footer">
          ${
            state.adminUser
              ? `<button data-nav="library">📚 Biblioteca &amp; Apresentar</button>
                 <button data-nav="creator">✨ Criar Novo Quiz</button>
                 <button data-nav="reports">📊 Ver Relatórios</button>`
              : `<button data-nav="login">🔐 Acesso Administrador</button>`
          }
        </div>
      </main>
    `;
  }

  // ==================== PLAYER LIVE VIEW ====================
  function renderPlayerView() {
    const ps = state.playerSession;
    if (!ps) return '';

    const topbar = `
      <div class="player-topbar">
        <div>PIN: ${esc(ps.pin)} · <strong>${esc(ps.avatar || '🦊')} ${esc(ps.nickname)}</strong> ${ps.team ? `(${esc(ps.team)})` : ''}</div>
        <div class="player-score-pill">${ps.score || 0} pts</div>
      </div>
    `;

    if (ps.phase === 'lobby') {
      return `
        <div class="player-shell">
          ${topbar}
          <div class="player-center-screen">
            <div style="font-size:56px;">${esc(ps.avatar || '🦊')}</div>
            <h1 style="font-size:32px;font-weight:900;">Estás dentro!</h1>
            <p style="font-size:18px;opacity:0.9;">Vês o teu nome e figura no ecrã principal?</p>
            <div style="background:rgba(255,255,255,0.16);padding:12px 24px;border-radius:10px;font-weight:800;font-size:22px;border:2px solid var(--gold-bright);">
              ${esc(ps.avatar || '🦊')} ${esc(ps.nickname)}
            </div>
            ${
              state.editingProfile
                ? `<div class="join-card" style="max-width:360px;margin-top:8px;">
                     ${state.profileError ? `<div class="error-banner">${esc(state.profileError)}</div>` : ''}
                     <div class="emoji-library-label">Biblioteca de Emojis (${esc(state.draftAvatar)})</div>
                     <div class="emoji-grid">
                       ${PLAYER_AVATARS.map(
                         (em) => `<button type="button" class="emoji-btn ${state.draftAvatar === em ? 'selected' : ''}" data-draft-avatar="${em}">${em}</button>`
                       ).join('')}
                     </div>
                     <input id="input-profile-nick" class="join-input" type="text" maxlength="20" value="${esc(state.draftNickname)}" placeholder="Novo nickname" />
                     <div style="display:flex;gap:8px;">
                       <button type="button" id="btn-cancel-profile" class="btn btn-sm" style="flex:1;background:#eee;color:#333;">Cancelar</button>
                       <button type="button" id="btn-save-profile" class="btn btn-gold btn-sm" style="flex:1;">Guardar</button>
                     </div>
                   </div>`
                : `<button id="btn-edit-profile" class="btn btn-gold btn-sm" style="margin-top:8px;">✏️ Alterar Nome e Figura</button>`
            }
            <button id="btn-player-leave" class="btn btn-ghost btn-sm" style="margin-top:16px;">Sair do Jogo</button>
          </div>
        </div>
      `;
    }

    if (ps.phase === 'question_intro') {
      return `
        <div class="player-shell">
          ${topbar}
          <div class="player-center-screen">
            <div style="font-size:16px;font-weight:800;color:var(--gold-bright);">
              Pergunta ${(ps.questionIndex ?? 0) + 1} de ${ps.totalQuestions}
            </div>
            <h1 style="font-size:34px;font-weight:900;">Prepara-te!</h1>
            <p style="font-size:18px;opacity:0.9;">Olha para o ecrã do anfitrião...</p>
          </div>
        </div>
      `;
    }

    if (ps.phase === 'question') {
      if (ps.answeredCurrent) {
        return `
          <div class="player-shell">
            ${topbar}
            <div class="player-center-screen">
              <div style="font-size:52px;">⏳</div>
              <h1 style="font-size:30px;font-weight:900;">Resposta enviada!</h1>
              <p style="font-size:17px;opacity:0.9;">A aguardar que os outros jogadores respondam...</p>
            </div>
          </div>
        `;
      }

      const q = ps.currentQuestion;
      if (q && (q.type === 'type_answer' || q.type === 'word_cloud')) {
        const isCloud = q.type === 'word_cloud';
        return `
          <div class="player-shell">
            ${topbar}
            <div class="player-center-screen">
              <div style="font-weight:800;color:var(--gold-bright);">Tempo: <span id="player-timer-val">${state.playerSecondsLeft}</span>s</div>
              <h2 style="font-size:24px;font-weight:900;max-width:560px;">${esc(q.title)}</h2>
              <form id="form-type-answer" class="join-card" style="max-width:400px;">
                <input id="input-type-answer" class="join-input" type="text" maxlength="60" placeholder="${isCloud ? 'Escreve uma palavra ou ideia...' : 'Escreve a tua resposta...'}" autofocus />
                <button type="submit" class="btn btn-gold">${isCloud ? '☁️ Enviar para a Nuvem' : 'Submeter Resposta'}</button>
              </form>
            </div>
          </div>
        `;
      }

      const count = q?.optionCount || 4;
      const opts = q?.options || [];
      return `
        <div class="player-shell">
          ${topbar}
          <div style="padding:10px 20px;display:flex;justify-content:space-between;align-items:center;background:rgba(0,0,0,0.2);">
            <span style="font-weight:800;">Pergunta ${(ps.questionIndex ?? 0) + 1}/${ps.totalQuestions}</span>
            <span style="font-weight:900;color:var(--gold-bright);">⏱ <span id="player-timer-val">${state.playerSecondsLeft}</span>s</span>
          </div>
          <div class="player-controller-grid" style="grid-template-columns: ${count <= 2 ? '1fr 1fr' : count > 4 ? 'repeat(auto-fit, minmax(150px, 1fr))' : 'repeat(2, 1fr)'};">
            ${Array.from({ length: count })
              .map(
                (_, idx) => `
              <button class="player-btn opt-${idx % 12}" data-answer-idx="${idx}">
                <span class="shape-icon" style="width:48px;height:48px;">${SHAPES[idx % SHAPES.length]}</span>
                ${opts[idx]?.text ? `<span style="font-size:15px;opacity:0.95;">${esc(opts[idx].text)}</span>` : ''}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    if (ps.phase === 'question_results') {
      const res = ps.lastResult || {};
      const isPoll = res.questionType === 'poll';
      const isCloud = res.questionType === 'word_cloud';
      const noPoints = isPoll || isCloud;
      const cls = noPoints ? '' : res.correct ? 'feedback-screen-correct' : 'feedback-screen-wrong';
      return `
        <div class="player-shell ${cls}">
          ${topbar}
          <div class="player-center-screen">
            <div style="font-size:64px;">${isCloud ? '☁️' : isPoll ? '📊' : res.correct ? '✅' : '❌'}</div>
            <h1 style="font-size:36px;font-weight:900;">
              ${isCloud ? 'Palavra enviada!' : isPoll ? 'Voto registado!' : res.correct ? 'Correto!' : res.answered ? 'Incorreto!' : 'Tempo esgotado!'}
            </h1>
            ${
              res.correct && !noPoints
                ? `<div style="background:rgba(0,0,0,0.3);padding:12px 28px;border-radius:10px;font-size:26px;font-weight:900;">+ ${res.earned} pontos</div>`
                : ''
            }
            ${
              res.streak > 1
                ? `<div style="font-size:18px;font-weight:800;color:var(--gold-bright);">🔥 Sequência de ${res.streak} respostas certas!</div>`
                : ''
            }
            ${
              !res.correct && !noPoints && res.correctAnswers?.length
                ? `<div style="font-size:15px;opacity:0.9;">Resposta certa: <strong>${esc(res.correctAnswers.join(', '))}</strong></div>`
                : ''
            }
            <div style="margin-top:8px;font-size:17px;font-weight:700;">
              Estás em <strong>${res.rank}º lugar</strong> de ${res.totalPlayers} jogadores
            </div>
          </div>
        </div>
      `;
    }

    if (ps.phase === 'scoreboard') {
      const sb = ps.scoreboardInfo || {};
      return `
        <div class="player-shell">
          ${topbar}
          <div class="player-center-screen">
            <div style="font-size:48px;">🏆</div>
            <h1 style="font-size:34px;font-weight:900;">${sb.rank || 1}º Lugar</h1>
            <p style="font-size:20px;font-weight:800;color:var(--gold-bright);">${ps.score} pontos</p>
            ${
              sb.leaderGap > 0
                ? `<p style="opacity:0.85;">A ${sb.leaderGap} pontos do 1º lugar</p>`
                : `<p style="color:var(--gold-bright);font-weight:800;">Estás na liderança!</p>`
            }
          </div>
        </div>
      `;
    }

    if (ps.phase === 'podium') {
      const pod = ps.podiumInfo || {};
      const medal = pod.rank === 1 ? '🥇' : pod.rank === 2 ? '🥈' : pod.rank === 3 ? '🥉' : '🎖️';
      return `
        <div class="player-shell">
          ${topbar}
          <div class="player-center-screen">
            <div style="font-size:72px;">${medal}</div>
            <h1 style="font-size:38px;font-weight:900;">${pod.rank}º Lugar!</h1>
            <div style="font-size:24px;font-weight:900;color:var(--gold-bright);">${pod.score} pontos</div>
            <p style="font-size:16px;opacity:0.9;">
              Acertaste ${pod.correctCount} de ${pod.totalQuestions} perguntas · Melhor sequência: 🔥 ${pod.bestStreak}
            </p>
            <button id="btn-player-leave" class="btn btn-gold" style="margin-top:16px;">Jogar Outro Quiz</button>
          </div>
        </div>
      `;
    }

    return '';
  }

  // ==================== HOST LIVE VIEW ====================
  function renderHostView() {
    const hs = state.hostSession;
    if (!hs) return '';

    const joinUrl = `${window.location.origin}/?pin=${hs.pin}`;
    const muted = window.GoldenSound.isMuted();

    if (hs.phase === 'lobby') {
      return `
        <div class="host-shell">
          <div class="host-pin-bar">
            <div style="text-align:left;">
              <div style="font-size:14px;font-weight:700;opacity:0.85;">Entra em</div>
              <div style="font-size:22px;font-weight:900;color:var(--gold-bright);">${esc(window.location.host)}</div>
              <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn btn-ghost btn-sm" id="btn-copy-pin">📋 Copiar Link</button>
                <button class="btn btn-ghost btn-sm" id="btn-toggle-qr">${state.hostShowQR ? 'Ocultar QR' : '📱 Código QR'}</button>
                <button class="btn btn-gold btn-sm" id="btn-zoom-qr">🔍 Ampliar QR</button>
              </div>
            </div>
            <div class="pin-box">
              <div class="pin-box-label">PIN do Jogo</div>
              <div class="pin-box-value">${esc(hs.pin.slice(0, 3))} ${esc(hs.pin.slice(3))}</div>
            </div>
            ${state.hostShowQR ? `<div id="qr-preview-box" style="cursor:pointer;" title="Clica para ampliar o QR Code">${window.GoldenQR.renderSvg(joinUrl, 128)}</div>` : ''}
          </div>

          <div class="lobby-controls">
            <div style="display:flex;align-items:center;gap:12px;">
              <span class="player-count-pill">👥 ${hs.players.length} Jogadores</span>
              <span style="font-weight:800;font-size:18px;">${esc(hs.kahootTitle)}</span>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button class="btn btn-ghost" id="btn-host-sound">${muted ? '🔇' : '🔊'}</button>
              <button class="btn btn-ghost" id="btn-host-lock">${hs.locked ? '🔒 Desbloquear' : '🔓 Bloquear'}</button>
              <button class="btn btn-gold" id="btn-host-start" ${hs.players.length === 0 ? 'disabled' : ''}>
                ▶ Começar (${hs.totalQuestions} perguntas)
              </button>
              <button class="btn btn-red" id="btn-host-cancel">✕ Cancelar Apresentação</button>
            </div>
          </div>

          <div class="lobby-players">
            ${
              hs.players.length === 0
                ? `<div style="margin:auto;text-align:center;opacity:0.8;">
                     <h2 style="font-size:26px;font-weight:900;">À espera de jogadores...</h2>
                     <p style="margin-top:8px;">Partilha o PIN <strong>${esc(hs.pin)}</strong> ou abre outro separador em <a href="/?pin=${esc(hs.pin)}" target="_blank" style="color:var(--gold-bright);">/?pin=${esc(hs.pin)}</a></p>
                   </div>`
                : hs.players
                    .map(
                      (p) => `
                  <div class="player-chip ${p.connected ? '' : 'offline'}" data-kick-id="${esc(p.id)}" title="Clica para remover jogador">
                    <span>${esc(p.avatar || '🦊')} ${esc(p.nickname)}</span>
                    ${p.team ? `<span style="font-size:12px;opacity:0.85;">(${esc(p.team)})</span>` : ''}
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>
        ${
          state.hostZoomQR
            ? `<div class="modal-backdrop" id="qr-zoom-backdrop">
                 <div class="modal-card" style="max-width:460px;align-items:center;text-align:center;">
                   <h2 style="font-size:22px;font-weight:900;color:var(--purple-dark);">Entra no GOLDEN-Kahoot!</h2>
                   <div style="font-size:15px;font-weight:800;color:#666;">Aponta a câmara para o QR Code</div>
                   <div style="padding:10px;background:#fff;border-radius:14px;box-shadow:var(--shadow-md);max-width:100%;">
                     ${window.GoldenQR.renderSvg(joinUrl, 340)}
                   </div>
                   <div style="font-size:28px;font-weight:900;letter-spacing:3px;color:var(--purple-dark);">
                     PIN: ${esc(hs.pin.slice(0, 3))} ${esc(hs.pin.slice(3))}
                   </div>
                   <div style="font-size:13px;color:#666;word-break:break-all;">${esc(joinUrl)}</div>
                   <button class="btn btn-primary" id="btn-close-zoom-qr">Fechar</button>
                 </div>
               </div>`
            : ''
        }
      `;
    }

    if (hs.phase === 'question_intro') {
      const q = hs.currentQuestion || {};
      return `
        <div class="host-shell">
          <div class="player-center-screen">
            <div style="background:rgba(0,0,0,0.3);padding:8px 20px;border-radius:20px;font-weight:800;color:var(--gold-bright);">
              Pergunta ${hs.questionIndex + 1} de ${hs.totalQuestions}
              ${q.points === 2000 ? ' · ⚡ PONTOS A DOBRAR' : q.points === 0 ? ' · 📊 SONDAGEM' : ''}
            </div>
            <h1 style="font-size:clamp(28px,4vw,46px);font-weight:900;max-width:850px;">${esc(q.title)}</h1>
            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
              <button id="btn-host-prev" class="btn btn-ghost btn-sm">⬅ Recuar</button>
              <button id="btn-host-skip" class="btn btn-ghost btn-sm">Avançar já →</button>
              <button id="btn-host-cancel" class="btn btn-red btn-sm">✕ Cancelar Apresentação</button>
            </div>
          </div>
        </div>
      `;
    }

    if (hs.phase === 'question') {
      const q = hs.currentQuestion || {};
      return `
        <div class="host-shell">
          <div class="host-question-screen">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <span style="font-weight:800;">PIN: ${esc(hs.pin)} · Pergunta ${hs.questionIndex + 1}/${hs.totalQuestions}</span>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button id="btn-host-prev" class="btn btn-ghost btn-sm">⬅ Recuar</button>
                <button id="btn-host-skip" class="btn btn-ghost btn-sm">Saltar / Terminar Tempo →</button>
                <button id="btn-host-end" class="btn btn-ghost btn-sm">Terminar Jogo</button>
                <button id="btn-host-cancel" class="btn btn-red btn-sm">✕ Cancelar</button>
              </div>
            </div>

            <div class="question-header-card">
              <div class="question-meta">
                ${q.type === 'true_false' ? 'Verdadeiro ou Falso' : q.type === 'type_answer' ? 'Resposta Escrita' : q.type === 'poll' ? 'Sondagem' : q.type === 'word_cloud' ? '☁️ Nuvem de Palavras' : 'Quiz'}
                ${q.points === 2000 ? ' · ⚡ Pontos a Dobrar!' : ''}
              </div>
              <div class="question-title">${esc(q.title)}</div>
            </div>

            <div class="question-middle">
              <div class="timer-circle" id="host-timer-val">${state.hostSecondsLeft}</div>
              ${q.imageUrl ? `<img src="${esc(q.imageUrl)}" alt="Imagem da pergunta" class="question-image" />` : '<div></div>'}
              <div class="answers-counter-box">
                <div class="answers-counter-num">${hs.answeredCount || 0}</div>
                <div style="font-size:13px;font-weight:800;">Respostas</div>
              </div>
            </div>

            ${
              q.type === 'type_answer' || q.type === 'word_cloud'
                ? `<div class="question-header-card" style="background:rgba(255,255,255,0.14);color:#fff;">
                     <h3 style="font-size:22px;">${q.type === 'word_cloud' ? '☁️ Os jogadores estão a enviar palavras para a Nuvem...' : 'Os jogadores estão a escrever a resposta nos seus dispositivos...'}</h3>
                   </div>`
                : `<div class="options-grid" style="${(q.options || []).length > 4 ? 'grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));' : ''}">
                     ${(q.options || [])
                       .map(
                         (opt, idx) => `
                       <div class="option-tile opt-${idx % 12}">
                         <span class="shape-icon">${SHAPES[idx % SHAPES.length]}</span>
                         <span>${esc(opt.text)}</span>
                       </div>
                     `
                       )
                       .join('')}
                   </div>`
            }
          </div>
        </div>
      `;
    }

    if (hs.phase === 'question_results') {
      const q = hs.currentQuestion || {};
      const res = state.hostResults || {};
      const counts = res.counts || [];
      const maxCount = Math.max(1, ...counts);
      const correctIndices = new Set(res.correctIndices || []);

      return `
        <div class="host-shell">
          <div class="host-question-screen">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <span style="font-weight:800;">Resultados · Pergunta ${hs.questionIndex + 1}/${hs.totalQuestions}</span>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button id="btn-host-prev" class="btn btn-ghost btn-sm">⬅ Recuar</button>
                <button id="btn-host-next" class="btn btn-gold">
                  ${res.isLastQuestion ? '🏆 Ver Pódio Final →' : 'Seguinte (Classificação) →'}
                </button>
                <button id="btn-host-cancel" class="btn btn-red btn-sm">✕ Cancelar</button>
              </div>
            </div>

            <div class="question-header-card">
              <div class="question-title">${esc(q.title)}</div>
              <div style="margin-top:8px;font-weight:800;color:#46178f;">
                ${q.type === 'word_cloud' ? `${res.totalAnswered || 0} palavras enviadas` : `${res.correctPlayers || 0} de ${res.totalAnswered || 0} acertaram`}
              </div>
            </div>

            ${
              q.type === 'word_cloud'
                ? (() => {
                    const wc = res.wordCounts || [];
                    const maxW = Math.max(1, ...wc.map((w) => w.count));
                    return `
                      <div class="word-cloud-box">
                        ${
                          wc.length === 0
                            ? '<p style="opacity:0.8;">Nenhuma palavra enviada.</p>'
                            : wc
                                .map((w, i) => {
                                  const fontSize = Math.round(16 + (w.count / maxW) * 24);
                                  return `<span class="word-cloud-pill ${i === 0 ? 'top' : ''}" style="font-size:${fontSize}px;">${esc(w.word)} <span style="opacity:0.8;font-size:14px;">(${w.count})</span></span>`;
                                })
                                .join('')
                        }
                      </div>
                      <div class="scoreboard-list">
                        ${wc
                          .map(
                            (w, i) => `
                          <div class="scoreboard-row ${i === 0 ? 'top-1' : ''}">
                            <span>#${i + 1} ${esc(w.word)}</span>
                            <span>${w.count} ${w.count === 1 ? 'vez' : 'vezes'}</span>
                          </div>
                        `
                          )
                          .join('')}
                      </div>
                    `;
                  })()
                : q.type === 'type_answer'
                ? `<div class="question-header-card" style="background:rgba(255,255,255,0.14);color:#fff;">
                     <div style="font-size:14px;font-weight:800;color:var(--gold-bright);">RESPOSTAS ACEITES</div>
                     <div style="font-size:28px;font-weight:900;margin:8px 0;">${esc((res.acceptedAnswers || []).join(' / '))}</div>
                   </div>`
                : `
                  <div class="results-bars">
                    ${counts
                      .map((c, idx) => {
                        const pct = Math.round((c / maxCount) * 100);
                        const isCorr = correctIndices.has(idx);
                        return `
                          <div class="result-bar-col">
                            <div class="result-bar-count">${c} ${isCorr ? '✅' : ''}</div>
                            <div class="result-bar-fill opt-${idx % 12}" style="height:${Math.max(10, pct)}%;"></div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                  <div class="options-grid" style="${(q.options || []).length > 4 ? 'grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));' : ''}">
                    ${(q.options || [])
                      .map((opt, idx) => {
                        const isCorr = q.type === 'poll' || correctIndices.has(idx);
                        return `
                          <div class="option-tile opt-${idx % 12} ${isCorr ? 'correct-highlight' : 'dimmed'}">
                            <span class="shape-icon">${SHAPES[idx % SHAPES.length]}</span>
                            <span style="flex:1;">${esc(opt.text)}</span>
                            ${correctIndices.has(idx) ? '<span>✅</span>' : ''}
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
            }
          </div>
        </div>
      `;
    }

    if (hs.phase === 'scoreboard') {
      const sb = state.hostScoreboard || {};
      const board = (sb.leaderboard || []).slice(0, 6);
      return `
        <div class="host-shell">
          <div class="host-question-screen">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <h1 style="font-size:32px;font-weight:900;">🏆 Classificação</h1>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button id="btn-host-prev" class="btn btn-ghost btn-sm">⬅ Recuar</button>
                <button id="btn-host-next" class="btn btn-gold">Próxima Pergunta →</button>
                <button id="btn-host-cancel" class="btn btn-red btn-sm">✕ Cancelar</button>
              </div>
            </div>
            <div class="scoreboard-list">
              ${board
                .map(
                  (p, idx) => `
                <div class="scoreboard-row ${idx === 0 ? 'top-1' : ''}">
                  <span>#${idx + 1} ${esc(p.avatar || '🦊')} ${esc(p.nickname)} ${p.streak > 1 ? `🔥${p.streak}` : ''}</span>
                  <span>${p.score} pts</span>
                </div>
              `
                )
                .join('')}
            </div>
            ${
              (sb.teamLeaderboard || []).length > 0
                ? `<div style="margin-top:20px;">
                     <h3 style="text-align:center;margin-bottom:10px;">Classificação por Equipas (Média)</h3>
                     <div class="scoreboard-list">
                       ${sb.teamLeaderboard
                         .map(
                           (t, i) => `<div class="scoreboard-row"><span>#${i + 1} ${esc(t.team)} (${t.members})</span><span>${t.avgScore} pts</span></div>`
                         )
                         .join('')}
                     </div>
                   </div>`
                : ''
            }
          </div>
        </div>
      `;
    }

    if (hs.phase === 'podium') {
      const pod = state.hostPodium || {};
      const board = pod.leaderboard || [];
      const first = board[0];
      const second = board[1];
      const third = board[2];
      return `
        <div class="host-shell">
          <div class="host-question-screen" style="text-align:center;">
            <h1 style="font-size:40px;font-weight:900;color:var(--gold-bright);">🏆 Pódio Final!</h1>
            <p style="font-size:18px;font-weight:700;">${esc(hs.kahootTitle)}</p>

            <div class="podium-stage">
              <div class="podium-col">
                <div class="podium-name">${second ? `${esc(second.avatar || '🦊')} ${esc(second.nickname)}` : '—'}</div>
                <div class="podium-block podium-2">
                  <div style="font-size:34px;">🥈</div>
                  <div>${second ? `${second.score} pts` : ''}</div>
                </div>
              </div>
              <div class="podium-col">
                <div class="podium-name" style="color:var(--gold-bright);font-size:24px;">${first ? `${esc(first.avatar || '🦊')} ${esc(first.nickname)}` : '—'}</div>
                <div class="podium-block podium-1">
                  <div style="font-size:44px;">🥇</div>
                  <div style="font-size:22px;">${first ? `${first.score} pts` : ''}</div>
                </div>
              </div>
              <div class="podium-col">
                <div class="podium-name">${third ? `${esc(third.avatar || '🦊')} ${esc(third.nickname)}` : '—'}</div>
                <div class="podium-block podium-3">
                  <div style="font-size:32px;">🥉</div>
                  <div>${third ? `${third.score} pts` : ''}</div>
                </div>
              </div>
            </div>

            <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:16px;">
              <button id="btn-host-prev" class="btn btn-ghost">⬅ Recuar</button>
              <button class="btn btn-gold" data-nav="reports">📊 Ver Relatório Guardado</button>
              <button class="btn btn-ghost" data-nav="library">📚 Voltar à Biblioteca</button>
            </div>
          </div>
        </div>
      `;
    }

    return '';
  }

  // ==================== LIBRARY VIEW ====================
  function renderLibraryView() {
    const cats = ['Todas', ...new Set(state.kahoots.map((k) => k.category || 'Geral'))];
    const filtered = state.kahoots.filter((k) => {
      const matchCat = state.selectedCategory === 'Todas' || k.category === state.selectedCategory;
      const q = state.searchQuery.trim().toLowerCase();
      const matchSearch =
        !q || k.title.toLowerCase().includes(q) || (k.description || '').toLowerCase().includes(q);
      return matchCat && matchSearch;
    });

    return `
      ${renderNavbar()}
      <main class="container">
        <div class="page-header">
          <div>
            <h1 class="page-title">Biblioteca GOLDEN-Kahoot</h1>
            <p style="opacity:0.85;margin-top:4px;">Apresenta um quiz ao vivo, pratica a solo ou cria o teu próprio desafio. <span style="color:var(--gold-bright);font-weight:700;">💾 Guardado automaticamente (Servidor + Local)</span></p>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button class="btn btn-ghost" id="btn-export-library">⬇️ Exportar Biblioteca</button>
            <label class="btn btn-ghost" style="cursor:pointer;">
              📥 Importar JSON
              <input type="file" id="input-import-json" accept=".json" style="display:none;" />
            </label>
            <button class="btn btn-gold" id="btn-new-kahoot">+ Criar GOLDEN-Kahoot</button>
          </div>
        </div>

        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:24px;">
          <input id="input-search-kahoots" class="form-control" style="max-width:340px;flex:1;" placeholder="Pesquisar quizzes..." value="${esc(state.searchQuery)}" />
          <select id="select-cat-filter" class="form-control" style="max-width:200px;">
            ${cats.map((c) => `<option value="${esc(c)}" ${c === state.selectedCategory ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>

        <div class="card-grid">
          ${filtered
            .map(
              (k) => `
            <div class="kahoot-card">
              <div class="kahoot-card-banner" style="background: linear-gradient(135deg, ${esc(k.coverColor || '#46178f')}, #25076b);">
                <span class="kahoot-badge">${esc(k.category || 'Geral')}</span>
                <span class="kahoot-badge">${k.questions.length} perguntas</span>
              </div>
              <div class="kahoot-card-body">
                <div class="kahoot-card-title">${esc(k.title)}</div>
                <div class="kahoot-card-desc">${esc(k.description || 'Sem descrição.')}</div>
              </div>
              <div class="kahoot-card-actions">
                <button class="btn btn-green btn-sm" data-host-id="${esc(k.id)}">▶ Apresentar</button>
                <button class="btn btn-blue btn-sm" data-solo-id="${esc(k.id)}">🎯 Solo</button>
                <button class="btn btn-sm" style="background:#e5e5e5;color:#333;" data-edit-id="${esc(k.id)}">✏️ Editar</button>
                <button class="btn btn-sm" style="background:#e5e5e5;color:#333;" data-dup-id="${esc(k.id)}">📄</button>
                <button class="btn btn-sm" style="background:#e5e5e5;color:#333;" data-export-id="${esc(k.id)}" title="Exportar JSON">⬇️</button>
                <button class="btn btn-red btn-sm" data-del-id="${esc(k.id)}">🗑️</button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      </main>
      ${renderHostLaunchModal()}
    `;
  }

  function renderHostLaunchModal() {
    const k = state.hostModalKahoot;
    if (!k) return '';
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2 style="font-size:22px;font-weight:900;">Apresentar: ${esc(k.title)}</h2>
          <p style="font-size:14px;color:#666;">Configura as opções do jogo ao vivo antes de gerar o PIN:</p>
          <label style="display:flex;align-items:center;gap:10px;font-weight:700;cursor:pointer;">
            <input type="checkbox" id="opt-friendly-names" /> Gerador de Nicknames Amigáveis
          </label>
          <label style="display:flex;align-items:center;gap:10px;font-weight:700;cursor:pointer;">
            <input type="checkbox" id="opt-rand-q" /> Baralhar ordem das perguntas
          </label>
          <label style="display:flex;align-items:center;gap:10px;font-weight:700;cursor:pointer;">
            <input type="checkbox" id="opt-rand-a" /> Baralhar ordem das respostas
          </label>
          <label style="display:flex;align-items:center;gap:10px;font-weight:700;cursor:pointer;">
            <input type="checkbox" id="opt-team-mode" /> Modo por Equipas
          </label>
          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px;">
            <button class="btn btn-sm" style="background:#eee;color:#333;" id="btn-cancel-host-modal">Cancelar</button>
            <button class="btn btn-green" id="btn-confirm-host-modal">🚀 Criar Sala &amp; Gerar PIN</button>
          </div>
        </div>
      </div>
    `;
  }

  // ==================== SOLO PRACTICE VIEW ====================
  function renderSoloView() {
    const ss = state.soloSession;
    if (!ss) return '';
    const q = ss.kahoot.questions[ss.index];

    if (ss.finished) {
      return `
        ${renderNavbar()}
        <div class="player-center-screen">
          <div style="font-size:64px;">🏆</div>
          <h1 style="font-size:36px;font-weight:900;">Prática Solo Concluída!</h1>
          <div style="font-size:26px;font-weight:900;color:var(--gold-bright);">${ss.score} pontos</div>
          <p style="font-size:18px;">Acertaste ${ss.correct} de ${ss.kahoot.questions.length} perguntas.</p>
          <div style="display:flex;gap:12px;margin-top:16px;">
            <button class="btn btn-gold" data-nav="library">Voltar à Biblioteca</button>
          </div>
        </div>
      `;
    }

    if (ss.feedback) {
      return `
        <div class="player-shell ${ss.feedback.correct ? 'feedback-screen-correct' : 'feedback-screen-wrong'}">
          <div class="player-topbar">
            <div>Modo Solo · ${esc(ss.kahoot.title)}</div>
            <div class="player-score-pill">${ss.score} pts</div>
          </div>
          <div class="player-center-screen">
            <div style="font-size:60px;">${ss.feedback.correct ? '✅' : '❌'}</div>
            <h1 style="font-size:34px;font-weight:900;">${ss.feedback.correct ? 'Correto!' : 'Incorreto!'}</h1>
            ${ss.feedback.earned > 0 ? `<div style="font-size:22px;font-weight:900;">+${ss.feedback.earned} pts</div>` : ''}
            <button id="btn-solo-next" class="btn btn-gold" style="margin-top:16px;">
              ${ss.index + 1 >= ss.kahoot.questions.length ? 'Ver Resultado Final →' : 'Próxima Pergunta →'}
            </button>
          </div>
        </div>
      `;
    }

    return `
      <div class="player-shell">
        <div class="player-topbar">
          <div>Modo Solo · Pergunta ${ss.index + 1}/${ss.kahoot.questions.length}</div>
          <div style="display:flex;gap:10px;align-items:center;">
            <span class="player-score-pill">${ss.score} pts</span>
            <button class="btn btn-ghost btn-sm" data-nav="library">Sair</button>
          </div>
        </div>
        <div class="host-question-screen">
          <div class="question-header-card">
            <div class="question-title">${esc(q.title)}</div>
          </div>
          ${
            q.type === 'type_answer'
              ? `<form id="form-solo-type" class="join-card" style="margin:auto;max-width:420px;">
                   <input id="input-solo-type" class="join-input" type="text" placeholder="Escreve a resposta..." autofocus />
                   <button type="submit" class="btn btn-gold">Responder</button>
                 </form>`
              : `<div class="options-grid">
                   ${(q.options || [])
                     .map(
                       (o, idx) => `
                     <button class="option-tile opt-${idx}" style="border:none;cursor:pointer;" data-solo-ans="${idx}">
                       <span class="shape-icon">${SHAPES[idx]}</span>
                       <span>${esc(o.text)}</span>
                     </button>
                   `
                     )
                     .join('')}
                 </div>`
          }
        </div>
      </div>
    `;
  }

  // ==================== CREATOR VIEW ====================
  function renderCreatorView() {
    const k = state.editorKahoot;
    const q = k.questions[state.editorQIndex] || k.questions[0];

    return `
      ${renderNavbar()}
      <main class="container">
        <div class="page-header">
          <h1 class="page-title">${k.id ? 'Editar GOLDEN-Kahoot' : 'Criar Novo GOLDEN-Kahoot'}</h1>
          <div style="display:flex;gap:10px;">
            <button class="btn btn-ghost" data-nav="library">Cancelar</button>
            <button class="btn btn-gold" id="btn-save-kahoot">💾 Guardar Quiz</button>
          </div>
        </div>

        <div class="creator-main" style="margin-bottom:20px;">
          <div class="form-row">
            <div class="form-group" style="flex:2;">
              <label>Título do Quiz</label>
              <input id="ed-k-title" class="form-control" value="${esc(k.title)}" />
            </div>
            <div class="form-group">
              <label>Categoria</label>
              <input id="ed-k-cat" class="form-control" value="${esc(k.category || 'Geral')}" />
            </div>
            <div class="form-group" style="max-width:120px;">
              <label>Cor Capa</label>
              <input id="ed-k-color" type="color" class="form-control" style="height:44px;padding:4px;" value="${esc(k.coverColor || '#46178f')}" />
            </div>
          </div>
          <div class="form-group">
            <label>Descrição</label>
            <input id="ed-k-desc" class="form-control" value="${esc(k.description || '')}" placeholder="Breve descrição do quiz..." />
          </div>
        </div>

        <div class="creator-layout">
          <aside class="creator-sidebar">
            <div style="font-weight:900;margin-bottom:4px;">Perguntas (${k.questions.length})</div>
            ${k.questions
              .map(
                (item, idx) => `
              <div class="q-thumb ${idx === state.editorQIndex ? 'active' : ''}" data-select-q="${idx}">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${idx + 1}. ${esc(item.title)}</span>
                ${
                  k.questions.length > 1
                    ? `<button class="btn btn-red btn-sm" style="padding:2px 7px;" data-del-q="${idx}">✕</button>`
                    : ''
                }
              </div>
            `
              )
              .join('')}
            <button class="btn btn-gold" id="btn-add-question">+ Adicionar Pergunta</button>
          </aside>

          <section class="creator-main">
            <div class="form-row">
              <div class="form-group">
                <label>Tipo de Pergunta</label>
                <select id="ed-q-type" class="form-control">
                  <option value="quiz" ${q.type === 'quiz' ? 'selected' : ''}>Quiz (Escolha Múltipla)</option>
                  <option value="true_false" ${q.type === 'true_false' ? 'selected' : ''}>Verdadeiro ou Falso</option>
                  <option value="type_answer" ${q.type === 'type_answer' ? 'selected' : ''}>Resposta Escrita</option>
                  <option value="poll" ${q.type === 'poll' ? 'selected' : ''}>Sondagem (Sem pontos)</option>
                  <option value="word_cloud" ${q.type === 'word_cloud' ? 'selected' : ''}>☁️ Nuvem de Palavras (Livre)</option>
                </select>
              </div>
              <div class="form-group">
                <label>Tempo Limite</label>
                <select id="ed-q-time" class="form-control">
                  ${[5, 10, 15, 20, 30, 45, 60, 90, 120]
                    .map((t) => `<option value="${t}" ${Number(q.timeLimit) === t ? 'selected' : ''}>${t} segundos</option>`)
                    .join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Pontos</label>
                <select id="ed-q-points" class="form-control" ${q.type === 'poll' || q.type === 'word_cloud' ? 'disabled' : ''}>
                  <option value="1000" ${Number(q.points) === 1000 ? 'selected' : ''}>Padrão (1000)</option>
                  <option value="2000" ${Number(q.points) === 2000 ? 'selected' : ''}>Dobro (2000)</option>
                  <option value="0" ${Number(q.points) === 0 ? 'selected' : ''}>Sem pontos (0)</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label>Texto da Pergunta</label>
              <input id="ed-q-title" class="form-control" style="font-size:18px;font-weight:800;" value="${esc(q.title)}" />
            </div>

            <div class="form-group">
              <label>URL de Imagem (opcional)</label>
              <input id="ed-q-image" class="form-control" value="${esc(q.imageUrl || '')}" placeholder="https://..." />
            </div>

            ${
              q.type === 'word_cloud'
                ? `<div style="background:#f5f0ff;border:2px dashed #46178f;border-radius:10px;padding:16px;color:#25076b;font-weight:700;">
                     ☁️ <strong>Modo Nuvem de Palavras:</strong> Os jogadores escrevem livremente uma palavra ou expressão curta. As palavras iguais são contadas automaticamente (sem distinção de maiúsculas) e apresentadas por ordem descendente de frequência.
                   </div>`
                : q.type === 'type_answer'
                ? `<div class="form-group">
                     <label>Respostas Aceites (separadas por vírgula, sem distinção de maiúsculas)</label>
                     <input id="ed-q-accepted" class="form-control" value="${esc((q.acceptedAnswers || []).join(', '))}" />
                   </div>`
                : `<div class="editor-options-grid">
                     ${(q.options || [])
                       .map(
                         (opt, idx) => `
                       <div class="editor-option-card opt-${idx % 12}">
                         <span class="shape-icon">${SHAPES[idx % SHAPES.length]}</span>
                         <input type="text" data-opt-text="${idx}" value="${esc(opt.text)}" placeholder="Opção ${idx + 1}" />
                         ${
                           q.type !== 'poll'
                             ? `<label style="display:flex;align-items:center;gap:4px;font-size:12px;font-weight:800;cursor:pointer;">
                                  <input type="checkbox" data-opt-correct="${idx}" ${opt.correct ? 'checked' : ''} /> Certa
                                </label>`
                             : ''
                         }
                         ${
                           q.type !== 'true_false' && (q.options || []).length > 2
                             ? `<button type="button" class="btn btn-sm" style="background:rgba(0,0,0,0.3);color:#fff;padding:4px 8px;" data-del-opt="${idx}" title="Remover opção">✕</button>`
                             : ''
                         }
                       </div>
                     `
                       )
                       .join('')}
                   </div>
                   ${
                     q.type !== 'true_false' && (q.options || []).length < (q.type === 'poll' ? 12 : 8)
                       ? `<div style="display:flex;justify-content:flex-start;">
                            <button type="button" id="btn-add-option" class="btn btn-blue btn-sm">+ Adicionar Opção (${(q.options || []).length}/${q.type === 'poll' ? 12 : 8})</button>
                          </div>`
                       : ''
                   }`
            }
          </section>
        </div>
      </main>
    `;
  }

  // ==================== REPORTS VIEW ====================
  function renderReportsView() {
    return `
      ${renderNavbar()}
      <main class="container">
        <div class="page-header">
          <h1 class="page-title">Relatórios de Jogos</h1>
        </div>
        ${
          state.reports.length === 0
            ? `<div class="question-header-card">
                 <h3>Ainda não existem relatórios guardados.</h3>
                 <p style="margin-top:8px;color:#666;">Quando terminares um jogo ao vivo, o relatório aparecerá automaticamente aqui.</p>
               </div>`
            : `<table class="table">
                 <thead>
                   <tr>
                     <th>Quiz</th>
                     <th>PIN</th>
                     <th>Jogadores</th>
                     <th>Data</th>
                     <th>Ações</th>
                   </tr>
                 </thead>
                 <tbody>
                   ${state.reports
                     .map(
                       (r) => `
                     <tr>
                       <td><strong>${esc(r.kahootTitle)}</strong></td>
                       <td>${esc(r.pin)}</td>
                       <td>${r.playerCount}</td>
                       <td>${new Date(r.finishedAt).toLocaleString('pt-PT')}</td>
                       <td style="display:flex;gap:8px;">
                         <button class="btn btn-blue btn-sm" data-view-report="${esc(r.id)}">Ver Detalhes</button>
                         <button class="btn btn-red btn-sm" data-del-report="${esc(r.id)}">🗑️</button>
                       </td>
                     </tr>
                   `
                     )
                     .join('')}
                 </tbody>
               </table>`
        }
      </main>
      ${renderReportModal()}
    `;
  }

  function renderReportModal() {
    const r = state.activeReport;
    if (!r) return '';
    return `
      <div class="modal-backdrop">
        <div class="modal-card" style="max-width:720px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h2 style="font-size:22px;font-weight:900;">📊 ${esc(r.kahootTitle)}</h2>
            <button class="btn btn-sm" style="background:#eee;color:#333;" id="btn-close-report">✕</button>
          </div>
          <div style="font-size:13px;color:#666;">
            PIN: ${esc(r.pin)} · ${r.playerCount} jogadores · ${new Date(r.finishedAt).toLocaleString('pt-PT')}
          </div>
          <h3 style="margin-top:8px;">Classificação Final</h3>
          <table class="table">
            <thead>
              <tr><th>#</th><th>Jogador</th><th>Pontos</th><th>Certas</th><th>Precisão</th></tr>
            </thead>
            <tbody>
              ${(r.leaderboard || [])
                .map(
                  (p, i) => `
                <tr>
                  <td>${i + 1}</td>
                  <td><strong>${esc(p.nickname)}</strong></td>
                  <td>${p.score}</td>
                  <td>${p.correctCount}/${r.questionCount}</td>
                  <td>${p.accuracy}%</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
          <div style="display:flex;gap:10px;justify-content:flex-end;">
            <button class="btn btn-gold btn-sm" id="btn-export-csv">⬇️ Exportar CSV</button>
          </div>
        </div>
      </div>
    `;
  }

  // ==================== RENDER & EVENT BINDING ====================
  function render() {
    let html = '';
    if (state.route === 'join') html = renderJoinView();
    else if (state.route === 'login') html = renderLoginView();
    else if (state.route === 'player') html = renderPlayerView();
    else if (state.route === 'host') html = renderHostView();
    else if (state.route === 'library') html = renderLibraryView();
    else if (state.route === 'creator') html = renderCreatorView();
    else if (state.route === 'reports') html = renderReportsView();
    else if (state.route === 'solo') html = renderSoloView();

    appEl.innerHTML = html;
    bindEvents();
  }

  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => navigate(el.getAttribute('data-nav')));
    });

    const soundBtn = document.getElementById('btn-toggle-sound');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        window.GoldenSound.toggleMute();
        render();
      });
    }

    const logoutBtn = document.getElementById('btn-admin-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        window.GoldenAPI.clearToken();
        state.adminUser = null;
        toast('Sessão de administrador terminada.');
        navigate('join');
      });
    }

    const formLogin = document.getElementById('form-admin-login');
    if (formLogin) {
      formLogin.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('input-admin-email').value.trim();
        const password = document.getElementById('input-admin-pass').value;
        state.loginError = '';
        try {
          const data = await window.GoldenAPI.login(email, password);
          state.adminUser = data.user;
          toast(`Bem-vindo, ${data.user.email}!`);
          const target = state.pendingRoute || 'library';
          state.pendingRoute = null;
          navigate(target);
        } catch (err) {
          state.loginError = err.message;
          render();
        }
      });
    }

    // Join events
    const formPin = document.getElementById('form-pin');
    if (formPin) {
      formPin.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pin = document.getElementById('input-pin').value.trim();
        state.joinPin = pin;
        state.joinError = '';
        if (!pin) {
          state.joinError = 'Insere o PIN do jogo.';
          return render();
        }
        try {
          const data = await window.GoldenAPI.getGameInfo(pin);
          state.joinGameInfo = data.game;
          state.joinStep = 'nickname';
          render();
        } catch (err) {
          state.joinError = err.message;
          render();
        }
      });
    }

    const btnBackPin = document.getElementById('btn-back-pin');
    if (btnBackPin) {
      btnBackPin.addEventListener('click', () => {
        state.joinStep = 'pin';
        state.joinError = '';
        render();
      });
    }

    document.querySelectorAll('[data-join-avatar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.joinAvatar = btn.getAttribute('data-join-avatar');
        render();
      });
    });

    const formNick = document.getElementById('form-nickname');
    if (formNick) {
      formNick.addEventListener('submit', (e) => {
        e.preventDefault();
        const nick = document.getElementById('input-nickname')?.value.trim();
        connectAsPlayer(state.joinPin, nick, state.joinAvatar);
      });
    }

    const btnAutoNick = document.getElementById('btn-auto-nick');
    if (btnAutoNick) {
      btnAutoNick.addEventListener('click', () => {
        connectAsPlayer(state.joinPin, '__auto__', state.joinAvatar);
      });
    }

    const btnEditProfile = document.getElementById('btn-edit-profile');
    if (btnEditProfile) {
      btnEditProfile.addEventListener('click', () => {
        state.editingProfile = true;
        state.profileError = '';
        state.draftNickname = state.playerSession?.nickname || '';
        state.draftAvatar = state.playerSession?.avatar || '🦊';
        render();
      });
    }

    document.querySelectorAll('[data-draft-avatar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = document.getElementById('input-profile-nick');
        if (inp) state.draftNickname = inp.value;
        state.draftAvatar = btn.getAttribute('data-draft-avatar');
        render();
      });
    });

    const btnCancelProfile = document.getElementById('btn-cancel-profile');
    if (btnCancelProfile) {
      btnCancelProfile.addEventListener('click', () => {
        state.editingProfile = false;
        state.profileError = '';
        render();
      });
    }

    const btnSaveProfile = document.getElementById('btn-save-profile');
    if (btnSaveProfile) {
      btnSaveProfile.addEventListener('click', () => {
        const nick = document.getElementById('input-profile-nick')?.value.trim();
        state.draftNickname = nick || '';
        state.playerWs?.sendJson({
          type: 'player:update_profile',
          nickname: nick,
          avatar: state.draftAvatar,
        });
      });
    }

    // Player live events
    document.querySelectorAll('[data-answer-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-answer-idx'));
        if (state.playerWs && state.playerSession) {
          state.playerWs.sendJson({ type: 'player:answer', answerIndex: idx });
        }
      });
    });

    const formTypeAns = document.getElementById('form-type-answer');
    if (formTypeAns) {
      formTypeAns.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = document.getElementById('input-type-answer').value.trim();
        if (text && state.playerWs) {
          state.playerWs.sendJson({ type: 'player:answer', text });
        }
      });
    }

    const btnPlayerLeave = document.getElementById('btn-player-leave');
    if (btnPlayerLeave) {
      btnPlayerLeave.addEventListener('click', () => {
        state.joinStep = 'pin';
        state.joinPin = '';
        navigate('join');
      });
    }

    // Host events
    const btnCopyPin = document.getElementById('btn-copy-pin');
    if (btnCopyPin) {
      btnCopyPin.addEventListener('click', () => {
        const url = `${window.location.origin}/?pin=${state.hostSession.pin}`;
        navigator.clipboard?.writeText(url);
        toast('Link copiado!');
      });
    }

    const btnToggleQR = document.getElementById('btn-toggle-qr');
    if (btnToggleQR) {
      btnToggleQR.addEventListener('click', () => {
        state.hostShowQR = !state.hostShowQR;
        render();
      });
    }

    const openZoomQR = () => {
      state.hostZoomQR = true;
      render();
    };
    const btnZoomQR = document.getElementById('btn-zoom-qr');
    if (btnZoomQR) btnZoomQR.addEventListener('click', openZoomQR);
    const qrPreviewBox = document.getElementById('qr-preview-box');
    if (qrPreviewBox) qrPreviewBox.addEventListener('click', openZoomQR);

    const btnCloseZoomQR = document.getElementById('btn-close-zoom-qr');
    if (btnCloseZoomQR) {
      btnCloseZoomQR.addEventListener('click', () => {
        state.hostZoomQR = false;
        render();
      });
    }
    const qrZoomBackdrop = document.getElementById('qr-zoom-backdrop');
    if (qrZoomBackdrop) {
      qrZoomBackdrop.addEventListener('click', (e) => {
        if (e.target === qrZoomBackdrop) {
          state.hostZoomQR = false;
          render();
        }
      });
    }

    const btnHostSound = document.getElementById('btn-host-sound');
    if (btnHostSound) {
      btnHostSound.addEventListener('click', () => {
        const m = window.GoldenSound.toggleMute();
        if (!m && state.hostSession?.phase === 'lobby') window.GoldenSound.startLobbyMusic();
        render();
      });
    }

    const btnHostLock = document.getElementById('btn-host-lock');
    if (btnHostLock) {
      btnHostLock.addEventListener('click', () => {
        state.hostWs?.sendJson({ type: 'host:lock', locked: !state.hostSession.locked });
      });
    }

    const sendHost = (payload) => {
      if (state.hostWs && state.hostWs.raw.readyState === WebSocket.OPEN) {
        state.hostWs.sendJson(payload);
      } else if (state.hostCredentials) {
        toast('A restabelecer ligação de anfitrião...');
        startHostSession(state.hostCredentials, payload);
      }
    };

    const btnHostStart = document.getElementById('btn-host-start');
    if (btnHostStart) {
      btnHostStart.addEventListener('click', () => {
        window.GoldenSound.stopLobbyMusic();
        sendHost({ type: 'host:start' });
      });
    }

    const btnHostSkip = document.getElementById('btn-host-skip');
    if (btnHostSkip) {
      btnHostSkip.addEventListener('click', () => sendHost({ type: 'host:skip' }));
    }

    const btnHostNext = document.getElementById('btn-host-next');
    if (btnHostNext) {
      btnHostNext.addEventListener('click', () => sendHost({ type: 'host:next' }));
    }

    const btnHostEnd = document.getElementById('btn-host-end');
    if (btnHostEnd) {
      btnHostEnd.addEventListener('click', () => sendHost({ type: 'host:end' }));
    }

    const btnHostPrev = document.getElementById('btn-host-prev');
    if (btnHostPrev) {
      btnHostPrev.addEventListener('click', () => sendHost({ type: 'host:prev' }));
    }

    const btnHostCancel = document.getElementById('btn-host-cancel');
    if (btnHostCancel) {
      btnHostCancel.addEventListener('click', () => {
        if (confirm('Cancelar a apresentação atual? Todos os jogadores serão desconectados da sala.')) {
          sendHost({ type: 'host:cancel' });
        }
      });
    }

    const btnHostExit = document.getElementById('btn-host-exit');
    if (btnHostExit) {
      btnHostExit.addEventListener('click', () => navigate('library'));
    }

    document.querySelectorAll('[data-kick-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const pid = el.getAttribute('data-kick-id');
        if (confirm('Remover este jogador da sala?')) {
          state.hostWs?.sendJson({ type: 'host:kick', playerId: pid });
        }
      });
    });

    // Library events
    const searchInput = document.getElementById('input-search-kahoots');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        render();
        const el = document.getElementById('input-search-kahoots');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }

    const catSelect = document.getElementById('select-cat-filter');
    if (catSelect) {
      catSelect.addEventListener('change', (e) => {
        state.selectedCategory = e.target.value;
        render();
      });
    }

    const btnNewKahoot = document.getElementById('btn-new-kahoot');
    if (btnNewKahoot) {
      btnNewKahoot.addEventListener('click', () => {
        navigate('creator', { kahoot: newBlankKahoot() });
      });
    }

    const btnExportLib = document.getElementById('btn-export-library');
    if (btnExportLib) {
      btnExportLib.addEventListener('click', () => {
        const blob = new Blob(
          [JSON.stringify({ exportedAt: new Date().toISOString(), kahoots: state.kahoots }, null, 2)],
          { type: 'application/json' }
        );
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'golden-kahoot-biblioteca.json';
        a.click();
        toast('Biblioteca exportada!');
      });
    }

    const inputImport = document.getElementById('input-import-json');
    if (inputImport) {
      inputImport.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const list = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed.kahoots)
              ? parsed.kahoots
              : [parsed];
          for (const item of list) {
            if (!Array.isArray(parsed.kahoots) && !Array.isArray(parsed)) {
              delete item.id;
            }
            await window.GoldenAPI.saveKahoot(item);
          }
          toast(`${list.length} quiz(zes) importado(s) para a Biblioteca!`);
          await loadKahoots();
          render();
        } catch (err) {
          toast(`Erro ao importar: ${err.message}`);
        }
      });
    }

    document.querySelectorAll('[data-host-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-host-id');
        state.hostModalKahoot = state.kahoots.find((k) => k.id === id) || null;
        render();
      });
    });

    document.querySelectorAll('[data-solo-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-solo-id');
        const k = state.kahoots.find((x) => x.id === id);
        if (!k) return;
        state.soloSession = { kahoot: k, index: 0, score: 0, correct: 0, feedback: null, finished: false };
        navigate('solo');
      });
    });

    document.querySelectorAll('[data-edit-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-id');
        const k = state.kahoots.find((x) => x.id === id);
        if (k) navigate('creator', { kahoot: k });
      });
    });

    document.querySelectorAll('[data-dup-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await window.GoldenAPI.duplicateKahoot(btn.getAttribute('data-dup-id'));
        toast('Quiz duplicado!');
        await loadKahoots();
        render();
      });
    });

    document.querySelectorAll('[data-export-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = state.kahoots.find((x) => x.id === btn.getAttribute('data-export-id'));
        if (!k) return;
        const blob = new Blob([JSON.stringify(k, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${k.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.json`;
        a.click();
      });
    });

    document.querySelectorAll('[data-del-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Eliminar este quiz?')) return;
        const delId = btn.getAttribute('data-del-id');
        await window.GoldenAPI.deleteKahoot(delId);
        writeLocalLibrary(readLocalLibrary().filter((item) => item.id !== delId));
        toast('Quiz eliminado.');
        await loadKahoots();
        render();
      });
    });

    // Host modal events
    const btnCancelModal = document.getElementById('btn-cancel-host-modal');
    if (btnCancelModal) {
      btnCancelModal.addEventListener('click', () => {
        state.hostModalKahoot = null;
        render();
      });
    }

    const btnConfirmModal = document.getElementById('btn-confirm-host-modal');
    if (btnConfirmModal) {
      btnConfirmModal.addEventListener('click', async () => {
        const k = state.hostModalKahoot;
        if (!k) return;
        const options = {
          friendlyNames: document.getElementById('opt-friendly-names').checked,
          randomizeQuestions: document.getElementById('opt-rand-q').checked,
          randomizeAnswers: document.getElementById('opt-rand-a').checked,
          teamMode: document.getElementById('opt-team-mode').checked,
        };
        state.hostModalKahoot = null;
        try {
          const created = await window.GoldenAPI.createGame(k.id, options);
          startHostSession(created);
        } catch (err) {
          toast(err.message);
        }
      });
    }

    // Solo events
    document.querySelectorAll('[data-solo-ans]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-solo-ans'));
        const ss = state.soloSession;
        const q = ss.kahoot.questions[ss.index];
        const isCorrect = q.type === 'poll' ? true : Boolean(q.options[idx]?.correct);
        const earned = q.type === 'poll' ? 0 : isCorrect ? q.points : 0;
        if (isCorrect && q.type !== 'poll') ss.correct += 1;
        ss.score += earned;
        ss.feedback = { correct: isCorrect, earned };
        if (isCorrect) window.GoldenSound.playCorrect();
        else window.GoldenSound.playWrong();
        render();
      });
    });

    const formSoloType = document.getElementById('form-solo-type');
    if (formSoloType) {
      formSoloType.addEventListener('submit', (e) => {
        e.preventDefault();
        const ans = document.getElementById('input-solo-type').value.trim().toLowerCase();
        const ss = state.soloSession;
        const q = ss.kahoot.questions[ss.index];
        const isCorrect = (q.acceptedAnswers || []).some((a) => a.trim().toLowerCase() === ans);
        const earned = isCorrect ? q.points : 0;
        if (isCorrect) ss.correct += 1;
        ss.score += earned;
        ss.feedback = { correct: isCorrect, earned };
        render();
      });
    }

    const btnSoloNext = document.getElementById('btn-solo-next');
    if (btnSoloNext) {
      btnSoloNext.addEventListener('click', () => {
        const ss = state.soloSession;
        ss.feedback = null;
        ss.index += 1;
        if (ss.index >= ss.kahoot.questions.length) ss.finished = true;
        render();
      });
    }

    // Creator events
    if (state.route === 'creator' && state.editorKahoot) {
      bindCreatorEvents();
    }

    // Reports events
    document.querySelectorAll('[data-view-report]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-view-report');
        state.activeReport = state.reports.find((r) => r.id === id) || null;
        render();
      });
    });

    document.querySelectorAll('[data-del-report]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await window.GoldenAPI.deleteReport(btn.getAttribute('data-del-report'));
        toast('Relatório eliminado.');
        await loadReports();
        render();
      });
    });

    const btnCloseRep = document.getElementById('btn-close-report');
    if (btnCloseRep) {
      btnCloseRep.addEventListener('click', () => {
        state.activeReport = null;
        render();
      });
    }

    const btnExportCsv = document.getElementById('btn-export-csv');
    if (btnExportCsv) {
      btnExportCsv.addEventListener('click', () => {
        const r = state.activeReport;
        if (!r) return;
        const rows = [['Posicao', 'Jogador', 'Equipa', 'Pontos', 'Certas', 'Precisao']];
        (r.leaderboard || []).forEach((p, i) => {
          rows.push([i + 1, p.nickname, p.team || '-', p.score, p.correctCount, `${p.accuracy}%`]);
        });
        const csv = rows.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `relatorio_${r.pin}.csv`;
        a.click();
      });
    }
  }

  function bindCreatorEvents() {
    const k = state.editorKahoot;
    const q = k.questions[state.editorQIndex];

    const syncInput = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', (e) => fn(e.target.value));
    };

    syncInput('ed-k-title', (v) => (k.title = v));
    syncInput('ed-k-cat', (v) => (k.category = v));
    syncInput('ed-k-color', (v) => (k.coverColor = v));
    syncInput('ed-k-desc', (v) => (k.description = v));
    syncInput('ed-q-title', (v) => (q.title = v));
    syncInput('ed-q-image', (v) => (q.imageUrl = v));
    syncInput('ed-q-accepted', (v) => {
      q.acceptedAnswers = v.split(',').map((s) => s.trim()).filter(Boolean);
    });

    const selType = document.getElementById('ed-q-type');
    if (selType) {
      selType.addEventListener('change', (e) => {
        q.type = e.target.value;
        if (q.type === 'true_false') {
          q.options = [
            { text: 'Verdadeiro', correct: true },
            { text: 'Falso', correct: false },
          ];
        } else if (q.type === 'type_answer') {
          q.acceptedAnswers = q.acceptedAnswers?.length ? q.acceptedAnswers : ['resposta'];
        } else {
          if (!q.options || q.options.length < 4) {
            q.options = [
              { text: 'Opção A', correct: true },
              { text: 'Opção B', correct: false },
              { text: 'Opção C', correct: false },
              { text: 'Opção D', correct: false },
            ];
          }
        }
        render();
      });
    }

    const selTime = document.getElementById('ed-q-time');
    if (selTime) selTime.addEventListener('change', (e) => (q.timeLimit = Number(e.target.value)));

    const selPts = document.getElementById('ed-q-points');
    if (selPts) selPts.addEventListener('change', (e) => (q.points = Number(e.target.value)));

    const btnAddOpt = document.getElementById('btn-add-option');
    if (btnAddOpt) {
      btnAddOpt.addEventListener('click', () => {
        const maxOpts = q.type === 'poll' ? 12 : 8;
        if (!q.options) q.options = [];
        if (q.options.length < maxOpts) {
          q.options.push({ text: `Opção ${q.options.length + 1}`, correct: false });
          render();
        }
      });
    }

    document.querySelectorAll('[data-del-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-del-opt'));
        if (q.options && q.options.length > 2) {
          q.options.splice(idx, 1);
          render();
        }
      });
    });

    document.querySelectorAll('[data-opt-text]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(inp.getAttribute('data-opt-text'));
        q.options[idx].text = e.target.value;
      });
    });

    document.querySelectorAll('[data-opt-correct]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const idx = Number(chk.getAttribute('data-opt-correct'));
        q.options[idx].correct = e.target.checked;
      });
    });

    document.querySelectorAll('[data-select-q]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.hasAttribute('data-del-q')) return;
        state.editorQIndex = Number(el.getAttribute('data-select-q'));
        render();
      });
    });

    document.querySelectorAll('[data-del-q]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-del-q'));
        k.questions.splice(idx, 1);
        state.editorQIndex = Math.max(0, Math.min(state.editorQIndex, k.questions.length - 1));
        render();
      });
    });

    const btnAddQ = document.getElementById('btn-add-question');
    if (btnAddQ) {
      btnAddQ.addEventListener('click', () => {
        k.questions.push({
          type: 'quiz',
          title: `Pergunta ${k.questions.length + 1}`,
          timeLimit: 20,
          points: 1000,
          imageUrl: '',
          options: [
            { text: 'Opção A', correct: true },
            { text: 'Opção B', correct: false },
            { text: 'Opção C', correct: false },
            { text: 'Opção D', correct: false },
          ],
        });
        state.editorQIndex = k.questions.length - 1;
        render();
      });
    }

    const btnSave = document.getElementById('btn-save-kahoot');
    if (btnSave) {
      btnSave.addEventListener('click', async () => {
        try {
          const res = await window.GoldenAPI.saveKahoot(k);
          if (res?.kahoot) {
            const local = readLocalLibrary().filter((item) => item.id !== res.kahoot.id);
            local.unshift(res.kahoot);
            writeLocalLibrary(local);
          }
          toast('GOLDEN-Kahoot guardado na Biblioteca!');
          navigate('library');
        } catch (err) {
          toast(err.message);
        }
      });
    }
  }

  // ==================== WEBSOCKET HANDLERS ====================
  function connectAsPlayer(pin, nickname, avatar) {
    disconnectPlayer();
    state.joinError = '';
    const ws = window.GoldenAPI.connectWS(
      (msg) => {
        if (msg.type === 'player:join_error') {
          state.joinError = msg.message;
          ws.close();
          render();
          return;
        }
        if (msg.type === 'player:joined') {
          state.editingProfile = false;
          state.profileError = '';
          state.playerSession = {
            pin: msg.game.pin,
            playerId: msg.player.id,
            nickname: msg.player.nickname,
            avatar: msg.player.avatar || '🦊',
            team: msg.player.team,
            score: msg.state.score,
            phase: msg.state.phase,
            questionIndex: msg.state.questionIndex,
            totalQuestions: msg.state.totalQuestions,
            answeredCurrent: msg.state.answeredCurrent,
            currentQuestion: msg.state.currentQuestion,
          };
          state.route = 'player';
          window.GoldenSound.playJoin();
          render();
          return;
        }
        const ps = state.playerSession;
        if (!ps) return;

        if (msg.type === 'player:profile_updated') {
          ps.nickname = msg.player.nickname;
          ps.avatar = msg.player.avatar;
          state.editingProfile = false;
          state.profileError = '';
          toast('Nome e figura atualizados!');
          render();
          return;
        }
        if (msg.type === 'player:profile_error') {
          state.profileError = msg.message;
          render();
          return;
        }

        if (msg.type === 'player:kicked' || msg.type === 'game:cancelled') {
          toast(msg.message);
          disconnectPlayer();
          state.joinStep = 'pin';
          state.joinPin = '';
          navigate('join');
          return;
        }
        if (msg.type === 'game:question_intro') {
          clearCountdown('player');
          ps.phase = 'question_intro';
          ps.questionIndex = msg.questionIndex;
          ps.totalQuestions = msg.totalQuestions;
          ps.answeredCurrent = false;
          render();
          return;
        }
        if (msg.type === 'game:question') {
          ps.phase = 'question';
          ps.questionIndex = msg.questionIndex;
          ps.totalQuestions = msg.totalQuestions;
          ps.currentQuestion = msg.question;
          ps.answeredCurrent = false;
          startCountdown('player', msg.question.timeLimit);
          render();
          return;
        }
        if (msg.type === 'player:answer_received') {
          ps.answeredCurrent = true;
          render();
          return;
        }
        if (msg.type === 'game:question_results') {
          clearCountdown('player');
          ps.phase = 'question_results';
          ps.score = msg.score;
          ps.lastResult = msg;
          if (msg.questionType !== 'poll') {
            if (msg.correct) window.GoldenSound.playCorrect();
            else window.GoldenSound.playWrong();
          }
          render();
          return;
        }
        if (msg.type === 'game:scoreboard') {
          ps.phase = 'scoreboard';
          ps.score = msg.score;
          ps.scoreboardInfo = msg;
          render();
          return;
        }
        if (msg.type === 'game:podium') {
          clearCountdown('player');
          ps.phase = 'podium';
          ps.score = msg.score;
          ps.podiumInfo = msg;
          window.GoldenSound.playPodium();
          render();
        }
      },
      () => {
        ws.sendJson({ type: 'player:join', pin, nickname, avatar });
      }
    );
    state.playerWs = ws;
  }

  function startHostSession(created, pendingAction = null) {
    disconnectHost();
    state.hostCredentials = created;
    state.hostResults = null;
    state.hostScoreboard = null;
    state.hostPodium = null;
    state.hostShowQR = true;
    state.hostZoomQR = false;

    const ws = window.GoldenAPI.connectWS(
      (msg) => {
        if (msg.type === 'host:cancelled') {
          toast(msg.message || 'Apresentação cancelada.');
          navigate('library');
          return;
        }
        if (msg.type === 'host:state') {
          clearCountdown('host');
          state.hostSession = msg.state;
          state.route = 'host';
          if (msg.state.phase === 'lobby') window.GoldenSound.startLobbyMusic();
          render();
          return;
        }
        const hs = state.hostSession;
        if (!hs) return;

        if (msg.type === 'host:players') {
          if (msg.players.length > hs.players.length) window.GoldenSound.playJoin();
          hs.players = msg.players;
          render();
          return;
        }
        if (msg.type === 'host:locked') {
          hs.locked = msg.locked;
          render();
          return;
        }
        if (msg.type === 'game:question_intro') {
          clearCountdown('host');
          hs.phase = 'question_intro';
          hs.questionIndex = msg.questionIndex;
          hs.totalQuestions = msg.totalQuestions;
          hs.currentQuestion = { title: msg.title, type: msg.questionType, points: msg.points };
          render();
          return;
        }
        if (msg.type === 'game:question') {
          hs.phase = 'question';
          hs.questionIndex = msg.questionIndex;
          hs.totalQuestions = msg.totalQuestions;
          hs.currentQuestion = msg.question;
          hs.answeredCount = msg.answeredCount || 0;
          startCountdown('host', msg.question.timeLimit);
          render();
          return;
        }
        if (msg.type === 'game:answer_count') {
          hs.answeredCount = msg.answeredCount;
          const el = document.querySelector('.answers-counter-num');
          if (el) el.textContent = String(msg.answeredCount);
          return;
        }
        if (msg.type === 'game:question_results') {
          clearCountdown('host');
          hs.phase = 'question_results';
          state.hostResults = msg;
          render();
          return;
        }
        if (msg.type === 'game:scoreboard') {
          hs.phase = 'scoreboard';
          state.hostScoreboard = msg;
          render();
          return;
        }
        if (msg.type === 'game:podium') {
          clearCountdown('host');
          hs.phase = 'podium';
          state.hostPodium = msg;
          window.GoldenSound.playPodium();
          render();
        }
      },
      () => {
        ws.sendJson({ type: 'host:auth', pin: created.pin, hostToken: created.hostToken });
        if (pendingAction) {
          setTimeout(() => ws.sendJson(pendingAction), 80);
        }
      }
    );
    state.hostWs = ws;
  }

  // ==================== INIT ====================
  (async function init() {
    const urlParams = new URLSearchParams(window.location.search);
    const prefillPin = urlParams.get('pin');
    if (prefillPin) {
      state.joinPin = prefillPin;
    }

    if (window.GoldenAPI.getToken()) {
      try {
        const me = await window.GoldenAPI.me();
        state.adminUser = me.user;
      } catch {
        window.GoldenAPI.clearToken();
      }
    }

    const hashRoute = window.location.hash.replace('#/', '');
    if (['library', 'creator', 'reports', 'login'].includes(hashRoute)) {
      navigate(hashRoute);
    } else {
      render();
    }
  })();
})();
