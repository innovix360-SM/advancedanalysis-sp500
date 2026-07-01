const CHANNEL         = '-1003949656342';
const CHANNEL_USERNAME = '@advancedtradinganalysis';
const APP_URL         = 'https://advancedanalysis.pages.dev/sp500';
const YAHOO_DAILY     = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d&range=1y';
const YAHOO_HOURLY    = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1h&range=5d';

// ─── Indicators ───────────────────────────────────────────────────────────────

function calcEMA(values, period) {
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out = new Array(period - 1).fill(null);
  out.push(ema);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

function calcRSI(closes, period = 14) {
  let ag = 0, al = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) ag += d; else al -= d;
  }
  ag /= period; al /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + Math.max(d, 0)) / period;
    al = (al * (period - 1) + Math.max(-d, 0)) / period;
  }
  return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
}

function calcATR(candles, period = 14) {
  let atr = 0;
  for (let i = 1; i <= period; i++) {
    atr += Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low  - candles[i - 1].close)
    );
  }
  atr /= period;
  for (let i = period + 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low  - candles[i - 1].close)
    );
    atr = (atr * (period - 1) + tr) / period;
  }
  return atr;
}

function calcVWAP(candles) {
  let tpv = 0, tv = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    tpv += tp * (c.volume || 0);
    tv  += c.volume || 0;
  }
  return tv ? tpv / tv : null;
}

// ─── Data fetch ───────────────────────────────────────────────────────────────

async function fetchCandles(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
  const json = await res.json();
  const r = json.chart.result[0];
  const q = r.indicators.quote[0];
  return r.timestamp
    .map((t, i) => ({
      time: t, open: q.open[i], high: q.high[i],
      low: q.low[i], close: q.close[i], volume: q.volume[i],
    }))
    .filter(c => c.close != null && c.high != null);
}

// ─── Analysis ─────────────────────────────────────────────────────────────────

function analyzeDaily(candles) {
  const closes = candles.map(c => c.close);
  const ema50  = calcEMA(closes, 50);
  const ema200 = calcEMA(closes, 200);
  const rsi    = calcRSI(closes, 14);
  const atr    = calcATR(candles, 14);
  const vwap   = calcVWAP(candles.slice(-50));

  const price = closes.at(-1);
  const prev  = closes.at(-2);
  const e50   = ema50.at(-1);
  const e200  = ema200.at(-1);
  const e50p  = ema50.at(-2);
  const e200p = ema200.at(-2);

  const change    = price - prev;
  const changePct = (change / prev) * 100;

  // Cross detection
  let cross = null;
  if (e50p !== null && e200p !== null) {
    if (e50p <= e200p && e50 > e200) cross = 'golden';
    if (e50p >= e200p && e50 < e200) cross = 'death';
  }

  // Trend
  const bullSignals = [price > e50, price > e200, rsi > 50, price > vwap].filter(Boolean).length;
  const trend      = bullSignals >= 3 ? 'ALCISTA' : bullSignals <= 1 ? 'BAJISTA' : 'NEUTRAL';
  const confidence = Math.round(Math.min(95, 40 + bullSignals * 14));

  return {
    price, change, changePct,
    e50, e200, rsi, atr, vwap,
    atrPct:   (atr / price) * 100,
    distE50:  ((price - e50) / e50) * 100,
    distE200: ((price - e200) / e200) * 100,
    slLong:   price - atr * 1.5,
    slShort:  price + atr * 1.5,
    trend, confidence, cross,
    candle:   candles.at(-1),
  };
}

function analyzeHourly(candles) {
  if (candles.length < 20) return null;
  const closes = candles.map(c => c.close);
  const ema20  = calcEMA(closes, 20);
  const rsi    = calcRSI(closes, 14);
  const price  = closes.at(-1);
  const prev   = closes.at(-2);
  const vwap   = calcVWAP(candles.slice(-24));

  return {
    price,
    change:    price - prev,
    changePct: ((price - prev) / prev) * 100,
    ema20:     ema20.at(-1),
    rsi,
    vwap,
    aboveVWAP: price > vwap,
    aboveEMA:  price > ema20.at(-1),
    rsiZone:   rsi > 70 ? 'SOBRECOMPRADO' : rsi < 30 ? 'SOBREVENDIDO' : 'NEUTRAL',
  };
}

// ─── Message builders ─────────────────────────────────────────────────────────

