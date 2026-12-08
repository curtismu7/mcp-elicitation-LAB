// Only the ordinary ConsumerViews unit tests, which pass no `story`, reach this alias.
// The runtime bundle keeps no Story dependency; consumerStory.test.jsx stays excluded.
export default function noAutoStory({ enabled }) {
  if (enabled) throw new Error("Story is outside this lab's Agent + Evidence adapter");
  return { active: null, start() {}, stop() {} };
}
