import fs from 'fs';
import path from 'path';

// Ticket store for the testing phase.
// - On Vercel: connect Vercel KV / Upstash Redis (Storage tab). It sets
//   KV_REST_API_URL + KV_REST_API_TOKEN and tickets persist properly.
//   Without KV, Vercel filesystem is temporary (/tmp) and tickets can
//   disappear between requests - fine for a 5-minute smoke test only.
// - Local / in-house server: data/tickets.json file.
// Move to PostgreSQL before production volume.
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
// Vercel Marketplace Redis (redis-amber-lantern type) gives REDIS_URL
// (TCP), not REST. Support both.
const REDIS_URL = process.env.REDIS_URL || process.env.KV_URL;
const HAS_KV = Boolean((KV_URL && KV_TOKEN) || REDIS_URL);
const DATA_DIR = process.env.TICKET_DATA_DIR || (process.env.VERCEL ? '/tmp/fru-crm-data' : path.join(process.cwd(), 'data'));
const DATA_FILE = path.join(DATA_DIR, 'tickets.json');

async function kvCommand(cmd) {
  const res = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!res.ok) throw new Error('KV ' + res.status);
  return (await res.json()).result;
}

async function redisClient() {
  const { createClient } = await import('redis');
  const client = createClient({ url: REDIS_URL, socket: { connectTimeout: 5000 } });
  client.on('error', () => {});
  await client.connect();
  return client;
}

async function storeGet(key) {
  if (KV_URL && KV_TOKEN) return kvCommand(['GET', key]);
  const client = await redisClient();
  try { return await client.get(key); } finally { await client.quit().catch(() => {}); }
}

async function storeSet(key, value) {
  if (KV_URL && KV_TOKEN) return kvCommand(['SET', key, value]);
  const client = await redisClient();
  try { return await client.set(key, value); } finally { await client.quit().catch(() => {}); }
}

export async function loadTickets() {
  if (HAS_KV) {
    try {
      const raw = await storeGet('fru:tickets');
      return raw ? JSON.parse(raw) : [];
    } catch { return []; }
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return [];
  }
}

async function saveTickets(tickets) {
  if (HAS_KV) {
    await storeSet('fru:tickets', JSON.stringify(tickets));
    return;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(tickets, null, 2));
}

