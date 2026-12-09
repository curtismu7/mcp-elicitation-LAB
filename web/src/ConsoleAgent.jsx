import AgentColumn from "./agent-run/AgentColumn.jsx";
import { useAgentPlace } from "./agent-run/AgentRunLayout.jsx";

// The outer ConsoleViews provider renders before it portals the shared layout. Read the
// destination from that mounted layout so a view switch cannot leave Details' label stale.
export default function ConsoleAgent(props) {
  const view = useAgentPlace()?.view;
  const status = props.status === "held" && view === "details" ? "waiting" : props.status;
  return <AgentColumn {...props} status={status} />;
}
