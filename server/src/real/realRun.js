// real/realRun.js — one Real-mode run: a real SDK client calls the lab's real SDK server over
// loopback Streamable HTTP while the lab taps the wire into the run transcript.
//
// The client parks the run at every elicitation/create: the request is logged, the pending
// dialog is stored (the same shape the mock engine uses, so the web app renders both modes
// identically), and the person's respond() resolves the SDK's request promise.
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { schemaProblems, validateContent, fieldsOf, defaultContent } from '../schema.js';
import { analyzeUrl, urlWarnings } from '../url.js';
import { lintElicitation, lintUrlRequired, FINDINGS } from '../lint.js';
import { makeRealServer, makeTransport, createPageState } from './realServer.js';
import http from 'node:http';
import { randomBytes } from 'node:crypto';

const span = () => randomBytes(8).toString('hex');

// One run, one ephemeral loopback listener: the bridge is a node:http server the SDK client
// posts to. Ephemeral port, 127.0.0.1 bind, closed when the run ends — the lab's main server
// is untouched and no registry is needed.
export function createWireBridge({ transport, log }) {
  return http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    if (bodyText) {
      let parsed = null;
      try { parsed = JSON.parse(bodyText); } catch { /* not JSON: the transport will refuse it */ }
      if (parsed) log('client→server', parsed.error ? 'error' : (parsed.method ? 'request' : 'response'), parsed, null, parsed.method ?? null);
    }

    const hdrs = { 'content-type': 'application/json', accept: req.headers.accept || 'application/json, text/event-stream' };
    if (req.headers['mcp-session-id']) hdrs['mcp-session-id'] = req.headers['mcp-session-id'];
    if (req.headers['mcp-protocol-version']) hdrs['mcp-protocol-version'] = req.headers['mcp-protocol-version'];
    const fetchReq = new Request(`http://127.0.0.1:${req.socket.localPort}${req.url}`, { method: req.method, headers: hdrs, body: req.method === 'POST' || req.method === 'PUT' ? bodyText : undefined });
    let fetchRes;
    try { fetchRes = await transport.handleRequest(fetchReq); }
    catch {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'bridge error' } }));
      return;
    }

    const headers = Object.fromEntries(fetchRes.headers);
    delete headers['content-length']; // frames are re-chunked through the pipe
    delete headers['transfer-encoding'];
    res.writeHead(fetchRes.status, headers);
    if (!fetchRes.body) { res.end(); return; }
    const { Readable } = await import('node:stream');
    const stream = Readable.fromWeb(fetchRes.body);
    if (String(headers['content-type'] || '').includes('text/event-stream')) {
      const dec = new TextDecoder();
      let buf = '';
      stream.on('data', (chunk) => {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          try {
            const msg = JSON.parse(data);
            // server→client: a response has a result/error and no method; a request has BOTH id and method
            // (elicitation/create); a notification has a method and no id.
            const kind = msg.error ? 'error' : (msg.method ? (msg.id !== undefined ? 'request' : 'notification') : 'response');
            log('server→client', kind, msg, null, msg.method ?? null);
          } catch { /* partial frame */ }
        }
      });
    }
    stream.pipe(res);
  });
}

