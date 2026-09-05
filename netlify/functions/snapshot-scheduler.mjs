import jogosHandler from "./jogos.mjs";

export const config = {
  schedule: "*/5 * * * *",
};

export default async function handler() {
  const now = new Date();
  const snapshotTarget = getNextSnapshotTarget(now);
  const fetchAt = new Date(snapshotTarget.getTime() - 10_000);

  if (fetchAt > now) {
    await wait(fetchAt.getTime() - now.getTime());
  }

  const requestUrl = new URL("https://scheduled.local/.netlify/functions/jogos");
  requestUrl.searchParams.set("persist", "1");
  requestUrl.searchParams.set("snapshot_at", snapshotTarget.toISOString());

  return jogosHandler(new Request(requestUrl));
}

function getNextSnapshotTarget(fromDate) {
  const target = new Date(fromDate);
  target.setSeconds(40, 0);
  while (target <= fromDate || target.getMinutes() % 5 !== 0) {
    target.setMinutes(target.getMinutes() + 1);
  }
  return target;
}

function wait(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, durationMs)));
}
