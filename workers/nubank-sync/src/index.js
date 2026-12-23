const PLUGGY_BASE_URL = 'https://api.pluggy.ai';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const MAX_PAGES_PER_ACCOUNT = 5;
const FIRESTORE_COMMIT_CHUNK = 200;

let cachedJwks = null;
let cachedJwksExpiresAt = 0;

function corsHeaders(request, env) {
    const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    let allowOrigin = '*';

    if (!allowed.includes('*')) {
        allowOrigin = allowed.includes(origin) ? origin : allowed[0] || '';
    }

    return {
        'Access-Control-Allow-Origin': allowOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Vary': 'Origin'
    };
}

function jsonResponse(body, status, request, env) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...corsHeaders(request, env)
        }
    });
}

function base64UrlToUint8Array(input) {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function uint8ArrayToBase64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function textToBase64Url(text) {
    return uint8ArrayToBase64Url(new TextEncoder().encode(text));
}

function parseJsonFromBase64Url(segment) {
    return JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(segment)));
}

function pemToArrayBuffer(pem) {
    const clean = pem
        .replace(/\\n/g, '\n')
        .replace(/-----BEGIN PRIVATE KEY-----/g, '')
        .replace(/-----END PRIVATE KEY-----/g, '')
        .replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

async function getGoogleJwks() {
    const now = Date.now();
    if (cachedJwks && now < cachedJwksExpiresAt) {
        return cachedJwks;
    }

    const res = await fetch(GOOGLE_JWKS_URL);
    if (!res.ok) {
        throw new Error(`Falha ao obter chaves públicas do Firebase Auth (${res.status}).`);
    }

    const cacheControl = res.headers.get('Cache-Control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
    const maxAgeSec = maxAgeMatch ? Math.min(parseInt(maxAgeMatch[1], 10), 3600) : 300;

    const data = await res.json();
    cachedJwks = data.keys || [];
    cachedJwksExpiresAt = now + maxAgeSec * 1000;
    return cachedJwks;
}

async function verifyFirebaseIdToken(token, projectId, allowedEmail) {
    const parts = token.split('.');
    if (parts.length !== 3) {
        throw new Error('Token Firebase inválido.');
    }

    const [headerB64, payloadB64, sigB64] = parts;
    const header = parseJsonFromBase64Url(headerB64);
    const payload = parseJsonFromBase64Url(payloadB64);

    if (header.alg !== 'RS256' || !header.kid) {
        throw new Error('Algoritmo de token não suportado.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIssuer = `https://securetoken.google.com/${projectId}`;

    if (payload.aud !== projectId) throw new Error('Token pertence a outro projeto Firebase.');
    if (payload.iss !== expectedIssuer) throw new Error('Emissor do token inválido.');
    if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Subject do token inválido.');
    if (!payload.exp || payload.exp <= nowSec) throw new Error('Sessão expirada. Faça login novamente.');
    if (payload.iat && payload.iat > nowSec + 300) throw new Error('Token emitido no futuro.');

    const jwks = await getGoogleJwks();
    const jwk = jwks.find((k) => k.kid === header.kid);
    if (!jwk) {
        throw new Error('Chave pública do token não encontrada.');
    }

    const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
    );

    const verified = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        key,
        base64UrlToUint8Array(sigB64),
        new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );

    if (!verified) {
        throw new Error('Assinatura do token Firebase inválida.');
    }

    if (allowedEmail) {
        const tokenEmail = (payload.email || '').toLowerCase();
        if (tokenEmail !== allowedEmail.toLowerCase()) {
            throw new Error('E-mail não autorizado a sincronizar.');
        }
    }

    return payload;
}

async function getFirestoreAccessToken(serviceAccountJson) {
    const sa = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
    if (!sa?.client_email || !sa?.private_key) {
        throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON inválido ou incompleto.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const headerB64 = textToBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimsB64 = textToBase64Url(JSON.stringify({
        iss: sa.client_email,
        sub: sa.client_email,
        aud: GOOGLE_OAUTH_TOKEN_URL,
        scope: 'https://www.googleapis.com/auth/datastore',
        iat: nowSec,
        exp: nowSec + 3600
    }));

    const signingInput = `${headerB64}.${claimsB64}`;
    const cryptoKey = await crypto.subtle.importKey(
        'pkcs8',
        pemToArrayBuffer(sa.private_key),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign']
    );

    const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        cryptoKey,
        new TextEncoder().encode(signingInput)
    );

    const assertion = `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(signature))}`;
    const tokenRes = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`
    });

    if (!tokenRes.ok) {
        const errText = await tokenRes.text();
        throw new Error(`Falha ao autenticar no Google Cloud (${tokenRes.status}): ${errText}`);
    }

    const tokenData = await tokenRes.json();
    return tokenData.access_token;
}

async function getPluggyApiKey(env) {
    const res = await fetch(`${PLUGGY_BASE_URL}/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            clientId: env.PLUGGY_CLIENT_ID,
            clientSecret: env.PLUGGY_CLIENT_SECRET
        })
    });

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Falha ao autenticar na Pluggy (${res.status}): ${errText}`);
    }

    const data = await res.json();
    return data.apiKey;
}

async function fetchPluggyJson(url, apiKey) {
    const res = await fetch(url, {
        headers: {
            'X-API-KEY': apiKey,
            'Accept': 'application/json'
        }
    });

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Erro na API Pluggy (${res.status}) em ${url}: ${errText}`);
    }

    return res.json();
}