function fmtPrice(n) { return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtPct(n)   { return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`; }

function trendEmoji(trend) {
  return trend === 'ALCISTA' ? '🟢' : trend === 'BAJISTA' ? '🔴' : '🟡';
}

function rsiBar(rsi) {
  const filled = Math.round(rsi / 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled) + ` ${rsi.toFixed(1)}`;
}

function buildOpenMessage(d, h) {
  const dir   = d.change >= 0 ? '📈' : '📉';
  const trend = trendEmoji(d.trend);
  const rsiZone = d.rsi > 70 ? '⚠️ SOBRECOMPRADO' : d.rsi < 30 ? '⚠️ SOBREVENDIDO' : '✅ Neutral';

  let msg =
    `📊 *S&P 500 — Apertura*\n` +
    `${dir} *$${fmtPrice(d.price)}* ${fmtPct(d.changePct)}\n\n` +
    `${trend} *Tendencia: ${d.trend}* (confianza ${d.confidence}%)\n\n` +
    `*Indicadores diarios*\n` +
    `├ EMA 50:   $${fmtPrice(d.e50)} (${fmtPct(d.distE50)})\n` +
    `├ EMA 200:  $${fmtPrice(d.e200)} (${fmtPct(d.distE200)})\n` +
    `├ VWAP 50d: $${fmtPrice(d.vwap)}\n` +
    `├ RSI 14:   ${rsiBar(d.rsi)} — ${rsiZone}\n` +
    `└ ATR 14:   ${d.atr.toFixed(2)} (${d.atrPct.toFixed(2)}%)\n\n` +
    `*Stops ATR 1.5×*\n` +
    `├ Long SL:  $${fmtPrice(d.slLong)}\n` +
    `└ Short SL: $${fmtPrice(d.slShort)}\n`;

  if (h) {
    const ih = h.change >= 0 ? '▲' : '▼';
    msg +=
      `\n*Intradía (1h)*\n` +
      `├ EMA 20:  $${fmtPrice(h.ema20)} — ${h.aboveEMA ? '▲ Por encima' : '▼ Por debajo'}\n` +
      `├ VWAP 24h: $${fmtPrice(h.vwap)} — ${h.aboveVWAP ? '▲ Por encima' : '▼ Por debajo'}\n` +
      `└ RSI 14h: ${h.rsi.toFixed(1)} — ${h.rsiZone}\n`;
  }

  msg += `\n[📊 Ver análisis completo](${APP_URL})`;
  return msg;
}

function buildCloseMessage(d, h) {
  const dir   = d.change >= 0 ? '📈' : '📉';
  const trend = trendEmoji(d.trend);

  let interpretation = '';
  if (d.trend === 'ALCISTA' && d.rsi > 65)
    interpretation = '⚠️ Tendencia alcista pero RSI elevado — cuidado con compras nuevas.';
  else if (d.trend === 'ALCISTA')
    interpretation = '✅ Tendencia alcista saludable. Dips cerca de EMA50 son zonas de entrada.';
  else if (d.trend === 'BAJISTA' && d.rsi < 35)
    interpretation = '⚠️ Tendencia bajista y RSI bajo — posible rebote técnico cerca.';
  else if (d.trend === 'BAJISTA')
    interpretation = '🔴 Tendencia bajista activa. EMA200 en $' + fmtPrice(d.e200) + ' es soporte clave.';
  else
    interpretation = '🟡 Mercado en rango. EMA50/EMA200 como referencia de dirección.';

  let msg =
    `📊 *S&P 500 — Cierre*\n` +
    `${dir} *$${fmtPrice(d.price)}* ${fmtPct(d.changePct)}\n\n` +
    `${trend} *${d.trend}* · Confianza: ${d.confidence}%\n\n` +
    `*Balance del día*\n` +
    `├ Apertura:  $${fmtPrice(d.candle.open)}\n` +
    `├ Máximo:    $${fmtPrice(d.candle.high)}\n` +
    `├ Mínimo:    $${fmtPrice(d.candle.low)}\n` +
    `└ Cierre:    $${fmtPrice(d.price)}\n\n` +
    `*Niveles clave*\n` +
    `├ EMA 50:    $${fmtPrice(d.e50)}\n` +
    `├ EMA 200:   $${fmtPrice(d.e200)}\n` +
    `└ RSI 14:    ${d.rsi.toFixed(1)}\n\n` +
    `${interpretation}\n\n` +
    `[📊 Ver análisis completo](${APP_URL})`;

  return msg;
}

function buildCrossMessage(d) {
  if (d.cross === 'golden') {
    return (
      `🏆 *GOLDEN CROSS — S&P 500*\n\n` +
      `La EMA 50 acaba de cruzar POR ENCIMA de la EMA 200.\n` +
      `Históricamente, esto señala el inicio de un ciclo alcista.\n\n` +
      `*Precio actual: $${fmtPrice(d.price)}*\n` +
      `├ EMA 50:  $${fmtPrice(d.e50)}\n` +
      `├ EMA 200: $${fmtPrice(d.e200)}\n` +
      `└ RSI 14:  ${d.rsi.toFixed(1)}\n\n` +
      `⚠️ Confirmar con volumen y RSI sostenido > 50.\n\n` +
      `[📊 Ver gráfico](${APP_URL})`
    );
  }
  return (
    `💀 *DEATH CROSS — S&P 500*\n\n` +
    `La EMA 50 acaba de cruzar POR DEBAJO de la EMA 200.\n` +
    `Señal bajista de largo plazo. Precaución.\n\n` +
    `*Precio actual: $${fmtPrice(d.price)}*\n` +
    `├ EMA 50:  $${fmtPrice(d.e50)}\n` +
    `├ EMA 200: $${fmtPrice(d.e200)}\n` +
    `└ RSI 14:  ${d.rsi.toFixed(1)}\n\n` +
    `🔴 Posibles soportes: EMA200 en $${fmtPrice(d.e200)}, SL en $${fmtPrice(d.slShort)}.\n\n` +
    `[📊 Ver gráfico](${APP_URL})`
  );
}

// ─── Telegram ─────────────────────────────────────────────────────────────────

async function sendTelegram(text, env) {
  const token = env.BOT_TOKEN;
  if (!token) throw new Error('BOT_TOKEN no configurado');
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id:    CHANNEL,
      text,
      parse_mode: 'Markdown',
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [[
          { text: '📊 Ver análisis', url: APP_URL },
          { text: '📡 Canal',       url: `https://t.me/${CHANNEL_USERNAME.replace('@','')}` },
        ]],
      },
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Telegram error: ${err}`);
  }
  return res.json();
}

// ─── Supabase — cross dedup ───────────────────────────────────────────────────
// Stores last cross event so we don't re-send it every cron.

async function getLastCross(env) {
  const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_ANON_KEY;
  if (!key) return null;
  try {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/sp500_state?key=eq.last_cross&select=value`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } }
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return rows[0]?.value ?? null;
  } catch { return null; }
}

