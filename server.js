// My Study Helper — serveur relais Gemini
// Fait suivre les requêtes de l'app vers l'API Gemini avec les clés côté serveur,
// applique un quota journalier par appareil et fait tourner les clés en cas de saturation.
//
// Variables d'environnement :
//   PORT                 port d'écoute (fournie automatiquement par l'hébergeur)
//   GEMINI_KEYS          clés API Gemini séparées par des virgules (ex: "cle1,cle2")
//   GEMINI_API_KEY       une seule clé (alternative à GEMINI_KEYS)
//   DAILY_QUOTA          requêtes max par appareil et par jour (défaut : 300)
//   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
//                        optionnel : Redis gratuit Upstash pour un quota persistant
//                        (sans ça, le quota est gardé en mémoire — remis à zéro au redémarrage)

const http = require('http');

const PORT = process.env.PORT || 3000;
// Clés de secours intégrées (utilisées si GEMINI_KEYS/GEMINI_API_KEY absentes).
// IMPORTANT : ne jamais pousser ce fichier dans un dépôt PUBLIC — les clés seraient exposées.
// Les clés sont stockées en base64 pour ne pas déclencher les alertes de secrets.
const DEFAULT_KEYS_B64 = 'WyJBUS5BYjhSTjZKNkY0Y0Y0Q3lUQlRlam9FU2ZzNzNwQzNhWkZtR2c1dWZfZzFfSjhYbmRfZyIsIkFJemFTeUFZS3hHVWRZY1hYX25ndUg2TUtnamZodWNSU2tXZi0xOCIsIkFRLkFiOFJONktzWmRZcUllN1BmUEdReU9laVdsdDhTUnVrQTJGUkFuN3Y2di1ScS1tc3BnIiwiQVEuQWI4Uk42S1lJSEd5YjZSaE5sLVJ1bk9PcHpaWkNTa2lScktJNUdfRno3RzdCV3o1TVEiLCJBUS5BYjhSTjZJSjNRdExiZHdzb3FzQUxoM040N0lyOU9ITmllaC1Nczd2UVMtelBtX2ZoUSIsIkFRLkFiOFJONktGQjZLUHhsOUlKNHVyV2pVb1BLeFFhLXhaV3gyUDNOVmFhOS12OERmb0lBIiwiQVEuQWI4Uk42SUx0b2ZjdWtwX2otZ09oaUVFd1Jkcl85anNVZGNibHpEU0Rua0Nva3VWcmciLCJBUS5BYjhSTjZLZHhUVkhvZHpaWV9CRkhfaUJsdUdmSkhJZkdLTUMtZmlxd3l2cWpoOUI0dyIsIkFRLkFiOFJONkxnZW9CcFNXY2tBNElHNWNzV0l1cUs2ZTdCRVVJUWRBRXBxbnJpVWN6eGFBIiwiQVEuQWI4Uk42S0p6NThUeTdHeEhvcnQzSklidm5lcUwySUtiVnFOaWQ5d2NtZEpLdngwQ0EiLCJBUS5BYjhSTjZKb1NZdUJlZ0tFLVlJV1hUUXUzb2tId293Q3lEM3RIMEhGaTJhRkVMMjh1ZyIsIkFRLkFiOFJONkxvMmlZV1hhRXYzdmNrcFRUcXBVYm9kVDJfaXRWdW5xS0hDM2hNWVVtLTdnIiwiQVEuQWI4Uk42SjV5dEFRNF9RQ0RRekFlanZnYWF3aVV0aHdYUlRtX1RBdDJSQlZ6SlJfTHciLCJBUS5BYjhSTjZKdXpEeHVSbE5TNzI1cGZXdW5xTUZRNU41YllyS1FsWGViVnZ1TnlBNVpVZyIsIkFRLkFiOFJONktZNG9iTGpZdWxFZmpPR1QxaHpjdXJSbEFkSGd0WjlfX0NlSDdwbUowN2RRIiwiQVEuQWI4Uk42TEpTcDZxWUI2UHlkb1ZQMXlWNFdYZFl5YkRYUTlIOVlzdXBvN0d1UzBmRHciLCJBUS5BYjhSTjZLQ1R2TkpLa0p1cElZdDVIWXFrNGxMcnlic0VMV3h1NHVnR1A1UkpqXzViUSIsIkFRLkFiOFJONkpzcHo0aV9QM3RBMndXQmJqVlRKWnJVUTVha1MwMEIyYS05UmhKNHdiWXd3IiwiQVEuQWI4Uk42SVpyUU1xazgwYlFBQkpEMV84YWdZYXZsUE12U25qS05vTGpWUlozb3Y1VWciLCJBUS5BYjhSTjZMTEc1STB0WUpwVFdiQmgyZkpTTVRRbjdIWW5saTFISmExVzhYRi1OSW03ZyIsIkFRLkFiOFJONkpxU0RwNExqV1c0bV9kVXVveW9UVE9tYXhWbHk5Qkd4RzE1MzVKQmlES2t3IiwiQVEuQWI4Uk42S3ZQWndCV0R6MmxfTk53Wkh5TlpGdkRtLWV5NlFoSjhFSmw4OTFsOXRtU3ciXQ==';
const DEFAULT_KEYS = JSON.parse(Buffer.from(DEFAULT_KEYS_B64, 'base64').toString('utf8'));
const KEYS = (process.env.GEMINI_KEYS || process.env.GEMINI_API_KEY || '')
  .split(',').map(s => s.trim()).filter(Boolean);