function mapCategory(tx, type) {
    const rawCat = (tx.category || '').trim();
    const map = {
        'Transfers': type === 'in' ? 'Venda Serviço' : 'Outros',
        'PIX': type === 'in' ? 'Venda Serviço' : 'Outros',
        'Food and Drinks': 'Alimentação',
        'Restaurants': 'Alimentação',
        'Groceries': 'Alimentação',
        'Taxes': 'Imposto',
        'Electronics': 'Equipamento',
        'Services': 'Outros'
    };

    if (map[rawCat]) return map[rawCat];
    if (rawCat) return rawCat;
    return type === 'in' ? 'Nubank (Entrada)' : 'Nubank (Saída)';
}

function sanitizeDocId(rawId) {
    return `pluggy_${String(rawId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)}`;
}

function toFirestoreTransaction(tx, account) {
    const rawAmount = Number(tx.amount);
    if (!Number.isFinite(rawAmount) || rawAmount === 0) return null;

    // Na Pluggy: conta BANK -> positivo = entrada, negativo = saída.
    // Cartão CREDIT -> positivo = compra (saída), negativo = pagamento/estorno (entrada).
    const isCredit = account.type === 'CREDIT';
    const type = isCredit ? (rawAmount > 0 ? 'out' : 'in') : (rawAmount >= 0 ? 'in' : 'out');
    const externalId = String(tx.providerId || tx.id);
    const dateStr = typeof tx.date === 'string' && tx.date.length >= 10
        ? tx.date.slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    const description = (tx.description || tx.descriptionRaw || 'Movimentação Nubank').trim();

    return {
        docId: sanitizeDocId(externalId),
        externalId,
        fields: {
            type: { stringValue: type },
            val: { doubleValue: Math.abs(rawAmount) },
            date: { stringValue: dateStr },
            desc: { stringValue: description },
            category: { stringValue: mapCategory(tx, type) },
            clientId: { nullValue: null },
            source: { stringValue: 'nubank' },
            externalId: { stringValue: externalId },
            pluggyId: { stringValue: String(tx.id) },
            accountId: { stringValue: String(account.id) },
            status: { stringValue: String(tx.status || 'POSTED') },
            syncedAt: { stringValue: new Date().toISOString() }
        }
    };
}

async function fetchExistingNubankIds(projectId, accessToken) {
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:runQuery`;
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            structuredQuery: {
                from: [{ collectionId: 'transactions' }],
                where: {
                    fieldFilter: {
                        field: { fieldPath: 'source' },
                        op: 'EQUAL',
                        value: { stringValue: 'nubank' }
                    }
                },
                select: {
                    fields: [{ fieldPath: 'externalId' }]
                }
            }
        })
    });

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Erro ao consultar transações existentes (${res.status}): ${errText}`);
    }

    const rows = await res.json();
    const ids = new Set();
    for (const row of rows) {
        const ext = row?.document?.fields?.externalId?.stringValue;
        if (ext) ids.add(ext);
    }
    return ids;
}

async function commitTransactions(projectId, accessToken, items) {
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:commit`;
    const baseDocPath = `projects/${projectId}/databases/(default)/documents/transactions`;

    for (let i = 0; i < items.length; i += FIRESTORE_COMMIT_CHUNK) {
        const chunk = items.slice(i, i + FIRESTORE_COMMIT_CHUNK);
        const writes = chunk.map((item) => ({
            update: {
                name: `${baseDocPath}/${item.docId}`,
                fields: item.fields
            }
        }));

        const res = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ writes })
        });

        if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Erro ao gravar lote no Firestore (${res.status}): ${errText}`);
        }
    }
}