async function setLastCross(type, env) {
  const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_ANON_KEY;
  if (!key) return;
  try {
    await fetch(`${env.SUPABASE_URL}/rest/v1/sp500_state`, {
      method:  'POST',
      headers: {
        apikey:        key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer:        'resolution=merge-duplicates',
      },
      body: JSON.stringify({ key: 'last_cross', value: type, updated_at: new Date().toISOString() }),
    });
  } catch {}
}

// ─── Main handler ─────────────────────────────────────────────────────────────

async function runSignal(isClose, env) {
  const [dailyCandles, hourlyCandles] = await Promise.all([
    fetchCandles(YAHOO_DAILY),
    fetchCandles(YAHOO_HOURLY).catch(() => []),
  ]);

  const d = analyzeDaily(dailyCandles);
  const h = hourlyCandles.length >= 20 ? analyzeHourly(hourlyCandles) : null;

  // Cross alert — only send once per cross event
  if (d.cross) {
    const lastCross = await getLastCross(env);
    const crossKey  = `${d.cross}_${d.candle.time}`;
    if (lastCross !== crossKey) {
      await sendTelegram(buildCrossMessage(d), env);
      await setLastCross(crossKey, env);
    }
  }

  // Daily open or close message
  const msg = isClose ? buildCloseMessage(d, h) : buildOpenMessage(d, h);
  await sendTelegram(msg, env);
}

export default {
  async scheduled(event, env, ctx) {
    // 14:00 UTC = open (9 AM ET), 20:00 UTC = pre-close (3 PM ET)
    const isClose = new Date(event.scheduledTime).getUTCHours() >= 18;
    ctx.waitUntil(runSignal(isClose, env));
  },

  // HTTP endpoint for manual testing: GET /test or GET /test?close=1
  async fetch(request, env) {
    const url  = new URL(request.url);
    if (url.pathname !== '/test') {
      return new Response('SP500 Signal Worker. GET /test to trigger manually.', { status: 200 });
    }
    try {
      const isClose = url.searchParams.has('close');
      await runSignal(isClose, env);
      return new Response('Signal sent', { status: 200 });
    } catch (e) {
      return new Response(`Error: ${e.message}`, { status: 500 });
    }
  },
};
