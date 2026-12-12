# Runbook: Bad Release Rollback

1. **Identify the last known good tag:** Check GitHub Releases / git tags (e.g., `v1.4.2`).
2. **Trigger one-click rollback:**
   - Open GitHub **Actions -> Rollback Production (One-Click)** (`.github/workflows/rollback-production.yml`).
   - Click **Run workflow**, enter `previous_tag` (e.g., `v1.4.2`), and approve the `production` environment prompt.
3. **Verify:**
   - Wait for `aws ecs wait services-stable` to finish cleanly.
   - Confirm `GET https://api.<domain>/health` returns `200 OK` and error rate drops.
4. **Database note (Rule 65):** Do **not** roll back Prisma migrations; migrations are backwards compatible with the previous app version. Fix forward in a follow-up PR.