async function syncNubankToFirestore(env) {
    const required = ['PLUGGY_CLIENT_ID', 'PLUGGY_CLIENT_SECRET', 'PLUGGY_ITEM_ID', 'FIREBASE_SERVICE_ACCOUNT_JSON'];
    const missing = required.filter((key) => !env[key]);
    if (missing.length) {
        throw new Error(`Variáveis secretas ausentes no Worker: ${missing.join(', ')}`);
    }

    const projectId = env.FIREBASE_PROJECT_ID || 'banco-de-dados-do-gerenciador';
    const daysBack = Math.max(1, Math.min(365, parseInt(env.SYNC_DAYS_BACK || '30', 10) || 30));
    const includeCredit = String(env.INCLUDE_CREDIT_CARDS || 'false').toLowerCase() === 'true';

    const fromDate = new Date(Date.now() - daysBack * 86400 * 1000).toISOString().slice(0, 10);
    const apiKey = await getPluggyApiKey(env);

    // 1. Verifica status da conexão Open Finance
    const item = await fetchPluggyJson(`${PLUGGY_BASE_URL}/items/${encodeURIComponent(env.PLUGGY_ITEM_ID)}`, apiKey);
    if (item?.error?.code === 'USER_AUTHORIZATION_EXPIRED' || item?.status === 'LOGIN_ERROR') {
        throw new Error('Autorização do Open Finance expirada. Renove a conexão do Nubank no Meu Pluggy.');
    }

    // 2. Lista contas e filtra BANK (e CREDIT se habilitado)
    const accountsRes = await fetchPluggyJson(
        `${PLUGGY_BASE_URL}/accounts?itemId=${encodeURIComponent(env.PLUGGY_ITEM_ID)}`,
        apiKey
    );
    const accounts = (accountsRes.results || []).filter((acc) =>
        acc.type === 'BANK' || (includeCredit && acc.type === 'CREDIT')
    );

    if (!accounts.length) {
        return { ok: true, accountsChecked: 0, imported: 0, skipped: 0, warnings: ['Nenhuma conta elegível encontrada neste item.'] };
    }

    // 3. Busca transações usando GET /v2/transactions (paginação por cursor)
    const candidates = [];
    let skippedPending = 0;
    const warnings = [];

    for (const acc of accounts) {
        let nextUrl = `${PLUGGY_BASE_URL}/v2/transactions?accountId=${encodeURIComponent(acc.id)}&createdAtFrom=${encodeURIComponent(fromDate)}`;
        let pageCount = 0;

        while (nextUrl && pageCount < MAX_PAGES_PER_ACCOUNT) {
            const page = await fetchPluggyJson(nextUrl, apiKey);
            for (const tx of page.results || []) {
                if (tx.status === 'PENDING') {
                    skippedPending++;
                    continue;
                }
                const mapped = toFirestoreTransaction(tx, acc);
                if (mapped) candidates.push(mapped);
            }

            pageCount++;
            if (page.next) {
                nextUrl = page.next.startsWith('http')
                    ? page.next
                    : `${PLUGGY_BASE_URL}/v2/transactions${page.next.startsWith('?') ? '' : '?'}${page.next}`;
            } else {
                nextUrl = null;
            }
        }

        if (nextUrl) {
            warnings.push(`Conta ${acc.name || acc.id} atingiu o limite de ${MAX_PAGES_PER_ACCOUNT} páginas nesta execução.`);
        }
    }

    // 4. Deduplica usando os externalId já gravados no Firestore
    const accessToken = await getFirestoreAccessToken(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    const existingIds = await fetchExistingNubankIds(projectId, accessToken);

    const seenInRun = new Set();
    const toInsert = [];
    let skippedExisting = 0;

    for (const itemTx of candidates) {
        if (existingIds.has(itemTx.externalId) || seenInRun.has(itemTx.externalId)) {
            skippedExisting++;
            continue;
        }
        seenInRun.add(itemTx.externalId);
        toInsert.push(itemTx);
    }

    if (toInsert.length > 0) {
        await commitTransactions(projectId, accessToken, toInsert);
    }

    return {
        ok: true,
        accountsChecked: accounts.length,
        imported: toInsert.length,
        skipped: skippedExisting + skippedPending,
        warnings,
        syncedAt: new Date().toISOString()
    };
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(request, env) });
        }

        if (url.pathname === '/health' && request.method === 'GET') {
            return jsonResponse({ ok: true, service: 'gerenciador-sg-nubank-sync' }, 200, request, env);
        }

        if (url.pathname === '/sync' && request.method === 'POST') {
            try {
                const authHeader = request.headers.get('Authorization') || '';
                const match = authHeader.match(/^Bearer\s+(.+)$/i);
                if (!match) {
                    return jsonResponse({ ok: false, error: 'Cabeçalho Authorization Bearer ausente.' }, 401, request, env);
                }

                const projectId = env.FIREBASE_PROJECT_ID || 'banco-de-dados-do-gerenciador';
                await verifyFirebaseIdToken(match[1].trim(), projectId, env.ALLOWED_EMAIL);

                const result = await syncNubankToFirestore(env);
                return jsonResponse(result, 200, request, env);
            } catch (error) {
                const message = error instanceof Error ? error.message : 'Erro interno ao sincronizar.';
                const isAuthError = /token|sessão|e-mail|autorizado/i.test(message);
                return jsonResponse({ ok: false, error: message }, isAuthError ? 401 : 500, request, env);
            }
        }

        return jsonResponse({ ok: false, error: 'Rota não encontrada.' }, 404, request, env);
    },

    async scheduled(_event, env, ctx) {
        ctx.waitUntil(
            syncNubankToFirestore(env)
                .then((result) => console.log('Sync Nubank (cron):', JSON.stringify(result)))
                .catch((err) => console.error('Erro sync Nubank (cron):', err))
        );
    }
};
