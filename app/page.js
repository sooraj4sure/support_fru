'use client';
import { useEffect, useMemo, useState } from 'react';

const ASK_AWB = 'Hello, thank you for contacting FR U Logistics. Please share your airway bill / AWB number so our support team can check your shipment and help you.';
const demoTickets = [
  { id: 'DEMO-1', channel: 'WhatsApp', client: 'Demo Customer', awb: '1234567890123', category: 'Not delivered', priority: 'Normal', phone: '919800000001', email: '', message: 'My Delhivery parcel is not delivered, AWB 1234567890123 please check.', summary: 'Customer says Delhivery parcel is not delivered and wants a delivery update for AWB 1234567890123.', status: 'Waiting', source: 'Demo', messages: [{ from: 'customer', text: 'My Delhivery parcel is not delivered, AWB 1234567890123 please check.' }] },
  { id: 'DEMO-2', channel: 'WhatsApp', client: 'Demo Customer 2', awb: 'AWB pending', category: 'Delay / stuck', priority: 'Normal', phone: '919800000002', email: '', message: 'Mera parcel delay ho gaya hai, kab milega?', summary: 'Customer asks when the delayed parcel will be delivered (AWB not given yet).', status: 'Waiting for AWB', source: 'Demo', messages: [{ from: 'customer', text: 'Mera parcel delay ho gaya hai, kab milega?' }] },
];
const presets = [
  ['AWB given', 'My Delhivery parcel is not delivered. AWB 1234567890123 please check.'],
  ['No AWB', 'Mera parcel delay ho gaya hai, kab milega?'],
  ['NDR Hindi', 'Delivery wala bola address galat hai, lekin address sahi hai. AWB 9876543210987, dobara bhejo.'],
];

const initials = (name='?') => name.split(' ').filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('') || '?';
const timeAgo = (iso) => { if(!iso) return ''; const m=Math.max(0,Math.floor((Date.now()-new Date(iso))/60000)); if(m<1) return 'just now'; if(m<60) return m+'m ago'; const h=Math.floor(m/60); if(h<24) return h+'h ago'; return Math.floor(h/24)+'d ago'; };
const windowLeft = (iso) => { if(!iso) return ''; const ms=new Date(iso)-Date.now(); if(ms<=0) return 'Reply window closed - template needed'; const h=Math.floor(ms/3600000), m=Math.floor(ms%3600000/60000); return `Reply window: ${h}h ${m}m left`; };
const stageOf = (t) => t.status==='Sent'||t.status==='Closed' ? 4 : t.status==='Waiting for AWB' ? 2 : 3;

