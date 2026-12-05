// Deployment configuration. MEL_LAB_MODE is the one lab-specific setting (the shared settings file may carry it). A bare MODE is NOT read:
// the shared file is read by every standalone app, and another app's MODE must not switch this one.
// "live" (a mode where this lab would proxy some outside MCP world) does not exist: asking for it is
// refused with an honest message. Real mode is different — it is the lab's own SDK-on-SDK wire on
// loopback (2026-12-05) and is switched per workspace at runtime (POST /api/mode), not at start-up.
export const MODES = ['mock', 'live'];
export const LIVE_REFUSAL = 'Live mode is not available in this lab: there is no outside MCP world for it to connect to. The lab has Mock and its own real SDK wire on loopback (per workspace, switched in the page); "live" as a start-up mode does not exist.';

export function modeFrom(env = process.env) {
  const raw = env.MEL_LAB_MODE;
  const m = raw === undefined || raw === '' ? 'mock' : raw;
  if (m === 'live') throw new Error(LIVE_REFUSAL);
  if (m !== 'mock') throw new Error(`MEL_LAB_MODE=${String(m).slice(0, 20)} is not available: this lab only has mock`);
  return m;
}
