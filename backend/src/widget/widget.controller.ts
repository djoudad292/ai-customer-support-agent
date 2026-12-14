import { Controller, Get, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';

function publicHost(req: Request): string {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || 'localhost:4000';
  return `${proto}://${host}`;
}

@Controller()
export class WidgetController {
  @Get('widget.js')
  serveWidget(@Req() req: Request, @Res() res: Response) {
    const widgetCode = `
(function() {
  // Host is derived from this script's own src, so the snippet keeps working
  // after every backend move (Render -> Vercel) without editing the host page.
  var scriptEl = document.currentScript;
  var WIDGET_HOST = (window.AI_SUPPORT_CONFIG && window.AI_SUPPORT_CONFIG.host)
    || (scriptEl && scriptEl.src ? new URL(scriptEl.src).origin : '${publicHost(req)}');
  var WIDGET_CONFIG = window.AI_SUPPORT_CONFIG || {};

  var iframe = document.createElement('iframe');
  iframe.src = WIDGET_HOST + '/widget?company=' + encodeURIComponent(WIDGET_CONFIG.companyId || '') + '&theme=' + encodeURIComponent(WIDGET_CONFIG.theme || 'dark');
  iframe.style.cssText = 'position:fixed;bottom:20px;right:20px;width:400px;height:600px;border:none;z-index:99999;border-radius:16px;box-shadow:0 8px 32px rgba(0,0,0,0.3);transition:all 0.3s ease;max-height:calc(100vh - 40px);max-width:calc(100vw - 40px);';
  iframe.id = 'ai-support-widget';

  var toggleBtn = document.createElement('button');
  toggleBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  toggleBtn.style.cssText = 'position:fixed;bottom:20px;right:20px;width:60px;height:60px;border-radius:50%;background:#14181e;border:1px solid rgba(255,255,255,0.18);cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.28);z-index:100000;display:flex;align-items:center;justify-content:center;transition:transform 0.2s;';

  toggleBtn.onmouseenter = function() { this.style.transform = 'scale(1.1)'; };
  toggleBtn.onmouseleave = function() { this.style.transform = 'scale(1)'; };

  var isOpen = false;
  iframe.style.display = 'none';

  toggleBtn.onclick = function() {
    isOpen = !isOpen;
    iframe.style.display = isOpen ? 'block' : 'none';
    toggleBtn.innerHTML = isOpen
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  };

  document.body.appendChild(iframe);
  document.body.appendChild(toggleBtn);
})();
`;

    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(widgetCode);
  }

  @Get('widget')
  serveWidgetPage(@Req() req: Request, @Res() res: Response) {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#0d1117;color:#e6e6e3;height:100vh;display:flex;flex-direction:column;font-size:14px}
    .header{padding:12px 14px;background:#11161d;border-bottom:1px solid #1e242c;display:flex;align-items:center;gap:10px}
    .header .logo{width:26px;height:26px;border:1px solid #2a333f;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:#9fb0a8}
    .header h3{font-size:13px;font-weight:600}
    .header .sub{font-size:11px;color:#7d8792}
    .header .online{width:7px;height:7px;background:#3f9c6d;border-radius:50%;margin-left:auto}
    .messages{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px}
    .msg{max-width:85%;padding:9px 12px;border-radius:10px;font-size:13px;line-height:1.55;white-space:pre-wrap}
    .msg.user{background:#12402f;color:#e8f2ec;align-self:flex-end;border-bottom-right-radius:3px}
    .msg.bot{background:#171c23;color:#e6e6e3;align-self:flex-start;border-bottom-left-radius:3px}
    .msg.agent{background:#1d2733;color:#e6e6e3;align-self:flex-start;border-bottom-left-radius:3px;border:1px solid #2a3a4a}
    .msg.system{align-self:center;max-width:92%;background:transparent;border:1px solid #2a333f;color:#9fb0a8;font-size:11px;text-align:center;border-radius:999px;padding:6px 12px}
    .msg .who{display:block;font-size:10px;font-weight:700;letter-spacing:.05em;color:#8fd0ae;margin-bottom:3px;text-transform:uppercase}
    .feedback{align-self:flex-start;display:flex;align-items:center;gap:6px;font-size:11px;color:#7d8792;padding:0 2px}
    .feedback button{flex:0 0 auto;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border:1px solid #262e38;border-radius:7px;background:#11161d;color:#9fb0a8;cursor:pointer}
    .feedback button:hover{color:#e6e6e3;border-color:#3f9c6d}
    .feedback button:disabled{opacity:.45;cursor:default}
    .transcript-bar{padding:6px 12px 8px;background:#11161d;border-top:1px solid #141a21}
    #transcriptToggle{background:none;border:none;color:#7d8792;font-size:11px;cursor:pointer;padding:2px 0}
    #transcriptToggle:hover{color:#e6e6e3}
    #transcriptForm{display:none;gap:6px;margin-top:6px}
    #transcriptForm.open{display:flex}
    #transcriptForm input{flex:1;min-width:0;padding:7px 10px;border:1px solid #262e38;border-radius:7px;background:#0d1117;color:#e6e6e3;font-size:12px;outline:none}
    #transcriptForm button{flex:0 0 auto;padding:7px 12px;background:#e6e6e3;border:none;border-radius:7px;color:#14161a;font-size:12px;font-weight:600;cursor:pointer}
    #transcriptStatus{font-size:11px;color:#8fd0ae;margin-top:5px;min-height:13px}
    .input-bar{padding:10px 12px;background:#11161d;border-top:1px solid #1e242c;display:flex;gap:8px}
    .input-bar input{flex:1;min-width:0;padding:9px 12px;border:1px solid #262e38;border-radius:8px;background:#0d1117;color:#e6e6e3;font-size:13px;outline:none}
    .input-bar input:focus{border-color:#3f9c6d}
    .input-bar button{flex:0 0 auto;padding:9px 14px;background:#e6e6e3;border:none;border-radius:8px;color:#14161a;font-size:13px;cursor:pointer;font-weight:600}
    .input-bar button:hover{background:#ffffff}
    .typing{display:none;align-self:flex-start;padding:9px 12px;background:#171c23;border-radius:10px}
    .typing span{display:inline-block;width:5px;height:5px;background:#69737d;border-radius:50%;margin:0 2px;animation:bounce 1.4s infinite}
    .typing span:nth-child(2){animation-delay:0.2s}.typing span:nth-child(3){animation-delay:0.4s}
    @keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-5px)}}
.action-card{margin:0 14px 10px 14px;padding:8px 11px;border-radius:10px;font-size:12px;line-height:1.5;border:1px solid #1e242c;background:#0f1a15;color:#c9d6cf;display:flex;gap:8px;align-items:flex-start}
.action-card.bad{background:#1a1214;color:#e6c9cd;border-color:#3a2429}
.action-card .ac-badge{flex:0 0 auto;display:inline-flex;align-items:center}
.action-card .ac-id{color:#7fd1a7;font-weight:600}
.action-card.bad .ac-id{color:#e08b95}
.sources{display:flex;flex-direction:column;gap:4px;max-width:85%;align-self:flex-start}
.source{font-size:11px;line-height:1.45;color:#8b98a5;border-left:2px solid #2f3b48;padding:3px 8px;background:#11161d;border-radius:0 6px 6px 0}
  </style>
</head>
<body>
  <div class="header">
    <div class="logo">SA</div>
    <div>
      <h3>AI Support</h3>
      <div class="sub" id="status">Usually replies instantly</div>
    </div>
    <div class="online" aria-hidden="true"></div>
  </div>
  <div class="messages" id="msgs" role="log" aria-live="polite">
    <div class="msg bot">Hi! I can look up your order, open a ticket, or answer from the company knowledge base. What do you need?</div>
  </div>
  <div class="typing" id="typing"><span></span><span></span><span></span></div>
  <div class="input-bar">
    <input id="inp" placeholder="Type your message..." maxlength="2000" aria-label="Message" />
    <button id="mic" aria-label="Talk: speak your message" aria-pressed="false" title="Talk: speak your message" style="padding:0 10px;display:inline-flex;align-items:center;justify-content:center"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg></button>
    <button id="speakToggle" aria-label="Read replies aloud" aria-pressed="false" title="Read replies aloud" style="padding:0 10px;display:inline-flex;align-items:center;justify-content:center"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/></svg></button>
    <button id="send">Send</button>
  </div>
  <div class="transcript-bar">
    <button id="transcriptToggle" aria-expanded="false">Email me this conversation</button>
    <div id="transcriptForm">
      <input id="transcriptEmail" type="email" placeholder="you@example.com" aria-label="Email for transcript" />
      <button id="transcriptSend">Send</button>
    </div>
    <div id="transcriptStatus" role="status"></div>
  </div>
  <script>
    var CONV_ID = null;
    var COMPANY_ID = new URLSearchParams(location.search).get('company') || 'demo';
    var LOCALE = (navigator.language || 'en').slice(0, 5);
    var API = location.origin;
    var ACTION_LABELS = { ticket:'Support ticket', appointment:'Appointment', lead:'Contact saved', order:'Order checked', escalate:'Human handoff' };

    var MIC_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>';
    var MIC_ON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path fill="currentColor" stroke="none" d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>';
    var VOLUME_X_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/></svg>';
    var VOLUME_ON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    var THUMB_UP_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>';
    var THUMB_DOWN_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>';
    var CHECK_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    var X_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

    var STARTER = new URLSearchParams(location.search).get('starter');
    var STARTER_SENT_KEY = 'supportai-starter-sent';

    // Transport: native WebSocket when the backend exposes /ws, plain REST
    // otherwise. One socket turn at a time; anything slow, failed, or closed
    // falls back to POST /widget/chat so a socket outage can never wedge chat.
    var ws = null;
    var wsReady = false;
    var restMode = false; // true on serverless hosts (health ws=false) or after repeated socket failures: REST is the transport, status is Online not Reconnecting...
    var healthOk = false;
    var wsAttempts = 0;
    var reconnectTimer = null;
    var inflight = null; // { data, timer, fellBack } — at most one socket turn
    var restPending = 0;

    function setStatus(text) {
      document.getElementById('status').textContent = text;
    }

    function updateTyping() {
      var busy = restPending > 0 || (inflight && !inflight.fellBack);
      document.getElementById('typing').style.display = busy ? 'flex' : 'none';
    }

    function addMsg(text, who, label) {
      var m = document.createElement('div');
      m.className = 'msg ' + who;
      if (label) {
        var whoEl = document.createElement('span');
        whoEl.className = 'who';
        whoEl.textContent = label;
        m.appendChild(whoEl);
        m.appendChild(document.createTextNode(text));
      } else {
        m.textContent = text;
      }
      var box = document.getElementById('msgs');
      box.appendChild(m);
      box.scrollTop = box.scrollHeight;
    }

    function addFeedbackRow(messageId) {
      var row = document.createElement('div');
      row.className = 'feedback';
      var label = document.createElement('span');
      label.textContent = 'Helpful?';
      row.appendChild(label);
      function rate(rating) {
        Array.prototype.forEach.call(row.querySelectorAll('button'), function(b) { b.disabled = true; });
        fetch(API + '/widget/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId: COMPANY_ID, conversationId: CONV_ID, messageId: messageId || null, rating: rating })
        }).then(function(r) { return r.json(); }).then(function() {
          row.textContent = 'Thanks for your feedback';
        }).catch(function() {
          row.textContent = 'Thanks for your feedback';
        });
      }
      var up = document.createElement('button');
      up.type = 'button';
      up.setAttribute('aria-label', 'Helpful');
      up.innerHTML = THUMB_UP_ICON;
      up.onclick = function() { rate('up'); };
      var down = document.createElement('button');
      down.type = 'button';
      down.setAttribute('aria-label', 'Not helpful');
      down.innerHTML = THUMB_DOWN_ICON;
      down.onclick = function() { rate('down'); };
      row.appendChild(up);
      row.appendChild(down);
      var box = document.getElementById('msgs');
      box.appendChild(row);
      box.scrollTop = box.scrollHeight;
    }

    function addActionCard(list) {
      var box = document.getElementById('msgs');
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        var el = document.createElement('div');
        el.className = 'action-card' + (a.ok ? '' : ' bad');
        var badge = document.createElement('span');
        badge.className = 'ac-badge';
        badge.innerHTML = a.ok ? CHECK_ICON : X_ICON;
        el.appendChild(badge);
        var label = ACTION_LABELS[a.type] || a.type;
        if (a.id) {
          var idSpan = document.createElement('span');
          idSpan.className = 'ac-id';
          idSpan.textContent = a.id;
          el.appendChild(document.createTextNode(label + ' '));
          el.appendChild(idSpan);
          el.appendChild(document.createTextNode(' \\u2014 ' + a.detail));
        } else {
          el.appendChild(document.createTextNode(label + ' \\u2014 ' + a.detail));
        }
        box.appendChild(el);
      }
      box.scrollTop = box.scrollHeight;
    }

    function addSources(list) {
      var box = document.getElementById('msgs');
      var wrap = document.createElement('div');
      wrap.className = 'sources';
      for (var i = 0; i < list.length; i++) {
        var s = list[i] || {};
        var el = document.createElement('div');
        el.className = 'source';
        var parts = [s.title || 'Source'];
        if (s.criterion) parts.push(s.criterion);
        if (s.page) parts.push('p.' + s.page);
        if (s.section) parts.push(s.section);
        el.textContent = parts.join(' \\u00b7 ');
        wrap.appendChild(el);
      }
      box.appendChild(wrap);
      box.scrollTop = box.scrollHeight;
    }

    function deliver(d) {
      if (d.type === 'message') {
        if (d.conversationId) CONV_ID = d.conversationId;
        if (d.senderType === 'system') {
          addMsg(d.content, 'system');
          updateTyping();
          return;
        }
        if (d.senderType === 'agent' && d.senderId === 'human-agent') {
          addMsg(d.content, 'agent', 'Agent');
          if (voiceOn) speakReply(d.content);
          updateTyping();
          return;
        }
        addMsg(d.content, 'bot');
        addFeedbackRow(d.messageId || null);
        if (voiceOn) speakReply(d.content);
        if (d.sources && d.sources.length) addSources(d.sources);
        if (d.executed && d.executed.length) {
          addActionCard(d.executed);
          if (window.parent !== window) {
            window.parent.postMessage({ source:'supportai-widget', kind:'agent-executed', executed:d.executed||[], actionSummary:d.actionSummary||'', action:d.action||null, conversationId:d.conversationId||null }, '*');
          }
        }
      }
      if (d.type === 'error') addMsg(d.content, 'bot');
      updateTyping();
    }

    function receive(d) {
      // Handshake/ack frames are transport state, not chat replies.
      if (d.type === 'connected' || d.type === 'joined') return;
      // This turn already went out over REST after a socket failure — a late
      // socket frame must not render the same answer twice. Human takeover
      // notices and agent messages are not that answer, so they still land.
      if (inflight && inflight.fellBack && d.senderType !== 'system' && d.senderType !== 'agent') return;
      if (inflight) clearTimeout(inflight.timer);
      inflight = null;
      deliver(d);
    }

    function restChat(data) {
      restPending++;
      updateTyping();
      fetch(API + '/widget/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      }).then(function(res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      }).then(function(d) {
        restPending--;
        if (restMode) setStatus('Online');
        deliver(d);
      }).catch(function() {
        restPending--;
        deliver({ type: 'error', content: 'Sorry, something went wrong. Please try again.' });
        setStatus('Reconnecting...');
      });
    }

    // Voice Talk mode (same model as the Receptionist demo): mic dictates
    // and sends; when enabled, bot replies are read aloud.
    var voiceOn = false;
    var voiceRec = null;
    var voiceListening = false;

    // Cloned-voice replies: audio is generated server-side (Fish/ElevenLabs)
    // and played through a WebAudio context created inside a user gesture
    // (speaker/mic click) — plain HTMLAudio.play() after an async fetch is
    // blocked by browser autoplay policy and silently fell back to the
    // robot browser voice. Any clone failure falls back to speechSynthesis.
    var cloneCtx = null;
    function unlockAudio() {
      try {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!cloneCtx) cloneCtx = new Ctx();
        if (cloneCtx.state === 'suspended') cloneCtx.resume();
      } catch (e) {}
    }

    function speakBrowser(text) {
      if (!('speechSynthesis' in window) || !text) return;
      var u = new SpeechSynthesisUtterance(text);
      u.rate = 1;
      window.speechSynthesis.speak(u);
    }

    function speakCloned(text) {
      return fetch(API + '/widget/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: String(text).slice(0, 500) })
      }).then(function(res) {
        if (!res.ok) throw new Error('clone unavailable');
        return res.arrayBuffer();
      }).then(function(buf) {
        if (cloneCtx) {
          if (cloneCtx.state === 'suspended') {
            return cloneCtx.resume().then(function() { return playDecoded(buf); });
          }
          return playDecoded(buf);
        }
        var url = URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' }));
        var a = new Audio(url);
        a.onended = function() { URL.revokeObjectURL(url); };
        return a.play();
      });
    }

    function playDecoded(buf) {
      return cloneCtx.decodeAudioData(buf.slice(0)).then(function(decoded) {
        var src = cloneCtx.createBufferSource();
        src.buffer = decoded;
        src.connect(cloneCtx.destination);
        src.start();
      });
    }

    function speakReply(text) {
      if (!text) return;
      try { if (voiceRec) voiceRec.stop(); } catch (e) {}
      voiceListening = false;
      updateMicBtn();
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
      speakCloned(text).catch(function() { speakBrowser(text); });
    }

    // REST-mode poll feed: on serverless hosts there is no socket push for
    // agent/human messages, so poll every 2s with a since-cursor. The first
    // poll only sets the cursor (no backlog dump).
    var lastPollId = null;
    var pollTimer = null;
    function pollOnce() {
      if (!CONV_ID) return;
      fetch(API + '/widget/poll?companyId=' + encodeURIComponent(COMPANY_ID) + '&conversationId=' + encodeURIComponent(CONV_ID) + (lastPollId ? '&since=' + encodeURIComponent(lastPollId) : ''))
        .then(function(r) { return r.ok ? r.json() : null; })
        .then(function(d) {
          if (!d) return;
          if (!lastPollId) { lastPollId = d.latestId || null; return; }
          (d.messages || []).forEach(function(m) {
            if (m.senderType === 'customer') return;
            deliver({ type: 'message', content: m.content, conversationId: CONV_ID, senderType: m.senderType, senderId: m.senderId, messageId: m.id });
          });
          if (d.latestId) lastPollId = d.latestId;
        })
        .catch(function() {});
    }
    function startPoll() {
      if (pollTimer) return;
      pollOnce();
      pollTimer = setInterval(pollOnce, 2000);
    }

    function updateMicBtn() {
      var mic = document.getElementById('mic');
      if (mic) {
        mic.setAttribute('aria-pressed', voiceListening ? 'true' : 'false');
        mic.innerHTML = voiceListening ? MIC_ON_ICON : MIC_ICON;
      }
    }

    function toggleListen() {
      unlockAudio();
      var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return;
      if (voiceListening) {
        try { voiceRec.stop(); } catch (e) {}
        return;
      }
      if (window.speechSynthesis) window.speechSynthesis.cancel();
      var rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = function(event) {
        var transcript = '';
        try { transcript = event.results[0][0].transcript; } catch (e) {}
        if (transcript && transcript.trim()) sendText(transcript.trim());
      };
      rec.onerror = function() { voiceListening = false; updateMicBtn(); };
      rec.onend = function() { voiceListening = false; updateMicBtn(); };
      voiceRec = rec;
      try {
        rec.start();
        voiceListening = true;
        updateMicBtn();
      } catch (e) {
        voiceListening = false;
        updateMicBtn();
      }
    }

    function send() {
      var inp = document.getElementById('inp');
      var text = inp.value.trim().slice(0, 2000);
      if (!text) return;
      sendText(text);
    }

    function sendText(text) {
      var inp = document.getElementById('inp');
      addMsg(text, 'user');
      inp.value = '';
      setStatus('Online');
      var data = { message: text, conversationId: CONV_ID, companyId: COMPANY_ID, locale: LOCALE };
      // A tombstone (previous socket turn already handed to REST) is spent.
      if (inflight && inflight.fellBack) inflight = null;
      if (wsReady && !inflight) startWsTurn(data);
      else restChat(data);
    }

    function startWsTurn(data) {
      inflight = {
        data: data,
        fellBack: false,
        timer: setTimeout(function() {
          if (!inflight || inflight.fellBack) return;
          inflight.fellBack = true;
          try { ws && ws.close(); } catch (e) {}
          restChat(inflight.data);
        }, 15000)
      };
      updateTyping();
      try {
        ws.send(JSON.stringify({ event: 'chat', data: { message: data.message, conversationId: data.conversationId, locale: data.locale } }));
      } catch (e) {
        inflight.fellBack = true;
        restChat(inflight.data);
      }
    }

    function wsEndpoint() {
      var u = new URL(API);
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      u.pathname = '/ws';
      u.search = '?company=' + encodeURIComponent(COMPANY_ID);
      return u.toString();
    }

    function scheduleReconnect() {
      if (reconnectTimer || restMode) return;
      wsAttempts++;
      var delay = Math.min(1000 * Math.pow(2, wsAttempts - 1), 30000);
      reconnectTimer = setTimeout(function() {
        reconnectTimer = null;
        connectWs();
      }, delay);
    }

    function connectWs() {
      if (ws || !window.WebSocket || restMode) return;
      try {
        ws = new WebSocket(wsEndpoint());
      } catch (e) {
        ws = null;
        scheduleReconnect();
        return;
      }
      ws.onopen = function() {
        wsReady = true;
        wsAttempts = 0;
        setStatus('Online');
        // Re-attach an existing thread after a reconnect so the conversation
        // continues instead of forking into a new one.
        if (CONV_ID) {
          try { ws.send(JSON.stringify({ event: 'join', data: { conversationId: CONV_ID } })); } catch (e) {}
        }
      };
      ws.onmessage = function(ev) {
        var d;
        try { d = JSON.parse(ev.data); } catch (e) { return; }
        receive(d);
      };
      ws.onclose = function() {
        // REST mode (serverless / repeated socket failure): the socket is
        // not coming back, but REST works — stay Online, do not reconnect.
        if (!restMode && healthOk && wsAttempts >= 2) restMode = true;
        wsReady = false;
        ws = null;
        setStatus(restMode ? 'Online' : 'Reconnecting...');
        if (inflight && !inflight.fellBack) {
          // The turn died with the socket — answer it over REST instead.
          clearTimeout(inflight.timer);
          inflight.fellBack = true;
          restChat(inflight.data);
        }
        scheduleReconnect();
      };
      ws.onerror = function() {};
    }

    function maybeSendStarter() {
      if (!STARTER) return;
      if (sessionStorage.getItem(STARTER_SENT_KEY)) return;
      sessionStorage.setItem(STARTER_SENT_KEY, '1');
      document.getElementById('inp').value = STARTER;
      send();
    }

    document.getElementById('send').onclick = send;
    document.getElementById('mic').onclick = toggleListen;
    document.getElementById('speakToggle').onclick = function() {
      unlockAudio();
      voiceOn = !voiceOn;
      this.setAttribute('aria-pressed', voiceOn ? 'true' : 'false');
      this.innerHTML = voiceOn ? VOLUME_ON_ICON : VOLUME_X_ICON;
      if (!voiceOn && window.speechSynthesis) window.speechSynthesis.cancel();
    };
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
      document.getElementById('mic').disabled = true;
      document.getElementById('mic').title = 'Voice input is not supported in this browser';
    }
    document.getElementById('transcriptToggle').onclick = function() {
      var form = document.getElementById('transcriptForm');
      var open = form.classList.toggle('open');
      this.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) document.getElementById('transcriptEmail').focus();
    };
    document.getElementById('transcriptSend').onclick = function() {
      var status = document.getElementById('transcriptStatus');
      var email = document.getElementById('transcriptEmail').value.trim();
      if (!CONV_ID) { status.textContent = 'Send a message first, then ask for the transcript.'; return; }
      if (!email) { status.textContent = 'Enter your email first.'; return; }
      status.textContent = 'Sending…';
      fetch(API + '/widget/transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: COMPANY_ID, conversationId: CONV_ID, email: email })
      }).then(function(r) { return r.json(); }).then(function(d) {
        if (!d.ok) { status.textContent = d.error || 'Could not send the transcript.'; return; }
        status.textContent = d.status === 'sent' ? 'Transcript emailed to ' + email : 'Transcript saved — it will be emailed as soon as mail is configured.';
      }).catch(function() {
        status.textContent = 'Could not send the transcript. Please try again.';
      });
    };
    if (!('speechSynthesis' in window) && !window.AudioContext) {
      document.getElementById('speakToggle').disabled = true;
      document.getElementById('speakToggle').title = 'Speech output is not supported in this browser';
    }
    document.getElementById('inp').onkeydown = function(e) { if (e.key === 'Enter') send(); };

    // Socket when the backend exposes /ws; REST stays the guaranteed fallback.
    connectWs();

    fetch(API + '/health').then(function(r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json().catch(function() { return null; });
    }).then(function(h) {
      healthOk = true;
      if (h && h.ws === false) {
        // Serverless host: no long-lived sockets. REST is the working
        // transport — stop WS retries and report Online, not Reconnecting...
        restMode = true;
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        startPoll();
      }
      if (!wsReady) setStatus('Online');
      maybeSendStarter();
    }).catch(function() { if (!restMode && !wsReady) setStatus('Reconnecting...'); });
  </script>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  }
}