// Chatomatic payload field names are not confirmed yet, so accept the
// common shapes: flat fields or nested contact/message objects.
function deepFind(obj, keys, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return undefined;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const found = deepFind(v, keys, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

function allStrings(obj, out = [], depth = 0) {
  if (!obj || depth > 6) return out;
  if (typeof obj === 'string') { out.push(obj); return out; }
  if (typeof obj === 'object') for (const v of Object.values(obj)) allStrings(v, out, depth + 1);
  return out;
}

export function normalizeIncoming(body, channel) {
  // Meta WhatsApp Cloud API format forwarded by Chatomatic:
  // {object, entry:[{changes:[{value:{contacts:[{profile:{name},wa_id}],
  //   messages:[{from,id,type,text:{body}}]}}]}]}
  const metaValue = body?.entry?.[0]?.changes?.[0]?.value;
  const metaMsg = metaValue?.messages?.[0];
  if (metaMsg) {
    return {
      channel,
      message: metaMsg.text?.body || metaMsg.caption || metaMsg.button?.text || metaMsg.interactive?.button_reply?.title || '',
      phone: String(metaMsg.from || metaValue.contacts?.[0]?.wa_id || '').replace(/\D/g, ''),
      name: metaValue.contacts?.[0]?.profile?.name || 'WhatsApp Customer',
      email: '',
      messageId: metaMsg.id || '',
    };
  }
  let message =
    deepFind(body, ['message_text', 'msg_text', 'message_body', 'chat_message', 'incoming_message', 'user_message', 'customer_message', 'msg', 'text', 'body', 'content', 'last_message', 'message', 'query', 'caption']) || '';
  // Fallback for unknown provider payloads: longest human-looking string
  // (not an ID, URL, phone or timestamp) is treated as the message.
  // Also overrides generic values like "whatsapp" that some providers put
  // in a message/channel field while the real text sits in another field.
  const GENERIC = new Set(['whatsapp', 'email', 'text', 'image', 'audio', 'video', 'document', 'incoming', 'incoming_message', 'message', 'chat', 'general support']);
  const candidates = allStrings(body).filter((x) =>
    x.trim().length >= 3 && !GENERIC.has(x.trim().toLowerCase()) && !/^https?:\/\//i.test(x) && !/^[A-Za-z0-9_-]{16,}$/.test(x.trim()) &&
    !/^\+?\d[\d\s-]{8,}$/.test(x.trim()) && !/^\d{4}-\d{2}-\d{2}/.test(x));
  candidates.sort((a, b) => b.length - a.length);
  if (!message || message.length < 3 || GENERIC.has(message.trim().toLowerCase()) ||
      (candidates[0] && candidates[0].length > message.length + 15 && !candidates[0].includes(message))) {
    if (candidates[0]) message = candidates[0].trim();
  }
  let phone = (deepFind(body, ['whatsapp_number', 'wa_id', 'phone_number', 'phone', 'mobile', 'contact_number', 'from', 'sender', 'number', 'msisdn']) || '').replace(/\D/g, '');
  if (!phone) {
    const found = allStrings(body).map((x) => x.replace(/\D/g, '')).find((x) => x.length >= 10 && x.length <= 13);
    if (found) phone = found;
  }
  const name = deepFind(body, ['contact_name', 'customer_name', 'profile_name', 'sender_name', 'push_name', 'name']) || 'WhatsApp Customer';
  const email = deepFind(body, ['from_email', 'email']) || '';
  const messageId = deepFind(body, ['message_id', 'wamid', 'event_id', 'id']) || '';
  return { channel, message, phone, name, email, messageId };
}

export function extractAwb(message, senderPhone = '') {
  if (!message) return '';
  const text = message.toUpperCase();
  // 1. Labelled AWB: "AWB 123...", "airway bill no: ...", "waybill ..."
  const labelled = text.match(/(?:AWB|AIRWAY\s*BILL|WAYBILL|TRACKING\s*(?:ID|NO|NUMBER)?|LR\s*NO)[^A-Z0-9]{0,6}([A-Z]{0,4}\d{6,15})/);
  if (labelled) return labelled[1];
  // 2. Alphanumeric AWB like FRU100002 / DEL123456789
  const alpha = text.match(/\b[A-Z]{2,4}\d{6,12}\b/);
  if (alpha) return alpha[0];
  // 3. Long numeric AWB (11-15 digits)
  const longNum = text.match(/\b\d{11,15}\b/);
  if (longNum) return longNum[0];
  // 4. 9-10 digit number that is not the sender's own phone
  const nums = text.match(/\b\d{9,10}\b/g) || [];
  const own = senderPhone.slice(-10);
  const cand = nums.find((n) => n.slice(-10) !== own);
  return cand || '';
}

const CATEGORY_RULES = [
  ['NDR / address', /(ndr|address|reattempt|re-attempt|galat|wrong address|not available|unavailable)/i],
  ['Not delivered', /(not delivered|nahi mila|nahin mila|delivery nahi|undelivered)/i],
  ['Delay / stuck', /(delay|stuck|late|deri|atka|no update|update nahi)/i],
  ['RTO / return', /(rto|return|wapas|reverse)/i],
  ['Pickup issue', /(pickup|pick up|collect)/i],
  ['COD / payment', /(cod|remittance|payment|paisa|amount)/i],
  ['Damage / lost', /(damage|broken|toota|lost|missing|gum)/i],
  ['Tracking status', /(track|status|kahan|where|kab milega|kab aayega)/i],
];

function fallbackClassify(message, awb) {
  const hit = CATEGORY_RULES.find(([, re]) => re.test(message));
  const category = hit ? hit[0] : 'General support';
  const urgent = /(urgent|jaldi|immediately|complaint|angry|legal|consumer)/i.test(message);
  return {
    category,
    priority: urgent ? 'High' : 'Normal',
    summary: `Customer wants help with ${category.toLowerCase()}${awb ? ' for AWB ' + awb : ' (AWB not given yet)'}.`,
    source: 'rule-fallback',
  };
}

async function claudeClassify(message, awb) {
  const fallback = fallbackClassify(message, awb);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return fallback;
  try {
    const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.mwapi.dev').replace(/\/$/, '');
    const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(base + '/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model, max_tokens: 300, thinking: { type: 'disabled' },
        messages: [{ role: 'user', content: `You triage FR U Logistics support messages (English/Hindi/Hinglish). Reply with JSON only, no other text: {"awb":"","category":"","priority":"Normal|High","summary":"one short sentence: what support the customer wants"}. Category one of: NDR / address, Not delivered, Delay / stuck, RTO / return, Pickup issue, COD / payment, Damage / lost, Tracking status, General support. AWB only if a number/code in the message is clearly the airway bill; never invent one. Message: ${JSON.stringify(message)}` }],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('Claude ' + res.status);
    const data = await res.json();
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    // Accept Claude's AWB only if it appears verbatim in the message.
    const claudeAwb = parsed.awb && message.toUpperCase().includes(String(parsed.awb).toUpperCase())
      ? String(parsed.awb).toUpperCase() : '';
    return {
      awb: awb || claudeAwb,
      category: parsed.category || fallback.category,
      priority: parsed.priority === 'High' ? 'High' : 'Normal',
      summary: parsed.summary || fallback.summary,
      source: 'claude',
    };
  } catch {
    return { ...fallback, awb };
  }
}

export const ASK_AWB_TEXT =
  'Hello, thank you for contacting FR U Logistics. Please share your airway bill / AWB number so our support team can check your shipment and help you.';

const IGNORED_EVENTS = /(^|_|\b)(sent|delivered|read|failed|deleted|template|phone_?number|account|calls?|outgoing|outbound|status)($|_|\b)/i;

export async function logWebhookAttempt(entry) {
  try {
    let log = [];
    if (HAS_KV) {
      const raw = await storeGet('fru:webhook-debug').catch(() => null);
      if (raw) log = JSON.parse(raw);
      log.unshift(entry);
      await storeSet('fru:webhook-debug', JSON.stringify(log.slice(0, 20)));
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const f = path.join(DATA_DIR, 'webhook-debug.json');
      try { log = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
      log.unshift(entry);
      fs.writeFileSync(f, JSON.stringify(log.slice(0, 20), null, 2));
    }
  } catch {}
}

export async function loadWebhookDebug() {
  if (HAS_KV) {
    try { const raw = await storeGet('fru:webhook-debug'); return raw ? JSON.parse(raw) : []; } catch { return []; }
  }
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'webhook-debug.json'), 'utf8')); } catch { return []; }
}

