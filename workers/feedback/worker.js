// آنيس: الشكاوي والمقترحات → بوت تليجرام
// Cloudflare Worker. الإعدادات (Secrets): BOT_TOKEN من BotFather، و CHAT_ID بتاع محمود.
// لو CHAT_ID لسه مش متحط: افتح /chatid بعد ما تبعت أي رسالة للبوت، وهيطلعلك الرقم.

const ALLOWED = [/^https:\/\/(beta\.)?aneesapp\.live$/, /^https:\/\/[a-z0-9-]+\.anees-beta\.pages\.dev$/, /^https:\/\/anees-beta\.pages\.dev$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const MAX_TEXT = 2000;
const MAX_PHOTO = 5 * 1024 * 1024; // 5 ميجا بعد الضغط في التطبيق (بتطلع عادة أقل من 500 كيلو)
const TYPES = { problem: '🐞 مشكلة', idea: '💡 اقتراح', diag: '🛠 تشخيص (صفحة التسميع)' };

function cors(origin) {
  const ok = origin && ALLOWED.some((r) => r.test(origin));
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' } : {};
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, { method: 'POST', body });
  const data = await r.json().catch(() => ({}));
  if (!data.ok) throw new Error(`telegram ${method}: ${data.description || r.status}`);
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const h = cors(origin);

    // مساعدة لمرة واحدة: معرفة CHAT_ID. بتشتغل بس لو CHAT_ID لسه مش متحط.
    if (request.method === 'GET' && url.pathname === '/chatid') {
      if (env.CHAT_ID) return new Response('CHAT_ID متحط خلاص.', { status: 403 });
      if (!env.BOT_TOKEN) return new Response('حط BOT_TOKEN الأول.', { status: 400 });
      const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getUpdates`);
      const d = await r.json();
      const chats = [...new Map((d.result || []).map((u) => (u.message || u.channel_post || {}).chat).filter(Boolean).map((c) => [c.id, c])).values()];
      if (!chats.length) return new Response('ابعت أي رسالة للبوت من تليجرام الأول، وبعدين افتح الصفحة دي تاني.', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      return new Response(chats.map((c) => `CHAT_ID = ${c.id}   (${[c.first_name, c.last_name].filter(Boolean).join(' ') || c.title || ''} @${c.username || '-'})`).join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    if (request.method === 'OPTIONS') return new Response(null, { status: h['Access-Control-Allow-Origin'] ? 204 : 403, headers: h });
    if (request.method !== 'POST') return new Response('آنيس: الشكاوي والمقترحات', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (!h['Access-Control-Allow-Origin']) return json({ ok: false, error: 'origin' }, 403, {});
    if (!env.BOT_TOKEN || !env.CHAT_ID) return json({ ok: false, error: 'not configured' }, 503, h);

    let form;
    try { form = await request.formData(); } catch (e) { return json({ ok: false, error: 'bad form' }, 400, h); }
    const type = String(form.get('type') || '');
    const message = String(form.get('message') || '').trim().slice(0, MAX_TEXT);
    if (!TYPES[type] || message.length < 2) return json({ ok: false, error: 'invalid' }, 400, h);

    let meta = {};
    try { meta = JSON.parse(String(form.get('meta') || '{}')); } catch (e) {}
    const ua = String(meta.ua || request.headers.get('User-Agent') || '').slice(0, 200);
    const info = [
      `النسخة: ${meta.build || '-'} (${meta.host || '-'})`,
      `متثبّت: ${meta.standalone ? 'أيوه' : 'لأ'} · الشاشة: ${meta.screen || '-'} · المحفوظ: ${meta.items ?? '-'} ربع`,
      `الجهاز: ${ua}`,
      `البلد: ${request.cf && request.cf.country ? request.cf.country : '-'}`
    ].join('\n');
    const text = TYPES[type] + '\n\n' + message + '\n\n— — —\n' + info;

    try {
      const photo = form.get('photo');
      if (photo && typeof photo === 'object' && photo.size > 0) {
        if (photo.size > MAX_PHOTO) return json({ ok: false, error: 'photo too large' }, 413, h);
        const fd = new FormData();
        fd.append('chat_id', env.CHAT_ID);
        fd.append('photo', photo, 'photo.jpg');
        // الكابشن في تليجرام حده 1024 حرف: لو أطول، الصورة لوحدها والنص في رسالة بعدها
        if (text.length <= 1024) fd.append('caption', text);
        await tg(env, 'sendPhoto', fd);
        if (text.length > 1024) await tg(env, 'sendMessage', new URLSearchParams({ chat_id: env.CHAT_ID, text }));
      } else {
        await tg(env, 'sendMessage', new URLSearchParams({ chat_id: env.CHAT_ID, text }));
      }
    } catch (e) {
      return json({ ok: false, error: 'send failed' }, 502, h);
    }
    return json({ ok: true }, 200, h);
  }
};
