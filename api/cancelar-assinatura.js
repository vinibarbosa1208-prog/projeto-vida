// /api/cancelar-assinatura.js
// Cancela a assinatura do usuário autenticado no Mercado Pago e marca o
// plano como 'free' no Supabase. Autentica pelo access_token da sessão do
// Supabase (enviado no header Authorization) — nunca confia num user_id
// vindo direto do body.
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  try {
    const authHeader = req.headers.authorization || '';
    const accessToken = authHeader.replace(/^Bearer /i, '');
    if (!accessToken) {
      res.status(401).json({ error: 'Não autenticado' });
      return;
    }

    const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mmfvdzecujukjlfbpjia.supabase.co';
    const ANON_KEY = process.env.SUPABASE_ANON_KEY
      || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1tZnZkemVjdWp1a2psZmJwamlhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk2NzgzOTIsImV4cCI6MjA5NTI1NDM5Mn0.8oby1ts9cRmJ8GnHwJOQlgTDR6jaIlxyhqKVmqHQ2HY';

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${accessToken}` },
    });
    if (!userRes.ok) {
      res.status(401).json({ error: 'Sessão inválida' });
      return;
    }
    const user = await userRes.json();
    const userId = user.id;

    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!SERVICE_KEY) {
      res.status(503).json({ error: 'Cancelamento ainda não configurado (SUPABASE_SERVICE_ROLE_KEY ausente)' });
      return;
    }

    const subRes = await fetch(
      `${SUPABASE_URL}/rest/v1/subscriptions?user_id=eq.${userId}&select=mp_preapproval_id`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
    );
    const rows = await subRes.json();
    const subRow = rows?.[0];
    if (!subRow?.mp_preapproval_id) {
      res.status(404).json({ error: 'Assinatura não encontrada' });
      return;
    }

    const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
    const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${subRow.mp_preapproval_id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    if (!mpRes.ok) {
      const err = await mpRes.json().catch(() => ({}));
      console.error('cancelar-assinatura MP error:', err);
      res.status(502).json({ error: 'Falha ao cancelar no Mercado Pago' });
      return;
    }

    await fetch(`${SUPABASE_URL}/rest/v1/subscriptions?user_id=eq.${userId}`, {
      method: 'PATCH',
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
      },
      // Mantém o acesso até o fim do período já pago (pro_valid_until); só marca o ciclo como cancelado.
      body: JSON.stringify({ ciclo: 'cancelado', updated_at: new Date().toISOString() }),
    });

    res.status(200).json({ ok: true });
  } catch (e) {
    console.error('cancelar-assinatura error:', e);
    res.status(500).json({ error: 'Erro interno' });
  }
};