export async function handleIncoming(body, channel = 'WhatsApp') {
  // Chatomatic can send many channel events (Sent/Delivered/Read/Failed/
  // Deleted/Template/Phone Number/Account/Calls/Outgoing). Only incoming
  // customer messages become tickets; acknowledge the rest with 200 so
  // Chatomatic does not retry or disable the webhook.
  const eventType = String(body?.event || body?.event_type || body?.type || body?.direction || '');
  if (eventType && IGNORED_EVENTS.test(eventType) && !/incoming|inbound|received/i.test(eventType)) {
    return { ok: true, ignored: true, event: eventType, action: 'ignored_event' };
  }
  if (process.env.WEBHOOK_DEBUG === '1') {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const logFile = path.join(DATA_DIR, 'webhook-debug.json');
      let log = [];
      try { log = JSON.parse(fs.readFileSync(logFile, 'utf8')); } catch {}
      log.unshift({ at: new Date().toISOString(), channel, body });
      fs.writeFileSync(logFile, JSON.stringify(log.slice(0, 20), null, 2));
    } catch {}
  }
  const metaValue = body?.entry?.[0]?.changes?.[0]?.value;
  if (metaValue && !metaValue.messages?.length) {
    return { ok: true, ignored: true, action: 'ignored_status_event' };
  }
  const incoming = normalizeIncoming(body, channel);
  if (!incoming.message) {
    return { ok: false, error: 'No message text found in payload. Check Chatomatic field mapping.', receivedKeys: Object.keys(body || {}) };
  }
  const tickets = await loadTickets();
  // Dedupe: same message id already processed (webhook retries).
  if (incoming.messageId && tickets.some((t) => t.messages?.some((m) => m.messageId === incoming.messageId))) {
    const t = tickets.find((t) => t.messages?.some((m) => m.messageId === incoming.messageId));
    return { ok: true, duplicate: true, ticketId: t.id, status: t.status, awb: t.awb, action: 'duplicate_ignored' };
  }

  let awb = extractAwb(incoming.message, incoming.phone);
  const ai = await claudeClassify(incoming.message, awb);
  awb = ai.awb || awb;

  const now = new Date().toISOString();
  const sameCustomer = (t) =>
    t.channel === channel &&
    ((incoming.phone && t.phone === incoming.phone) || (incoming.email && t.email === incoming.email));
  // Merge into an open ticket: waiting-for-AWB ticket from same customer,
  // or open ticket for same customer + same AWB.
  let ticket = tickets.find((t) => sameCustomer(t) && t.status === 'Waiting for AWB')
    || (awb && tickets.find((t) => sameCustomer(t) && t.awb === awb && t.status !== 'Sent' && t.status !== 'Closed'));

  const entry = { from: 'customer', text: incoming.message, at: now, messageId: incoming.messageId || '' };
  if (ticket) {
    ticket.messages.push(entry);
    ticket.message = incoming.message;
    ticket.updatedAt = now;
    ticket.replyWindowExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    if (awb && (ticket.awb === 'AWB pending' || !ticket.awb)) ticket.awb = awb;
    if (ticket.awb && ticket.awb !== 'AWB pending') {
      ticket.status = 'Waiting';
      // Keep original issue summary if this reply only supplied the AWB.
      if (ai.category !== 'General support' || !ticket.summary) {
        ticket.summary = ai.summary;
        ticket.category = ai.category;
      } else if (ticket.summary.includes('AWB not given yet')) {
        ticket.summary = `Customer wants help with ${ticket.category.toLowerCase()} for AWB ${ticket.awb}.`;
      }
      if (ai.priority === 'High') ticket.priority = 'High';
    }
  } else {
    ticket = {
      id: 'TKT-' + Date.now().toString().slice(-8),
      channel,
      client: incoming.name,
      awb: awb || 'AWB pending',
      category: ai.category,
      priority: ai.priority,
      phone: incoming.phone,
      email: incoming.email,
      message: incoming.message,
      summary: ai.summary,
      status: awb ? 'Waiting' : 'Waiting for AWB',
      source: channel === 'WhatsApp' ? 'Chatomatic webhook' : 'Email webhook',
      messages: [entry],
      createdAt: now,
      updatedAt: now,
      replyWindowExpiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    };
    tickets.unshift(ticket);
  }
  await saveTickets(tickets);

  const needAwb = !ticket.awb || ticket.awb === 'AWB pending';
  return {
    ok: true,
    ticketId: ticket.id,
    status: ticket.status,
    awb: ticket.awb,
    category: ticket.category,
    priority: ticket.priority,
    summary: ticket.summary,
    aiSource: ai.source,
    storage: HAS_KV ? 'kv' : process.env.VERCEL ? 'vercel-tmp-temporary-connect-kv' : 'file',
    action: needAwb ? 'ask_awb' : 'ticket_ready_for_support',
    replyText: needAwb ? ASK_AWB_TEXT : '',
  };
}

export async function updateTicket(id, patch) {
  const tickets = await loadTickets();
  const t = tickets.find((x) => x.id === id);
  if (!t) return null;
  for (const k of ['awb', 'status', 'sentMessage', 'assignee']) {
    if (patch[k] !== undefined) t[k] = patch[k];
  }
  if (t.awb && t.awb !== 'AWB pending' && t.status === 'Waiting for AWB') t.status = 'Waiting';
  t.updatedAt = new Date().toISOString();
  await saveTickets(tickets);
  return t;
}
