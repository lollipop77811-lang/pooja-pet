# Runbook: API Down or High 5XX Error Rate (> 2%)

1. **Confirm impact:** Check `GET https://api.<domain>/health` and the public status page (`STATUS_PAGE_URL`).
2. **Check ECS tasks:** In AWS Console -> ECS -> `pooja-pos-production-cluster` -> `pooja-pos-production-api`, verify `Running count >= 2` and inspect stopped tasks for exit codes / OOM (`137`).
3. **Check logs:** Open CloudWatch Logs `/ecs/pooja-pos-production/api` and filter by `level = "error"` or `statusCode >= 500`.
4. **Check dependencies:** From `/health` output, confirm `database` (`RDS`) and `redis` (`ElastiCache`) are `up`.
5. **Mitigate:**
   - If caused by a recent release, run [Bad Release Rollback](./bad-release-rollback.md).
   - If caused by CPU/memory exhaustion, scale `desired_count` to `4` in ECS or bump `api_cpu`/`api_memory` in Terraform.
6. **Verify:** Confirm `/health` returns `200 OK` and ALB 5XX drops below `0.5%` for 5 minutes.