export function createRealLab({ now = () => new Date(), elicitTimeoutMs = 10 * 60 * 1000, register = null } = {}) {
  const runs = new Map();
  const ctxs = new Map();
  const span2 = span;

  function log(run, dir, kind, json, note, method) {
    run.transcript.push({ n: run.transcript.length + 1, dir, kind, ...(method ? { method } : {}), json: json ?? null, ...(note ? { note } : {}), traceparent: `00-${run.traceId}-${span2()}-01` });
  }
  const finding = (run, list) => { for (const f of list) if (!run.findings.some((x) => x.id === f.id && x.detail === f.detail)) run.findings.push(f); };
  const note = (run, text) => log(run, 'client', 'note', null, text);

  // The pending dialog in the mock engine's shape, built from a real elicitation/create params.
  function dialogFor(params, serverInfo) {
    const mode = params.mode ?? 'form';
    const base = { server: serverInfo, mode, message: params.message ?? '', buttons: ['accept', 'decline', 'cancel'], errors: null };
    if (mode === 'form') {
      return { ...base, kind: 'form', fields: fieldsOf(params.requestedSchema), requestedSchema: params.requestedSchema,
        compliance: [
          { level: 'MUST', text: 'Shows which server is asking.' }, { level: 'MUST', text: 'Offers clear decline and cancel.' },
          { level: 'MUST', text: 'Lets you review and change your answers before sending.' }, { level: 'SHOULD', text: 'Checks your answers against the schema before sending.' },
          { level: 'SHOULD NOT', text: 'Renders no link as clickable inside the form.' },
        ] };
    }
    const a = analyzeUrl(params.url);
    return { ...base, kind: 'url', elicitationId: params.elicitationId ?? null, viaError: false,
      url: { full: a.full, valid: a.valid, scheme: a.scheme ?? null, host: a.host ?? null, subdomain: a.subdomain ?? '', apex: a.apex ?? null, warnings: urlWarnings(a) },
      compliance: [
        { level: 'MUST', text: 'Shows which server is asking.' }, { level: 'MUST', text: 'Shows the full URL before you consent.' },
        { level: 'MUST NOT', text: 'Opens nothing without your explicit consent.' },
        { level: 'MUST NOT', text: 'Pre-fetches the URL or its metadata.' },
        { level: 'MUST', text: 'Opens it where the client and the model cannot read what you type (this lab does not open it; the out-of-band step is a lab object).' }, { level: 'SHOULD', text: 'Highlights the domain and warns about suspicious hosts.' },
      ] };
  }

  async function start({ scenarioId, caps, autopilot, user = 'alice', elicitTimeoutMs: timeoutOverride } = {}) {
    if (!Object.hasOwn(REAL_SCENARIOS, scenarioId)) throw Object.assign(new Error('unknown scenario'), { code: 'unknown_scenario' });
    if (!/^[a-z]{2,16}$/.test(user)) throw Object.assign(new Error('bad user'), { code: 'bad_user' });
    const sc = REAL_SCENARIOS[scenarioId];
    const ap = autopilot === true ? sc.autopilot : (['accept', 'decline', 'cancel'].includes(autopilot) ? autopilot : null);
    const run = { id: randomBytes(16).toString('hex'), scenarioId, status: 'running', user, traceId: randomBytes(16).toString('hex'), startedAt: now().toISOString(), transcript: [], findings: [], flags: {}, pending: null, outcome: null, source: 'real', declaredCaps: sc.caps ?? { form: {}, url: {} } };
    const ctx = { scenario: sc, page: createPageState(), resolveUser: null, autopilot: ap, client: null, server: null, transport: null, timers: new Set(), elicitTimeoutMs: timeoutOverride ?? elicitTimeoutMs };
    runs.set(run.id, run); ctxs.set(run.id, ctx);
    // The wire route finds this run's handler as soon as drive() creates it (it may be later:
    // the client connects first). Until then an early HTTP hit is a 404, which is correct.
    if (register) register(run.id, () => ctx.handler);
    ctx.settled = new Promise((res) => { ctx.settle = res; });
    // The original start signal is independent of every later, re-armed respond signal. Reset owns
    // this awaiter permanently; this continuation must never await a newly parked run's signal.
    const startSettled = ctx.settled;
    drive(run, ctx)
      .catch((e) => { run.status = 'failed'; run.outcome = `Lab error: ${e?.message ?? e}`; })
      .finally(() => {
        // A parked run also fires settle (start() returns at the park). Only tear down when the
        // run is finished: a parked run must stay alive so respond() can reach its context.
        if (run.status !== 'awaiting_user') close(run.id);
        ctx.settle();
      });
    await startSettled;
    return view(run);
  }

  async function drive(run, ctx) {
    // 1. the real server for this run, on its own ephemeral loopback listener
    ctx.scenario = REAL_SCENARIOS[run.scenarioId];
    ctx.server = makeRealServer({ page: ctx.page, onPageStep: ({ elicitationId, action }) => pageStep(run, ctx, { elicitationId, action }, run.user, ctx.scenario.verifyUser !== false) });
    ctx.transport = makeTransport();
    await ctx.server.connect(ctx.transport);
    if (ctx.closed) return;
    ctx.httpServer = createWireBridge({ transport: ctx.transport, log: (dir, kind, json, note2, method) => log(run, dir, kind, json, note2, method) });
    await new Promise((res) => ctx.httpServer.listen(0, '127.0.0.1', res));
    if (ctx.closed) return;
    const port = ctx.httpServer.address().port;

    // 2. the real client; capabilities come from the scenario (the declared-caps story is part of the lesson)
    const declared = ctx.scenario.caps ?? { form: {}, url: {} };
    ctx.declaredCaps = declared;
    ctx.client = new Client({ name: 'Lab Client (real SDK)', version: '0.1.0' }, { capabilities: { elicitation: declared } });
    ctx.client.setRequestHandler('elicitation/create', (req) => onElicit(run, ctx, req.params, declared));
    await ctx.client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp/real`)));

    // 3. drive the scenario's tool. The person answers the elicitation in the chat; the SDK's
    // default request timeout is 60 s, so the call waits as long as the lab parks (10 min).
    try {
      const r = await ctx.client.callTool({ name: ctx.scenario.tool, arguments: ctx.scenario.args ?? {} }, undefined, { timeout: ctx.elicitTimeoutMs ?? 10 * 60 * 1000 });
      const text = Array.isArray(r?.content) ? r.content.map((x) => (x?.type === 'text' ? x.text : `[${x?.type}]`)).join('\n') : '';
      run.outcome = text; run.status = 'done';
    } catch (e) {
      run.outcome = `The call failed on the real wire: ${e?.message ?? e}`; run.status = 'done';
    }
  }

  // The elicitation handler: lint, park, wait for the person (or autopilot), answer for real.
  async function onElicit(run, ctx, params, declaredCaps) {
    // The wire tap already logged the request frame; this adds the lab's analysis, as the mock does.
    finding(run, lintElicitation(params, declaredCaps));
    const mode = params.mode ?? 'form';
    const supported = mode === 'form' ? Boolean(declaredCaps.form) || Object.keys(declaredCaps).length === 0 : Boolean(declaredCaps.url);
    if (!supported) {
      // The SDK server checks capabilities before it even sends; this path is defence in depth.
      throw Object.assign(new Error(`Client does not support ${mode} elicitation`), { code: -32602 });
    }
    if (mode === 'form') {
      const probs = schemaProblems(params.requestedSchema);
      if (probs.length) {
        run.flags.labBehaviour = true;
        note(run, 'The lab client cannot render this schema and answers cancel. (Lab behaviour: the spec does not say what a client does here.)');
        return { action: 'cancel' };
      }
    }
    const dialog = dialogFor(params, run.serverInfo ?? { name: 'Example Concierge MCP (real SDK)', version: '0.1.0' });
    const decision = await waitForUser(run, ctx, dialog);
    const result = { action: decision.action, ...(decision.action === 'accept' && dialog.kind === 'form' ? { content: decision.content } : {}) };
    if (dialog.kind === 'url' && decision.action === 'accept') {
      note(run, `The client opens ${dialog.url.host} in a secure browser view. The lab makes no request; the out-of-band step is the lab's own page object, as in Mock.`);
    }
    return result;
  }

  async function waitForUser(run, ctx, dialog) {
    if (ctx.autopilot) {
      const action = ctx.autopilot;
      let content;
      if (dialog.kind === 'form' && action === 'accept') {
        content = ctx.scenario.content ?? defaultContent(dialog.requestedSchema);
        log(run, 'person', 'ui', { action, ...(content ? { content } : {}) }, 'The person submits the form.');
        return { action, ...(content ? { content } : {}) };
      }
      log(run, 'person', 'ui', { action }, `The person chooses ${action}.`);
      return { action };
    }
    run.pending = dialog; run.status = 'awaiting_user';
    // Reset permanently releases the original start awaiter; a late elicitation must not re-arm it.
    if (!ctx.closed) ctx.settle(); // start() returns while the run is parked (the mock engine's pattern)
    const decision = await new Promise((res, rej) => {
      ctx.resolveUser = res;
      const t = setTimeout(() => rej(Object.assign(new Error('the person did not answer in time'), { code: 'elicit_timeout' })), ctx.elicitTimeoutMs ?? elicitTimeoutMs);
      ctx.timers.add(t);
    }).finally(() => {
      for (const t of ctx.timers) clearTimeout(t); ctx.timers.clear();
      run.pending = null; run.status = 'running';
    });    log(run, 'person', 'ui', decision, decision.action === 'accept' ? (dialog.kind === 'url' ? 'The person reads the full URL and consents.' : 'The person submits the form.') : `The person chooses ${decision.action}.`);
    return decision;
  }

  // The out-of-band page step for URL mode (the phishing defence is the parameter).
  function pageStep(run, ctx, { elicitationId, action }, browserUser = run.user, verifyUser = true) {
    const p = ctx.page.pending.get(elicitationId);
    if (!p) { log(run, 'server', 'note', null, 'The page refused: unknown elicitation.'); return { ok: false, reason: 'unknown elicitation' }; }
    if (verifyUser && browserUser !== p.user) return { ok: false, reason: `this link was made for ${p.user}; ${browserUser} is signed in, so the server refuses to bind anything` };
    const boundTo = p.user;
    if (action === 'set-api-key') ctx.page.keys.set(boundTo, 'stored');
    else ctx.page.connected.set(boundTo, `${boundTo}'s calendar`);
    ctx.page.pending.delete(elicitationId);
    log(run, 'browser', 'browser', null, `${browserUser} completed the server's own page (${action}); bound to ${boundTo}.`);
    return { ok: true, boundTo, completedBy: browserUser };
  }

  async function respond(id, { action, content }) {
    const run = runs.get(id); const ctx = ctxs.get(id);
    if (!run) throw Object.assign(new Error('not found'), { code: 'not_found' });
    if (run.status !== 'awaiting_user' || !run.pending) throw Object.assign(new Error('this run is not waiting for the person'), { code: 'not_waiting' });
    if (!['accept', 'decline', 'cancel'].includes(action)) throw Object.assign(new Error('action must be accept, decline or cancel'), { code: 'bad_action' });
    if (action === 'accept' && run.pending.kind === 'form') {
      const v = validateContent(run.pending.requestedSchema, content);
      if (!v.ok) { run.pending.errors = v.errors; run.flags.clientBlocked = true; note(run, `The client blocks sending: ${Object.entries(v.errors).map(([k, m]) => `${k}: ${m}`).join('; ')}. Nothing is sent to the server.`); return view(run); }
    }
    // Re-arm the settle promise BEFORE resolving, so the awaited drive() settles on the new one.
    ctx.settled = new Promise((res) => { ctx.settle = res; });
    ctx.resolveUser({ action, ...(action === 'accept' && run.pending.kind === 'form' ? { content } : {}) });
    await ctx.settled;
    return view(run);
  }

  function close(id) {
    const ctx = ctxs.get(id);
    if (!ctx) return;
    if (ctx.closed) return;
    ctx.closed = true;
    try { ctx.resolveUser?.({ action: 'cancel' }); } catch { /* already gone */ }
    for (const t of ctx.timers) clearTimeout(t); ctx.timers.clear();
    try { ctx.transport?.close?.(); } catch { /* already closed */ }
    try { ctx.client?.close?.(); } catch { /* already closed */ }
    try { ctx.httpServer?.closeAllConnections?.(); ctx.httpServer?.close?.(); } catch { /* already closed */ }
    // Whether start was connecting, running a tool, or parked, Reset must release its awaiter
    // before the workspace fence rejects it. Resolving an already-parked start is a safe no-op.
    ctx.settle?.();
    ctxs.delete(id);
  }

  function view(run) {
    const { id, scenarioId, status, user, traceId, startedAt, transcript, findings, flags, pending, outcome, source, declaredCaps } = run;
    return { id, scenarioId, status, user, traceId, startedAt, transcript, findings, flags, pending, outcome, source: source ?? 'mock', caps: declaredCaps ?? null };
  }

  return {
    start, respond,
    get: (id) => (runs.has(id) ? view(runs.get(id)) : null),
    list: () => [...runs.values()].reverse().map(view),
    runIds: () => [...runs.keys()],
    cancel(id) { close(id); return runs.delete(id); },
    reset() { for (const id of [...runs.keys()]) close(id); runs.clear(); return { reset: true }; },
    scenarios: Object.keys(REAL_SCENARIOS),
  };
}