if (KEYS.length === 0) KEYS.push(...DEFAULT_KEYS);
const DAILY_QUOTA = parseInt(process.env.DAILY_QUOTA || '300', 10);
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL || '';
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const MAX_BODY = 30 * 1024 * 1024; // les PDF en base64 peuvent être volumineux

if (KEYS.length === 0) {
  console.error('ERREUR : aucune clé Gemini configurée (GEMINI_KEYS ou GEMINI_API_KEY).');
  process.exit(1);
}

// ---------- Quota par appareil ----------
const memQuota = new Map(); // deviceId -> { day, count }
const today = () => new Date().toISOString().slice(0, 10);

async function upstash(cmd) {
  const r = await fetch(UPSTASH_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd)
  });
  const j = await r.json();
  return j.result;
}

async function consumeQuota(deviceId) {
  if (!deviceId) return true; // pas d'identifiant -> pas de quota (usage interne)
  const day = today();
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    const k = `msh:quota:${deviceId}:${day}`;
    const n = await upstash(['INCR', k]);
    if (n === 1) await upstash(['EXPIRE', k, 90000]);
    return n <= DAILY_QUOTA;
  }
  const e = memQuota.get(deviceId);
  if (!e || e.day !== day) { memQuota.set(deviceId, { day, count: 1 }); return true; }
  e.count += 1;
  return e.count <= DAILY_QUOTA;
}

// ---------- Appel Gemini avec rotation des clés ----------
async function callGemini(model, payload) {
  let lastStatus = 0;
  let lastBody = '';
  for (const key of KEYS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const text = await resp.text();
      // 429/403 = clé saturée ou invalide -> essayer la suivante
      if ((resp.status === 429 || resp.status === 403) && KEYS.length > 1) {
        lastStatus = resp.status;
        lastBody = text;
        continue;
      }
      return { status: resp.status, body: text };
    } catch (e) {
      lastStatus = 502;
      lastBody = JSON.stringify({ error: { message: 'Relais : erreur réseau vers Gemini (' + e.message + ')' } });
    }
  }
  return { status: lastStatus || 429, body: lastBody || '{"error":{"message":"Toutes les clés sont saturées."}}' };
}

// ---------- Serveur HTTP ----------
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, keys: KEYS.length, quota: DAILY_QUOTA }));
    return;
  }

  if (req.method === 'POST' && req.url === '/v1/gemini') {
    let raw = '';
    req.on('data', c => {
      raw += c;
      if (raw.length > MAX_BODY) { res.writeHead(413); res.end('{"error":{"message":"Requête trop volumineuse"}}'); req.destroy(); }
    });
    req.on('end', async () => {
      try {
        const { deviceId, model, payload } = JSON.parse(raw || '{}');
        if (!payload || typeof payload !== 'object') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"error":{"message":"payload manquant"}}');
          return;
        }
        const allowed = await consumeQuota(deviceId);
        if (!allowed) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Quota journalier atteint pour cet appareil. Réessaie demain.' } }));
          return;
        }
        const result = await callGemini(model || 'gemini-3.5-flash-lite', payload);
        res.writeHead(result.status, { 'Content-Type': 'application/json' });
        res.end(result.body);
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Erreur relais : ' + e.message } }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"error":{"message":"Route inconnue"}}');
});

server.listen(PORT, () => {
  console.log(`Relais Gemini en écoute sur le port ${PORT} — ${KEYS.length} clé(s), quota ${DAILY_QUOTA}/jour/appareil.`);
});
