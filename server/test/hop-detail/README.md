# hop-detail: the `demo-hop/1` format and the hop catalog

Shared by every -LAB that draws a token chain (sequence view, movie reel, step detail). Owner decision 2026-11-08: one shared catalog, **vendored** (copied) into each app, never imported across repos.

Files:

| File | What it is | Copy to |
|---|---|---|
| `hop-catalog.json` | Teaching text per hop kind: title, narrative, spec (mandate / why / failure / refs), the one-line reel fact | `server/src/vendor/hop-catalog.json` |
| `hopDetail.mjs` | `enrichHop`, `fillSpec`, `claimDiff`, `redact`, `validateHop`; also exports the key sets `WRITE_ONLY` and `TOKEN_KEYS` (shared/recordings tests that its own copy still covers them) (no dependencies) | `server/src/vendor/hopDetail.mjs` |
| `hopDetail.test.mjs` | The tests the copy must keep passing | `server/test/hopDetail.test.mjs` |

Each copy starts with a header line naming this folder and the commit it came from. Change the text here first, then re-copy. One path for every lab: `server/src/vendor/hopDetail.mjs` (and `hop-catalog.json` beside it). shared/recordings does not import it.

`hop-detail.sha256` in this folder pins `hopDetail.mjs` (re-pin: `shasum -a 256 hopDetail.mjs > hop-detail.sha256`). `scripts/check-hop-detail.sh` checks that every lab's `hopDetail.mjs` equals some version of this file, byte for byte: an older version is fine (`scripts/fleet-drift.mjs` reports it as BEHIND), but a copy that matches no version was edited in the lab, which could weaken `redact()`, and is reported as DIVERGED. It is REPORT-ONLY in CI (the agent-standard job) because, on 2026-12-07, four labs diverge: customer-agent-LAB, pingair-airline-LAB, pingcli-LAB and privilege-owasp-lab-LAB. Run it with `REPORT=0` to make a DIVERGED copy fail. A lab-side `hop-detail.sha256` is optional: only ai-demo-standalone-LAB, cedar-in-privilege-LAB and privilege-gateway-client-LAB have one.

## `demo-hop/1`

A hop is one arrow in the chain. The engine already fills the **raw** fields; `enrichHop` adds the **teaching** fields from the catalog and the tokens.

```js
{
  // raw (engine)
  n: 4,                               // 1-based order in the run
  kind: 'token-exchange',             // catalog key
  label: 'Token exchange (RFC 8693) ...', // engine's own sentence, may carry cast names
  from: 'bff', to: 'idp',             // actor ids (see Actors)
  verdict: 'ok',                      // ok | deny | held | obligation | skip | error
  note: 'optional engine note',
  mock: true,
  traceparent: '00-...-...-01',
  request:  { method, url, headers, body },   // redacted before it leaves the server
  response: { status, headers, body },

  // teaching (enrichHop)
  title: 'Exchange',                  // short, for reel frames and arrows
  narrative: 'What happened, one or two sentences.',
  fact: 'scope narrowed 4 -> 1',      // one line for the reel frame
  spec: { mandate, why, failure, refs: [{ label: 'RFC 8693 §4.1', url }] }
     // or { none: true, why, failure } when no specification governs the hop
  stages: [{ name: 'Audience', result: 'pass', note: 'gateway.example' }], // gateway filter chain, optional
  decision: { outcome: 'PERMIT', by: 'authorize policy', reasons: ['...'] }, // optional
  claimDiff: { before: {...}, after: {...}, changed: ['aud', 'scope', 'act'] }, // optional
  kv: [['grant_type', 'token-exchange']],  // optional extra facts
}
```

### Actors

`browser`, `page`, `lab`, `agent`, `llm` (the agent's model), `bff`, `idp`, `mcp-as`, `gateway`, `authorize`, `mcp`, `api` (the resource server behind a tool), `database`, `a2a`, `hitl`, `privilege`, `registry`, `credentials`. An app may add its own; the screens fall back to a neutral lane colour for an unknown id.

### Rules

- The Personal Agent Protocol kinds (poppy-demo-LAB, 2026-12-05) are `poppy-discovery`, `par`, `redirect-sign-in`, `code-exchange` and `poppy-session-call`; their refs may cite personalagentprotocol.org and IETF drafts on datatracker.ietf.org.
- Every `kind` an engine can emit has a catalog entry. A hop no specification governs says so (`spec.none: true`) instead of being left out.
- Catalog text has no tenant ids, client ids, real hostnames or customer names. Hosts are `.example` or `.invalid`.
- Catalog text names the hop's own sender and receiver with placeholders, never a fixed actor such as "the BFF" (owner, 2026-12-06): `{from}` and `{to}` become "the <name>", `{From}` and `{To}` the same capitalised for the start of a sentence. `enrichHop(hop, catalog, extra, { names })` fills them in the title (and so the default narrative), the fact and `spec.mandate`, `spec.why` and `spec.failure` (`fillText`, `fillSpec(spec, hop, names)`). An id the lab does not name reads as the label its lane shows (a copy of `shared/evidence/lanes.js` `ACTORS`: `bff` -> "the BFF", `mcp-as` -> "the MCP auth server"); `idp` reads "the identity provider", true in Mock and Real; an id neither knows reads as itself with `-` and `_` as spaces. `names` overrides: a string (`{ agent: 'Poppy agent' }`; one that starts with "the " keeps its own article) or `{ label, article }` (`{ authorize: { label: 'PingOne Authorize', article: '' } }` for a product name). The catalog object is never changed. No other `{...}` placeholder is allowed. `hopDetail.test.mjs` checks the placeholders, that the default names match the lane labels, and that a kind whose text uses a placeholder names no fixed actor in its fact or spec text (criterion 22).
- Secrets and keys are always `[write-only]`, in both modes: `client_secret`, `password`, `secret`, API keys (`api_key`, `x-api-key`), `private_key`, `code_verifier`, and Basic credentials. Keys match in any spelling (`clientSecret`, `client-secret`). JSON-string bodies, URL fragments and header pairs are walked too; the walk is depth-limited and cycle-safe. **Mock mode** keeps MOCK tokens raw, because the rulebook shows tokens raw for teaching (`enrichHop(hop, catalog, extra, { tokens: 'raw' })`). **Real mode** redacts: token-bearing keys (`access_token`, `id_token`, `refresh_token`, `subject_token`, `actor_token`, `assertion`, `client_assertion`, `authorization`, `cookie`, `set-cookie`) become `[redacted]`, any JWT-shaped string becomes `[redacted-jwt]`, `client_secret` and `password` become `[write-only]`. Decoded mock token claims are shown separately (and labelled MOCK).
- `validateHop` returns a list of problems; an empty list means valid.
- A hop the run did not take (AI-DEMO2's "not in this run" steps: step-up, intent binding, vault key, API-key swap, database) is listed after every hop that ran with `verdict: 'skip'`, a one-line `note` saying why, an empty `request` and `response`, and no `traceparent` (it never ran). Its `fact` is always "not in this path". The screens hide these behind "+N hops not in this run".

### Reel order

An agent run follows AI-DEMO2's `buildTraceSteps` order: `website`, `sign-in`, `prompt`, `agent-receive`, `tools-list-challenge`, `tools-list`, `llm-plan`, then the chain (agent token, exchange, `authorize-decision`, `tools-call-challenge`, `gateway-check`, `tool-dispatched`, `api-call`), then `agent-reply`, then the skipped kinds. A refused run stops at the refusal and a held run at the hold: neither replies.
