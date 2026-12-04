'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_KAHOOTS = [
  {
    id: 'golden-demo-1',
    title: 'GOLDEN-Kahoot: Conhecimento Geral',
    description: 'Um quiz rápido e divertido para testar conhecimentos gerais, ciência e cultura!',
    category: 'Conhecimento Geral',
    coverColor: '#46178f',
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
    questions: [
      {
        id: 'q1',
        type: 'quiz',
        title: 'Qual é o maior planeta do Sistema Solar?',
        timeLimit: 20,
        points: 1000,
        options: [
          { text: 'Saturno', correct: false },
          { text: 'Júpiter', correct: true },
          { text: 'Neptuno', correct: false },
          { text: 'Marte', correct: false },
        ],
      },
      {
        id: 'q2',
        type: 'true_false',
        title: 'A luz do Sol demora cerca de 8 minutos a chegar à Terra.',
        timeLimit: 15,
        points: 1000,
        options: [
          { text: 'Verdadeiro', correct: true },
          { text: 'Falso', correct: false },
        ],
      },
      {
        id: 'q3',
        type: 'quiz',
        title: 'Qual destes elementos químicos tem o símbolo "Au"?',
        timeLimit: 20,
        points: 2000,
        options: [
          { text: 'Prata', correct: false },
          { text: 'Alumínio', correct: false },
          { text: 'Ouro', correct: true },
          { text: 'Argónio', correct: false },
        ],
      },
      {
        id: 'q4',
        type: 'type_answer',
        title: 'Em que continente fica o deserto do Saara?',
        timeLimit: 25,
        points: 1000,
        acceptedAnswers: ['áfrica', 'africa'],
      },
      {
        id: 'q5',
        type: 'poll',
        title: 'Qual é o teu tipo de pergunta favorito no GOLDEN-Kahoot?',
        timeLimit: 15,
        points: 0,
        options: [
          { text: 'Quiz Clássico', correct: false },
          { text: 'Verdadeiro ou Falso', correct: false },
          { text: 'Resposta Escrita', correct: false },
          { text: 'Pontos a Dobrar!', correct: false },
        ],
      },
    ],
  },
  {
    id: 'golden-tech-2',
    title: 'Tecnologia & Programação Web',
    description: 'Desafia a tua equipa com perguntas sobre JavaScript, HTTP, WebSockets e Cloud.',
    category: 'Tecnologia',
    coverColor: '#1368ce',
    createdAt: '2026-01-16T10:00:00.000Z',
    updatedAt: '2026-01-16T10:00:00.000Z',
    questions: [
      {
        id: 'tq1',
        type: 'quiz',
        title: 'Qual código de estado HTTP significa "Switching Protocols" (usado em WebSockets)?',
        timeLimit: 20,
        points: 1000,
        options: [
          { text: '200 OK', correct: false },
          { text: '101 Switching Protocols', correct: true },
          { text: '301 Moved Permanently', correct: false },
          { text: '426 Upgrade Required', correct: false },
        ],
      },
      {
        id: 'tq2',
        type: 'true_false',
        title: 'Em JavaScript, `typeof null` devolve `"object"`.',
        timeLimit: 15,
        points: 1000,
        options: [
          { text: 'Verdadeiro', correct: true },
          { text: 'Falso', correct: false },
        ],
      },
      {
        id: 'tq3',
        type: 'quiz',
        title: 'Qual destas portas é a porta padrão para HTTPS?',
        timeLimit: 20,
        points: 1000,
        options: [
          { text: '80', correct: false },
          { text: '3000', correct: false },
          { text: '443', correct: true },
          { text: '8080', correct: false },
        ],
      },
      {
        id: 'tq4',
        type: 'type_answer',
        title: 'Qual é a sigla do protocolo de comunicação em tempo real bidirecional sobre TCP na Web?',
        timeLimit: 25,
        points: 2000,
        acceptedAnswers: ['websocket', 'websockets', 'ws'],
      },
    ],
  },
  {
    id: 'golden-science-3',
    title: 'Ciência & Curiosidades Rápidas',
    description: 'Quiz relâmpago de 10 segundos por pergunta! Velocidade conta!',
    category: 'Ciência',
    coverColor: '#26890c',
    createdAt: '2026-01-17T10:00:00.000Z',
    updatedAt: '2026-01-17T10:00:00.000Z',
    questions: [
      {
        id: 'sq1',
        type: 'quiz',
        title: 'Quantos corações tem um polvo?',
        timeLimit: 10,
        points: 1000,
        options: [
          { text: '1', correct: false },
          { text: '2', correct: false },
          { text: '3', correct: true },
          { text: '4', correct: false },
        ],
      },
      {
        id: 'sq2',
        type: 'true_false',
        title: 'Os diamantes são feitos exclusivamente de carbono.',
        timeLimit: 10,
        points: 1000,
        options: [
          { text: 'Verdadeiro', correct: true },
          { text: 'Falso', correct: false },
        ],
      },
      {
        id: 'sq3',
        type: 'quiz',
        title: 'Qual é o osso mais longo do corpo humano?',
        timeLimit: 15,
        points: 1000,
        options: [
          { text: 'Tíbia', correct: false },
          { text: 'Fémur', correct: true },
          { text: 'Úmero', correct: false },
          { text: 'Rádio', correct: false },
        ],
      },
    ],
  },
];

