// What the Help dialog says. Plain, and as hedged as the rest of the lab (rule 2): what was measured, what is simulated, what is UNVERIFIED.
export const HELP_SECTIONS = [
  {
    heading: "What this lab is",
    body: "An MCP server in the middle of a tool call sometimes needs more from the person, and asks the client for it — in form mode or URL mode. This lab runs 19 scenarios against a mock server and a mock client that follows the spec's rules: you see the raw JSON-RPC of every message, the dialog a compliant client must show, and findings when a server breaks a MUST or SHOULD."
  },
  {
    heading: "Measured vs simulated vs UNVERIFIED",
    body: [
      "Mock is the only mode. The MCP server and client are both mocks in one process; nothing is fetched, opened or sent anywhere — a scenario URL is analysed and shown, never requested, and a netguard refuses non-loopback sockets, DNS and fetch. 'Opens the URL in a secure browser view' is narration, not behaviour.",
      "Spec basis: MCP revision 2025-11-25 plus the current draft as a labelled difference; both elicitation pages were read in full on 2026-10-22. Other spec pages were NOT read, so anything touching them is UNVERIFIED. Real clients were not probed — whether they implement URL mode is UNVERIFIED.",
      "What the spec does not define (cancelling a form the client cannot render, ending a malformed -32042) is labelled 'lab behaviour' on screen."
    ]
  },
  {
    heading: "How to use the page",
    body: [
      "Run controls at the top: the Scenario select (grouped), Client declares (what elicitation capabilities the client advertises), The person (decides, or autopilot: accepts / declines / cancels), and Speed. Then Run — the page's one primary action — and Simulate again to replay.",
      "Below: the flow diagram, the ClientDialog when the person's decision is needed, the Messages section with the transcript and the Outcome, then Findings and the expected findings side by side.",
      "The top menu has the mode toggle (Live answers with a refusal message — see below), theme, font size, Presenter (P) (Esc leaves; the presenter notes replace the intro and page talk track), Talk track, Help, version and Reset."
    ]
  },
  {
    heading: "Mode honesty",
    body: "The MOCK modal that opens with the page, and the MOCK badge in the header, say the lab runs on Mock. There is no real MCP server or client to connect to, so Live is not available: the header's Live button answers with a message and the lab stays on Mock, and setting MELAB_LIVE-style env makes the server refuse to start. The phishing scenarios model the attack the spec describes with a mock identity check; they exploit nothing."
  },
  {
    heading: "What this lab is not",
    body: "It is not a client, a server or a browser: it never opens a URL, never sends a token and never talks to a network. Its findings score the mock scenarios against the spec text it read — they are not statements about any real product."
  }
];
