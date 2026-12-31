# ShipCheck staging: temporary Google Cloud access (about 15 minutes)

Nothing here upgrades billing or touches production. You never paste a token or password into chat.

## Step A. Create the identities and empty resources (once, in Cloud Shell)

1. Open https://shell.cloud.google.com and make sure the project is `project-da95f5f4-5b98-49da-afe`.
2. Run:

```
git clone https://github.com/param0709/shipcheck && cd shipcheck
git checkout staging/task7j
less scripts/staging/bootstrap-access.sh      # read it first (q to quit)
bash scripts/staging/bootstrap-access.sh --ai
```

- It asks you to choose an invite code (12+ characters, hidden). Remember it. This is the "password" testers type on the hosted site.
- `--ai` also asks for your Gemini and Groq keys (hidden). Leave them out (run without `--ai`) if you prefer. AI testing stays OFF either way until you switch it on.
- It enables APIs, creates 6 service accounts, one registry, one private evidence bucket (7-day expiry), the Firestore database, secrets, a small isolated network (no Cloud NAT, so no hourly charge), and a Vercel-to-Google trust limited to Vercel PREVIEW deployments.
- It creates no keys and never touches billing.

## Step B. Give me one hour of deployer access

The deployer can only build, deploy and read logs for ShipCheck. It cannot change who has access to anything, cannot change billing, and cannot delete identities.

In Cloud Shell:

```
gcloud auth print-access-token --impersonate-service-account=shipcheck-deployer@project-da95f5f4-5b98-49da-afe.iam.gserviceaccount.com
```

Copy the line it prints (do NOT paste it in chat). Then open the project settings, Cloud environment, Network secrets, and add one secret per host below:

- Header: `Authorization`, value: `Bearer ` followed by the token you copied
- Hosts (one secret each, exact names, no wildcard):
  `run.googleapis.com`, `asia-south1-run.googleapis.com`, `cloudbuild.googleapis.com`, `asia-south1-cloudbuild.googleapis.com`,
  `storage.googleapis.com`, `artifactregistry.googleapis.com`, `cloudscheduler.googleapis.com`, `logging.googleapis.com`,
  `secretmanager.googleapis.com`, `compute.googleapis.com`, `serviceusage.googleapis.com`, `cloudresourcemanager.googleapis.com`,
  `iam.googleapis.com`

Do not use `*.googleapis.com`: your Gemini key already sits on one Google host and a host can carry only one secret.

The token dies after one hour. When I tell you it ran out, repeat the command and update the same secrets.

## Step C. After I finish

Delete those network secrets. The access is then gone (the token has already expired; to also remove the deployer, run `bash scripts/staging/teardown.sh --all` only if you want everything gone).

## What it costs (checked against Google's pricing pages today)

- Cloud Run: free monthly allowance of 240,000 vCPU-seconds and 450,000 GiB-seconds for jobs and instance-billed services (180,000 and 360,000 plus 2M requests for request-billed services). Scale to zero, so idle is free.
- Artifact Registry: first 0.5 GiB free; only the newest 2 images are kept.
- Cloud Build: 2,500 free minutes, only on the default small machine (used).
- Secret Manager, Scheduler: well inside free allowances for 6 secrets and one 10-minute job.
- Evidence bucket: no free tier in asia-south1, a few MB for 7 days (well under 1 rupee).
- Your credits (INR 27,727.94) pay for anything beyond free tier. Credits are used before any card charge, and your out-of-pocket stays 0 while credits last.
