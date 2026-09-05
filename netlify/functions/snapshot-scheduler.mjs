import jogosHandler from "./jogos.mjs";

export const config = {
  schedule: "*/5 * * * *",
};

export default async function handler() {
  const now = new Date();
  const snapshotTarget = new Date(now.getTime() + 10_000);

  const requestUrl = new URL("https://scheduled.local/.netlify/functions/jogos");
  requestUrl.searchParams.set("persist", "1");
  requestUrl.searchParams.set("snapshot_at", snapshotTarget.toISOString());

  return jogosHandler(new Request(requestUrl));
}