export default function Page() {
  const [tickets, setTickets] = useState(demoTickets);
  const [selectedId, setSelectedId] = useState('DEMO-1');
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [drafts, setDrafts] = useState({});
  const [manualAwb, setManualAwb] = useState('');
  const [sim, setSim] = useState({ name: 'Demo Customer', phone: '919800000099', message: presets[0][1] });
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(true);
  const [lastUpdated, setLastUpdated] = useState('');
  const [simOpen, setSimOpen] = useState(true);

  async function load() {
    try {
      const r = await fetch('/api/tickets');
      const d = await r.json();
      if (d.tickets?.length) {
        setTickets([...d.tickets, ...demoTickets.filter((x) => !d.tickets.some((y) => y.id === x.id))]);
        setSelectedId((cur) => (d.tickets.some((t) => t.id === cur) ? cur : d.tickets[0].id));
      }
    } catch {}
    setLastUpdated(new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}));
  }
  useEffect(() => { load(); }, []);
  useEffect(() => { if(!auto) return; const id=setInterval(load,15000); return ()=>clearInterval(id); }, [auto]);

  const selected = tickets.find((t) => t.id === selectedId) || tickets[0];
  const counts = useMemo(() => ({
    open: tickets.filter((t) => t.status === 'Waiting').length,
    waitAwb: tickets.filter((t) => t.status === 'Waiting for AWB').length,
    high: tickets.filter((t) => t.priority === 'High' && String(t.status).startsWith('Waiting')).length,
    done: tickets.filter((t) => t.status === 'Sent' || t.status === 'Closed').length,
  }), [tickets]);

  const visible = tickets.filter((t) => {
    if (filter === 'Waiting' && t.status !== 'Waiting') return false;
    if (filter === 'Waiting for AWB' && t.status !== 'Waiting for AWB') return false;
    if (filter === 'High' && t.priority !== 'High') return false;
    if (filter === 'Sent / Closed' && !['Sent', 'Closed'].includes(t.status)) return false;
    return JSON.stringify(t).toLowerCase().includes(query.toLowerCase());
  });

  async function simulate() {
    setBusy(true);
    try {
      const r = await fetch('/api/webhooks/chatomatic', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...sim, message_id: 'sim-' + Date.now() }),
      });
      const d = await r.json();
      await load();
      if (d.ticketId) setSelectedId(d.ticketId);
      setNotice(d.ok
        ? `Ticket ${d.ticketId} | AWB ${d.awb} | ${d.status}` + (d.action === 'ask_awb' ? ` | Auto-reply to customer: ${d.replyText}` : ` | AI summary: ${d.summary}`)
        : 'Error: ' + d.error);
    } catch (e) { setNotice('Error: ' + e.message); }
    setBusy(false);
  }

  async function patch(t, body) {
    setTickets((x) => x.map((y) => (y.id === t.id ? { ...y, ...body } : y)));
    if (!String(t.id).startsWith('DEMO')) {
      await fetch('/api/tickets', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: t.id, ...body }) }).catch(() => {});
    }
  }

  async function draftWithClaude(t) {
    setBusy(true);
    try {
      const r = await fetch('/api/claude-draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(t) });
      const d = await r.json();
      setNotice('Claude is drafting...');
      let i = 0; const full = d.draft || '';
      const timer = setInterval(() => {
        i += 4;
        setDrafts((x) => ({ ...x, [t.id]: full.slice(0, i) }));
        if (i >= full.length) { clearInterval(timer); setNotice('Draft ready (' + d.source + '). Edit it, then press Send this msg.'); }
      }, 14);
    } catch { setNotice('Draft failed, write reply manually.'); }
    setBusy(false);
  }

  function sendReply(t) {
    const msg = drafts[t.id] || '';
    if (!msg.trim()) { setNotice('First draft or write the reply, then send.'); return; }
    if (t.channel === 'Email') {
      window.open('mailto:' + (t.email || '') + '?subject=' + encodeURIComponent('FR U Logistics support ' + t.awb) + '&body=' + encodeURIComponent(msg), '_blank');
      setNotice('Email opened with final edited message. Press send in mail app.');
    } else {
      const phone = String(t.phone || '').replace(/\D/g, '');
      window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(msg), '_blank');
      setNotice('WhatsApp opened with final edited message prefilled. Press send in WhatsApp. (Real auto-send will connect through Chatomatic send API.)');
    }
    patch(t, { status: 'Sent', sentMessage: msg });
  }

  function askAwb(t) {
    const phone = String(t.phone || '').replace(/\D/g, '');
    window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(ASK_AWB), '_blank');
    setNotice('WhatsApp opened with ask-AWB message. When customer replies with AWB, same ticket will update automatically through webhook.');
  }

  const badgeClass = (t) => t.status === 'Waiting for AWB' ? 'badge waitawb' : t.status === 'Waiting' ? 'badge open' : 'badge done';

  return (<>
    <header>
      <div className="brand"><div className="logo">FR</div><div><h1>FR U Logistics — Support</h1><div className="sub">WhatsApp / Email tickets · AI summary by Claude · Human sends reply</div></div></div>
      <div className="head-actions">
        <span className={'live-dot' + (auto ? ' on' : '')}></span>
        <span className="sub">{auto ? 'Live auto-refresh' : 'Auto-refresh off'}{lastUpdated ? ' · ' + lastUpdated : ''}</span>
        <button className="btn ghost" onClick={() => setAuto(!auto)}>{auto ? 'Pause live' : 'Go live'}</button>
        <button className="btn ghost" onClick={load}>Refresh tickets</button>
      </div>
    </header>
    <div className="wrap">
      {notice && <div className="notice">{notice}</div>}
      <div className="kpis">
        {[['Open tickets', counts.open, '◉'], ['Waiting for AWB', counts.waitAwb, '◎'], ['High priority', counts.high, '▲'], ['Sent / Closed', counts.done, '✓']].map(([l, n, icon], i) => (
          <div className="kpi" key={l} style={{animationDelay: (i*70)+'ms'}}><div className="kpi-icon">{icon}</div><div><div className="n">{n}</div><div className="l">{l}</div></div></div>
        ))}
      </div>

      <div className="card sim-card">
        <div className="card-head"><h2>Simulate incoming WhatsApp message</h2><button className="chip" onClick={() => setSimOpen(!simOpen)}>{simOpen ? 'Hide' : 'Show'}</button></div>
        {simOpen && <>
        <p className="small">Real flow: Chatomatic webhook sends customer message here automatically. Test the same flow now:</p>
        <div>{presets.map(([label, text]) => <button key={label} className="chip preset" onClick={() => setSim({ ...sim, message: text })}>{label}</button>)}</div>
        <div className="row">
          <label>Customer name<input value={sim.name} onChange={(e) => setSim({ ...sim, name: e.target.value })} /></label>
          <label>WhatsApp number<input value={sim.phone} onChange={(e) => setSim({ ...sim, phone: e.target.value })} /></label>
        </div>
        <label>Customer real message<textarea value={sim.message} onChange={(e) => setSim({ ...sim, message: e.target.value })} /></label>
        <button className="btn primary" disabled={busy} onClick={simulate}>{busy ? 'Creating ticket...' : 'Receive message → Create ticket'}</button>
        </>}
      </div>

      <div className="layout">
        <div className="card">
          <h2>Support queue</h2>
          <input placeholder="Search AWB / customer / issue" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div>{['All', 'Waiting', 'Waiting for AWB', 'High', 'Sent / Closed'].map((f) => (
            <button key={f} className={'chip' + (filter === f ? ' active' : '')} onClick={() => setFilter(f)}>{f}</button>
          ))}</div>
          {visible.length === 0 && <p className="small">No tickets in this filter.</p>}
          {visible.map((t) => (
            <button key={t.id} className={'ticket' + (selected && t.id === selected.id ? ' sel' : '')} onClick={() => setSelectedId(t.id)}>
              <span className="avatar">{initials(t.client)}</span>
              <span className="ticket-main"><b>{t.client}</b> · {t.awb} <span className="small">{timeAgo(t.createdAt)}</span><br />
              <span className={badgeClass(t)}>{t.status}</span>
              <span className="badge">{t.category}</span>
              {t.priority === 'High' && <span className="badge high">High</span>}
              <span className="badge">{t.channel}</span>
              <span className="small ticket-summary">{t.summary || t.message}</span></span>
            </button>
          ))}
        </div>

        {selected && (
          <div className="card detail" key={selected.id}>
            <div className="detail-head"><span className="avatar big">{initials(selected.client)}</span><div><h2>{selected.client} — {selected.awb}</h2><div className="small">{windowLeft(selected.replyWindowExpiresAt)}</div></div></div>
            <div className="steps">{['Received','AI summary','Support reply','Sent'].map((label,i)=>(
              <div key={label} className={'step' + (stageOf(selected) > i ? ' done' : '') + (stageOf(selected) === i+1 ? ' current' : '')}><span className="step-dot">{stageOf(selected) > i+1 || selected.status==='Sent' && i===3 ? '✓' : i+1}</span>{label}</div>
            ))}</div>
            <div className="progress"><div className="progress-bar" style={{width: (stageOf(selected)/4*100)+'%'}}></div></div>
            <span className={badgeClass(selected)}>{selected.status}</span>
            <span className="badge">{selected.category}</span>
            {selected.priority === 'High' && <span className="badge high">High priority</span>}
            <span className="badge">{selected.channel}</span>
            {selected.source && <span className="badge">{selected.source}</span>}
            <p className="small">Ticket {selected.id} · {selected.phone || selected.email || ''}</p>

            <b>Customer real message</b>
            <div className="msg">{selected.message}</div>
            <b>AI summary — what support customer wants</b>
            <div className="summary">{selected.summary || 'Summary pending'}</div>

            {selected.messages?.length > 1 && (<>
              <b>Full chat</b>
              {selected.messages.map((m, i) => <div className="msg" key={i}>{m.text}</div>)}
            </>)}

            {selected.status === 'Waiting for AWB' && (<>
              <hr />
              <p className="small">AWB not given. Auto-reply asks customer for AWB. You can also send it now, or add AWB manually if customer told you on call:</p>
              <button className="btn" onClick={() => askAwb(selected)}>Ask AWB on WhatsApp</button>
              <div className="row">
                <input placeholder="Enter AWB manually" value={manualAwb} onChange={(e) => setManualAwb(e.target.value)} />
                <button className="btn" onClick={() => { if (manualAwb.trim()) { patch(selected, { awb: manualAwb.trim().toUpperCase(), status: 'Waiting' }); setManualAwb(''); setNotice('AWB added, ticket is now Waiting for support.'); } }}>Add AWB</button>
              </div>
            </>)}

            <hr />
            <b>Support reply</b>
            <p className="small">Claude drafts, human edits, human sends. Nothing goes to customer without your Send press.</p>
            <button className="btn" disabled={busy} onClick={() => draftWithClaude(selected)}>Draft reply with Claude</button>
            <textarea placeholder="Write or edit reply here..." value={drafts[selected.id] || ''} onChange={(e) => setDrafts({ ...drafts, [selected.id]: e.target.value })} />
            <button className="btn primary" onClick={() => sendReply(selected)}>Send this msg</button>
            {selected.status !== 'Closed'
              ? <button className="btn" onClick={() => patch(selected, { status: 'Closed' })}>Close ticket</button>
              : <button className="btn" onClick={() => patch(selected, { status: selected.awb === 'AWB pending' ? 'Waiting for AWB' : 'Waiting' })}>Reopen ticket</button>}
            {selected.sentMessage && <p className="small">Last sent/opened message: {selected.sentMessage}</p>}
          </div>
        )}
      </div>
    </div>
  </>);
}