class DataStore {
  constructor(dataDir) {
    this.dataDir = dataDir || path.join(process.cwd(), 'data');
    this.kahootsPath = path.join(this.dataDir, 'kahoots.json');
    this.reportsPath = path.join(this.dataDir, 'reports.json');
    this.githubToken = process.env.GITHUB_TOKEN || '';
    this.githubRepo = process.env.GITHUB_REPO || ''; // e.g. yozpr/Golden-kahoot
    this.githubBranch = process.env.GITHUB_DATA_BRANCH || 'data';
    this._cloudShas = new Map();
    this._ensureInit();
  }

  async initFromCloud() {
    if (!this.githubToken || !this.githubRepo) return;
    await this._pullCloudFile('kahoots.json', this.kahootsPath);
    await this._pullCloudFile('reports.json', this.reportsPath);
  }

  async _pullCloudFile(filename, localPath) {
    try {
      const url = `https://api.github.com/repos/${this.githubRepo}/contents/${filename}?ref=${encodeURIComponent(this.githubBranch)}`;
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.githubToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'GOLDEN-Kahoot',
        },
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json.sha) this._cloudShas.set(filename, json.sha);
      if (json.content) {
        const decoded = Buffer.from(json.content, 'base64').toString('utf8');
        const parsed = JSON.parse(decoded);
        if (Array.isArray(parsed)) {
          this._writeJsonLocalOnly(localPath, parsed);
        }
      }
    } catch {
      // Non-fatal: fallback to local file
    }
  }

  async _pushCloudFile(filename, data) {
    if (!this.githubToken || !this.githubRepo) return;
    try {
      const url = `https://api.github.com/repos/${this.githubRepo}/contents/${filename}`;
      let sha = this._cloudShas.get(filename);
      if (!sha) {
        const getRes = await fetch(`${url}?ref=${encodeURIComponent(this.githubBranch)}`, {
          headers: {
            Authorization: `Bearer ${this.githubToken}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'GOLDEN-Kahoot',
          },
        });
        if (getRes.ok) {
          const existing = await getRes.json();
          sha = existing.sha;
        }
      }
      const body = {
        message: `Sync ${filename} from GOLDEN-Kahoot`,
        content: Buffer.from(JSON.stringify(data, null, 2), 'utf8').toString('base64'),
        branch: this.githubBranch,
        ...(sha ? { sha } : {}),
      };
      const putRes = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${this.githubToken}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'GOLDEN-Kahoot',
        },
        body: JSON.stringify(body),
      });
      if (putRes.ok) {
        const saved = await putRes.json();
        if (saved?.content?.sha) this._cloudShas.set(filename, saved.content.sha);
      }
    } catch {
      // Non-fatal
    }
  }

  _ensureInit() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.kahootsPath)) {
      this._writeJsonLocalOnly(this.kahootsPath, DEFAULT_KAHOOTS);
    }
    if (!fs.existsSync(this.reportsPath)) {
      this._writeJsonLocalOnly(this.reportsPath, []);
    }
  }

  _readJson(filePath, fallback) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  _writeJsonLocalOnly(filePath, data) {
    const tmp = `${filePath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  _writeJson(filePath, data) {
    this._writeJsonLocalOnly(filePath, data);
    const filename = path.basename(filePath);
    if (filename === 'kahoots.json' || filename === 'reports.json') {
      this._pushCloudFile(filename, data);
    }
  }

  listKahoots() {
    return this._readJson(this.kahootsPath, DEFAULT_KAHOOTS);
  }

  getKahoot(id) {
    return this.listKahoots().find((k) => k.id === id) || null;
  }

  saveKahoot(payload) {
    const kahoots = this.listKahoots();
    const now = new Date().toISOString();
    const normalized = this._normalizeKahoot(payload, now);

    const idx = kahoots.findIndex((k) => k.id === normalized.id);
    if (idx >= 0) {
      normalized.createdAt = kahoots[idx].createdAt || now;
      kahoots[idx] = normalized;
    } else {
      kahoots.unshift(normalized);
    }
    this._writeJson(this.kahootsPath, kahoots);
    return normalized;
  }

  syncKahoots(incomingList) {
    if (!Array.isArray(incomingList)) return this.listKahoots();
    const kahoots = this.listKahoots();
    const byId = new Map(kahoots.map((k) => [k.id, k]));
    const now = new Date().toISOString();

    for (const item of incomingList) {
      if (!item || !item.id || !Array.isArray(item.questions) || item.questions.length === 0) continue;
      const existing = byId.get(item.id);
      if (!existing || new Date(item.updatedAt || 0) > new Date(existing.updatedAt || 0)) {
        const normalized = this._normalizeKahoot(item, item.updatedAt || now);
        byId.set(normalized.id, normalized);
      }
    }

    const merged = Array.from(byId.values());
    this._writeJson(this.kahootsPath, merged);
    return merged;
  }

  duplicateKahoot(id) {
    const orig = this.getKahoot(id);
    if (!orig) return null;
    const copy = structuredClone(orig);
    copy.id = `kahoot-${crypto.randomUUID().slice(0, 8)}`;
    copy.title = `${orig.title} (Cópia)`;
    copy.createdAt = new Date().toISOString();
    copy.updatedAt = copy.createdAt;
    const kahoots = this.listKahoots();
    kahoots.unshift(copy);
    this._writeJson(this.kahootsPath, kahoots);
    return copy;
  }

  deleteKahoot(id) {
    const kahoots = this.listKahoots();
    const next = kahoots.filter((k) => k.id !== id);
    if (next.length === kahoots.length) return false;
    this._writeJson(this.kahootsPath, next);
    return true;
  }

  listReports() {
    return this._readJson(this.reportsPath, []);
  }

  getReport(id) {
    return this.listReports().find((r) => r.id === id) || null;
  }

  saveReport(report) {
    const reports = this.listReports();
    reports.unshift(report);
    // Keep up to 100 most recent reports
    if (reports.length > 100) reports.length = 100;
    this._writeJson(this.reportsPath, reports);
    return report;
  }

  deleteReport(id) {
    const reports = this.listReports();
    const next = reports.filter((r) => r.id !== id);
    if (next.length === reports.length) return false;
    this._writeJson(this.reportsPath, next);
    return true;
  }

  _normalizeKahoot(input, now) {
    const title = String(input.title || 'Novo GOLDEN-Kahoot').trim().slice(0, 120);
    const description = String(input.description || '').trim().slice(0, 500);
    const category = String(input.category || 'Geral').trim().slice(0, 50);
    const coverColor = String(input.coverColor || '#46178f');
    const id = input.id ? String(input.id) : `kahoot-${crypto.randomUUID().slice(0, 8)}`;

    const rawQuestions = Array.isArray(input.questions) ? input.questions : [];
    const questions = rawQuestions.map((q, index) => {
      const type = ['quiz', 'true_false', 'type_answer', 'poll', 'word_cloud'].includes(q.type) ? q.type : 'quiz';
      const timeLimit = Math.min(120, Math.max(5, Number(q.timeLimit) || 20));
      const points =
        type === 'poll' || type === 'word_cloud'
          ? 0
          : [0, 1000, 2000].includes(Number(q.points))
            ? Number(q.points)
            : 1000;
      const base = {
        id: q.id ? String(q.id) : `q-${index + 1}-${crypto.randomUUID().slice(0, 4)}`,
        type,
        title: String(q.title || `Pergunta ${index + 1}`).trim().slice(0, 240),
        imageUrl: q.imageUrl ? String(q.imageUrl).trim().slice(0, 500) : '',
        timeLimit,
        points,
      };

      if (type === 'word_cloud') {
        base.options = [];
      } else if (type === 'type_answer') {
        const accepted = Array.isArray(q.acceptedAnswers)
          ? q.acceptedAnswers.map((a) => String(a).trim()).filter(Boolean)
          : [];
        base.acceptedAnswers = accepted.length > 0 ? accepted : ['resposta'];
      } else if (type === 'true_false') {
        const opts = Array.isArray(q.options) && q.options.length >= 2
          ? q.options.slice(0, 2)
          : [{ text: 'Verdadeiro', correct: true }, { text: 'Falso', correct: false }];
        base.options = opts.map((o, i) => ({
          text: String(o.text || (i === 0 ? 'Verdadeiro' : 'Falso')).slice(0, 100),
          correct: Boolean(o.correct),
        }));
      } else {
        const maxOpts = type === 'poll' ? 12 : 8;
        const opts = Array.isArray(q.options) && q.options.length >= 2
          ? q.options.slice(0, maxOpts)
          : [
              { text: 'Opção A', correct: true },
              { text: 'Opção B', correct: false },
            ];
        base.options = opts.map((o, i) => ({
          text: String(o.text || `Opção ${i + 1}`).slice(0, 120),
          correct: type === 'poll' ? false : Boolean(o.correct),
        }));
      }
      return base;
    });

    if (questions.length === 0) {
      throw new Error('O Kahoot deve ter pelo menos 1 pergunta.');
    }

    return {
      id,
      title,
      description,
      category,
      coverColor,
      createdAt: input.createdAt || now,
      updatedAt: now,
      questions,
    };
  }
}

module.exports = {
  DataStore,
  DEFAULT_KAHOOTS,
};
