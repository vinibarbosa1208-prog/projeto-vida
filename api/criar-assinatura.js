// /api/criar-assinatura.js
// Cria uma assinatura recorrente (preapproval) no Mercado Pago e devolve o
// link de checkout hospedado (init_point) pro front-end redirecionar o usuário.
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  try {
    const { ciclo } = req.body || {};
    if (!ciclo || !['mensal', 'anual'].includes(ciclo)) {
      res.status(400).json({ error: 'Parâmetro inválido (ciclo: mensal ou anual)' });
      return;
    }

    // Usuário vem da sessão do Supabase (header Authorization), nunca do body.
    const accessToken = (req.headers.authorization || '').replace(/^Bearer /i, '');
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
    const authUser = await userRes.json();
    const user_id = authUser.id;
    const email = authUser.email;
    if (!user_id || !email) {
      res.status(401).json({ error: 'Sessão inválida' });
      return;
    }

    const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
    if (!MP_ACCESS_TOKEN) {
      res.status(503).json({ error: 'Checkout ainda não configurado (MP_ACCESS_TOKEN ausente)' });
      return;
    }

    const SITE_URL = process.env.SITE_URL || 'https://projeto-vida-ten.vercel.app';
    const plano = ciclo === 'anual'
      ? { reason: 'RITOX Pro — Anual', transaction_amount: 197, frequency: 12 }
      : { reason: 'RITOX Pro — Mensal', transaction_amount: 29, frequency: 1 };

    // Nome exibido na fatura do cartão do assinante (máx. 13 caracteres —
    // limite documentado pela API do Mercado Pago). Ajustável via env var
    // sem precisar mexer no código; "JOGO DA VIDA" já cabe no limite.
    // Obs: esse campo é documentado oficialmente pro Checkout Pro
    // (/checkout/preferences); pra Assinaturas (preapproval) não há
    // confirmação oficial de suporte, mas mandamos mesmo assim — se o MP
    // ignorar, não quebra nada.
    const statementDescriptor = (process.env.MP_STATEMENT_DESCRIPTOR || 'RITOX').slice(0, 13);

    const body = {
      reason: plano.reason,
      external_reference: user_id,
      payer_email: email,
      back_url: `${SITE_URL}/?upgrade=ok`,
      auto_recurring: {
        frequency: plano.frequency,
        frequency_type: 'months',
        transaction_amount: plano.transaction_amount,
        currency_id: 'BRL',
      },
      status: 'pending',
      statement_descriptor: statementDescriptor,
    };

    const mpRes = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify(body),
    });
    const data = await mpRes.json();

    if (!mpRes.ok) {
      console.error('MP criar-assinatura error:', data);
      res.status(502).json({ error: data.message || 'Falha ao criar assinatura no Mercado Pago' });
      return;
    }

    res.status(200).json({ init_point: data.init_point });
  } catch (e) {
    console.error('criar-assinatura error:', e);
    res.status(500).json({ error: 'Erro interno' });
  }
};