// The real-mode scenarios: same stories as the mock ones, run on real SDK wire. The ids keep a
// -real suffix so both lists stay distinct. `caps` is what the lab client declares (the
// declared-caps story is part of the lesson: the SDK server refuses an undeclared mode).
// group/title/blurb/spec are the display metadata the web app renders; spec cites the same
// spec pages the mock twin cites (the wire is different, the rule is the same).
export const REAL_SCENARIOS = {
  'form-accept-real': { tool: 'book_flight', args: { flight: 'PGA101' }, autopilot: 'accept', content: { travelers: 4, date: '2026-11-20', preferences: ['window'], notes: 'Window seat' }, group: 'Form mode', title: 'Real wire: form, the person accepts', blurb: 'The same booking story as the mock, but the elicitation/create request is a real SDK server talking real MCP wire to a real SDK client on loopback. Your answer goes onto that wire.', spec: ['Form Mode', 'Response Actions'] },
  'form-decline-real': { tool: 'book_flight', args: { flight: 'PGA101' }, autopilot: 'decline', group: 'Form mode', title: 'Real wire: form, the person declines', blurb: 'A real decline (ElicitResult action decline) travels back through the transport and the tool handles it, exactly as a deployed server would.', spec: ['Response Actions'] },
  'url-create-real': { tool: 'store_api_key', args: {}, autopilot: 'accept', group: 'URL mode', title: 'Real wire: URL mode, the secret stays server-side', blurb: 'A real URL-mode elicitation: the client is asked for consent with the full URL, and the secret never crosses the wire (the out-of-band step is the lab\'s own page object, as in Mock).', spec: ['URL Mode Elicitation Requests', 'Completion Notifications'] },
  'url-required-real': { tool: 'connect_calendar', args: {}, autopilot: 'accept', group: 'URL mode', title: 'Real wire: URL mode, connect a calendar', blurb: 'A real URL elicitation with a completion notification: the tool resumes after the out-of-band step and returns over the wire.', spec: ['URL Mode Elicitation Requests', 'Completion Notifications'] },
  'bad-password-real': { tool: 'sloppy_password_form', args: {}, autopilot: 'decline', expectFindings: ['form-sensitive'], group: 'Server breaks a rule', title: 'Real wire: a form asks for a password', blurb: 'The lab\'s linter reads the real elicitation/create params off the wire and flags the sensitive fields — the same rule as the mock twin, now on real traffic.', spec: ['User Interaction Model', 'Form Mode Security'] },
  'bad-leaky-url-real': { tool: 'sloppy_leaky_url', args: {}, autopilot: 'accept', expectFindings: ['url-sensitive'], group: 'Server breaks a rule', title: 'Real wire: the URL carries a credential and a token', blurb: 'A real URL-mode request whose URL embeds a username, a password and an access token. The linter flags it from the wire; the person can still see exactly what they would consent to.', spec: ['Safe URL Handling'] },
  'bad-clickable-real': { tool: 'sloppy_clickable_form', args: {}, autopilot: 'decline', expectFindings: ['form-clickable'], group: 'Server breaks a rule', title: 'Real wire: a form hides a link', blurb: 'A real form whose field description carries a URL — the SHOULD-NOT-render-clickable rule, checked on real wire traffic.', spec: ['Safe URL Handling'] },
  'form-only-refusal-real': { tool: 'connect_calendar', args: {}, autopilot: 'accept', caps: { form: {} }, group: 'Server breaks a rule', title: 'Real wire: a mode the client never declared', blurb: 'The lab client declares form only; the SDK server refuses to send a URL elicitation at all ("Client does not support url elicitation"). The spec\'s MUST, enforced by real protocol machinery.', spec: ['Capabilities', 'Error Handling'] },
};
export const listRealScenarios = () => Object.entries(REAL_SCENARIOS).map(([id, s]) => ({ id, group: s.group, title: s.title, blurb: s.blurb, tool: s.tool, autopilot: s.autopilot, spec: s.spec, expectedFindings: s.expectFindings ?? [] }));
