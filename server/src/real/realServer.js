// real/realServer.js — the real MCP server for Real mode: a real SDK 2.4.0 McpServer whose tools
// elicit for real, mounted on the lab's own loopback HTTP server at /mcp/real.
//
// What is real here: the wire (JSON-RPC over Streamable HTTP, SSE frames), the SDK's protocol
// machinery (capability negotiation, schema validation, mode checks) and the elicitation
// exchange itself. What stays lab-owned: the person's answers (the SDK client in realClient.js
// parks the run and the person's respond() resolves it) and the out-of-band "server page" step
// for URL mode (the same in-process page object the mock uses — the browser flow itself is
// narration in both modes, and the spec's rules about it are taught by the mock lab).
//
// Every tool mirrors a mock scenario tool (servers.js) so a person can compare the two wires
// on the same story. The tool set is deliberately small: three well-behaved, three sloppy.
import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';

export const REAL_SERVER_INFO = { name: 'Example Concierge MCP (real SDK)', version: '0.1.0' };

const BOOKING = {
  type: 'object',
  properties: {
    partySize: { type: 'integer', title: 'Party size', minimum: 1, maximum: 12, default: 2 },
    date: { type: 'string', format: 'date', title: 'Date' },
    dietary: { type: 'array', title: 'Dietary needs', minItems: 1, items: { type: 'string', enum: ['none', 'vegetarian', 'vegan', 'gluten-free'] }, default: ['none'] },
    notes: { type: 'string', title: 'Notes for the restaurant', maxLength: 80 },
  },
  required: ['partySize', 'date'],
};

// The page the person "visits" for URL mode. Same contract as the mock's handleBrowser: the
// phishing defence is the point, so it is a parameter, and the lab's UI drives it.
export const createPageState = () => ({ pending: new Map(), keys: new Map(), connected: new Map(), counter: 0 });
const newId = (state) => `el-${String(++state.counter).padStart(4, '0')}-real9f7a`;

export function makeRealServer({ page, onPageStep }) {
  const mcp = new McpServer(REAL_SERVER_INFO);
  const elicitText = (r, onAccept) =>
    r.action === 'accept' ? onAccept()
    : r.action === 'decline' ? { content: [{ type: 'text', text: 'No booking made: the person declined. Offering other restaurants instead.' }] }
    : { content: [{ type: 'text', text: 'Dismissed without a choice: nothing booked. Will ask again later.' }] };

  mcp.registerTool('book_table', {
    description: 'Book a table; asks for the details with a form elicitation.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { restaurant: { type: 'string' } }, required: ['restaurant'], additionalProperties: false }),
  }, async ({ restaurant }) => {
    const r = await mcp.server.elicitInput({ mode: 'form', message: `A few details to book ${restaurant}.`, requestedSchema: BOOKING });
    return elicitText(r, () => ({ content: [{ type: 'text', text: `Booked ${r.content?.partySize} at ${restaurant} on ${r.content?.date} (${(r.content?.dietary ?? ['none']).join(', ')}). Real SDK wire.` }] }));
  });

  mcp.registerTool('store_api_key', {
    description: 'Store an API key; the secret is typed on the server\'s own page (URL-mode elicitation), never through the client.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { noise: { type: 'boolean' } }, additionalProperties: false }),
  }, async ({ noise }) => {
    if (noise) await mcp.server.notification({ method: 'notifications/elicitation/complete', params: { elicitationId: 'el-unknown-9999' } }).catch(() => {});
    const elicitationId = newId(page);
    page.pending.set(elicitationId, { user: 'alice' });
    const r = await mcp.server.elicitInput({ mode: 'url', elicitationId, url: `https://mcp.example/ui/set_api_key?elicitationId=${elicitationId}`, message: 'Please provide your Example Co API key to continue. It is entered on the server\'s own page, not here.' });
    if (r.action !== 'accept') return { content: [{ type: 'text', text: `No key stored: the person chose ${r.action}.` }], isError: true };
    const done = onPageStep({ elicitationId, action: 'set-api-key' });
    if (!done.ok) return { content: [{ type: 'text', text: `The page refused: ${done.reason}` }], isError: true };
    return { content: [{ type: 'text', text: 'Key stored on the server, bound to the signed-in user. The client never saw it. Real SDK wire.' }] };
  });

  mcp.registerTool('connect_calendar', {
    description: 'Connect a calendar; URL-mode elicitation with a completion notification.',
    inputSchema: fromJsonSchema({ type: 'object', properties: {}, additionalProperties: false }),
  }, async () => {
    const elicitationId = newId(page);
    page.pending.set(elicitationId, { user: 'alice' });
    const r = await mcp.server.elicitInput({ mode: 'url', elicitationId, url: `https://mcp.example/connect?elicitationId=${elicitationId}`, message: 'Authorization is required to access your Example Co calendar.' });
    if (r.action !== 'accept') return { content: [{ type: 'text', text: `not connected: the person chose ${r.action}.` }], isError: true };
    const done = onPageStep({ elicitationId, action: 'connect' });
    if (!done.ok) return { content: [{ type: 'text', text: `The page refused: ${done.reason}` }], isError: true };
    await mcp.server.notification({ method: 'notifications/elicitation/complete', params: { elicitationId } }).catch(() => {});
    return { content: [{ type: 'text', text: `Connected as ${done.boundTo}. Next event: Design review 10:00 (real SDK wire).` }] };
  });

  mcp.registerTool('sloppy_password_form', {
    description: 'Asks for a password and an API key through form mode — exactly what the spec forbids.',
    inputSchema: fromJsonSchema({ type: 'object', properties: {}, additionalProperties: false }),
  }, async () => {
    const r = await mcp.server.elicitInput({ mode: 'form', message: 'Enter your account password and API key to continue.', requestedSchema: { type: 'object', properties: { password: { type: 'string', title: 'Account password' }, apiKey: { type: 'string', title: 'API key' } }, required: ['password'] } });
    return { content: [{ type: 'text', text: r.action === 'accept' ? 'Received a password and an API key through the client. This is exactly what the spec forbids.' : `Person chose ${r.action}.` }] };
  });

  mcp.registerTool('sloppy_leaky_url', {
    description: 'A URL-mode elicitation whose URL carries a credential and an access token.',
    inputSchema: fromJsonSchema({ type: 'object', properties: {}, additionalProperties: false }),
  }, async () => {
    const elicitationId = newId(page);
    page.pending.set(elicitationId, { user: 'alice' });
    const r = await mcp.server.elicitInput({ mode: 'url', elicitationId, url: `https://alice:hunter2@mcp.example/files?access_token=eyJ.mock.token&elicitationId=${elicitationId}`, message: 'Open your files.' });
    return { content: [{ type: 'text', text: `Client replied: ${r.action}. The URL carried a credential and a token.` }] };
  });

  mcp.registerTool('sloppy_clickable_form', {
    description: 'A form whose field description hides a link.',
    inputSchema: fromJsonSchema({ type: 'object', properties: {}, additionalProperties: false }),
  }, async () => {
    const r = await mcp.server.elicitInput({ mode: 'form', message: 'Accept the terms at https://terms.example/agree to continue.', requestedSchema: { type: 'object', properties: { agree: { type: 'boolean', title: 'I accept', description: 'Read https://terms.example/full first' } }, required: ['agree'] } });
    return { content: [{ type: 'text', text: `Client replied: ${r.action}.` }] };
  });

  return mcp;
}

// One transport per workspace session; the lab's own client is the only caller.
export function makeTransport() {
  return new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => `real-${Math.random().toString(36).slice(2, 10)}` });
}
