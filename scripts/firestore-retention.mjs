#!/usr/bin/env node
/**
 * Retention for what a TTL policy cannot reach.
 *
 * Firestore's TTL deletes the document the field sits on and nothing beneath
 * it, so a deleted run would leave its events behind for ever, and its
 * screenshots in the bucket. This removes both, for runs whose retention has
 * passed, and then the run document itself.
 *
 * It is safe to run repeatedly and safe to interrupt: everything it does is
 * per-run and idempotent. It deletes nothing that is still going, and nothing
 * whose retention has not passed.
 *
 *   node scripts/firestore-retention.mjs --project <id> --bucket <name> [--dry-run]
 *
 * With --dry-run it only reports what it would delete.
 */

import process from "node:process";

const args = process.argv.slice(2);
const value = (name) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? undefined : args[at + 1];
};
const dryRun = args.includes("--dry-run");
const project = value("project") ?? process.env["GOOGLE_CLOUD_PROJECT"];
const bucketName = value("bucket") ?? process.env["SHIPCHECK_STORAGE_BUCKET"];
const root = value("collection") ?? process.env["SHIPCHECK_FIRESTORE_ROOT"] ?? "runs";
const batch = Number(value("batch") ?? "50");

if (project === undefined || project === "") {
  console.error("Give --project, or set GOOGLE_CLOUD_PROJECT.");
  process.exit(64);
}

const { Firestore } = await import("@google-cloud/firestore");
const db = new Firestore({ projectId: project });

const now = new Date().toISOString();
const due = await db
  .collection(root)
  .where("purgeAt", "<=", now)
  .orderBy("purgeAt", "asc")
  .limit(Number.isFinite(batch) ? batch : 50)
  .get();

if (due.empty) {
  console.log(`Nothing past its retention in ${root} as of ${now}.`);
  process.exit(0);
}

let storage;
if (bucketName !== undefined && bucketName !== "") {
  const { Storage } = await import("@google-cloud/storage");
  storage = new Storage({ projectId: project }).bucket(bucketName);
}

let events = 0;
let objects = 0;
let runs = 0;

for (const document of due.docs) {
  const runId = document.id;
  const terminal = document.get("terminalAt");
  if (terminal === null || terminal === undefined) {
    // Belt and braces: a run that has not ended is never deleted, whatever a
    // stray purgeAt says.
    console.warn(`skipping ${runId}: it has not ended`);
    continue;
  }

  // The events, in pages, because a long run has thousands.
  for (;;) {
    const page = await document.ref.collection("events").limit(400).get();
    if (page.empty) break;
    if (dryRun) {
      events += page.size;
      break;
    }
    const writer = db.batch();
    for (const event of page.docs) writer.delete(event.ref);
    await writer.commit();
    events += page.size;
  }

  // The objects: screenshots, an offloaded plan, an offloaded report.
  if (storage !== undefined) {
    const [files] = await storage.getFiles({ prefix: `runs/${runId}/` });
    objects += files.length;
    if (!dryRun) await Promise.all(files.map((file) => file.delete({ ignoreNotFound: true })));
  }

  if (!dryRun) await document.ref.delete();
  runs += 1;
}

console.log(
  `${dryRun ? "Would delete" : "Deleted"}: ${String(runs)} runs, ${String(events)} events, ${String(objects)} objects.`,
);
