// REST & WebSocket client for GOLDEN-Kahoot
window.GoldenAPI = {
  async request(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Erro HTTP ${res.status}`);
    }
    return data;
  },

  listKahoots: () => window.GoldenAPI.request('/api/kahoots'),
  getKahoot: (id) => window.GoldenAPI.request(`/api/kahoots/${encodeURIComponent(id)}`),
  saveKahoot: (kahoot) => {
    if (kahoot.id) {
      return window.GoldenAPI.request(`/api/kahoots/${encodeURIComponent(kahoot.id)}`, {
        method: 'PUT',
        body: JSON.stringify(kahoot),
      });
    }
    return window.GoldenAPI.request('/api/kahoots', {
      method: 'POST',
      body: JSON.stringify(kahoot),
    });
  },
  duplicateKahoot: (id) =>
    window.GoldenAPI.request(`/api/kahoots/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }),
  deleteKahoot: (id) =>
    window.GoldenAPI.request(`/api/kahoots/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  syncKahoots: (kahoots) =>
    window.GoldenAPI.request('/api/kahoots/sync', {
      method: 'POST',
      body: JSON.stringify({ kahoots }),
    }),

  createGame: (kahootId, options = {}) =>
    window.GoldenAPI.request('/api/games', {
      method: 'POST',
      body: JSON.stringify({ kahootId, options }),
    }),
  getGameInfo: (pin) => window.GoldenAPI.request(`/api/games/${encodeURIComponent(pin)}`),

  listReports: () => window.GoldenAPI.request('/api/reports'),
  getReport: (id) => window.GoldenAPI.request(`/api/reports/${encodeURIComponent(id)}`),
  deleteReport: (id) =>
    window.GoldenAPI.request(`/api/reports/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  connectWS(onMessage, onOpen, onClose) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    ws.addEventListener('open', () => onOpen && onOpen(ws));
    ws.addEventListener('message', (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        onMessage && onMessage(parsed);
      } catch {
        // Ignore malformed
      }
    });
    ws.addEventListener('close', () => onClose && onClose());
    return {
      raw: ws,
      sendJson: (obj) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(obj));
        }
      },
      close: () => ws.close(),
    };
  },
};
