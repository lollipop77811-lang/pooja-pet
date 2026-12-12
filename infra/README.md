# Infrastructure as Code (`ap-south-1` — AWS Mumbai)

Separate Terraform environments for **staging** (`infra/terraform/environments/staging`) and **production** (`infra/terraform/environments/production`), sharing the reusable module in `infra/terraform/modules/stack`.

> **Note:** No real AWS resources have been created. Follow the step-by-step instructions below when you are ready to provision.

## 1. Architecture Summary

| Component | Staging (`staging.your-domain.com`) | Production (`your-domain.com`) |
| --- | --- | --- |
| **Region** | `ap-south-1` (Mumbai) | `ap-south-1` (Mumbai) |
| **PostgreSQL** | Managed RDS Postgres 17 (`db.t4g.micro`, encrypted, 7-day PITR) | Managed RDS Postgres 17 (`db.t4g.small`, encrypted, **14-day PITR**) |
| **Redis** | ElastiCache Redis 7 (`cache.t4g.micro`, TLS + at-rest encryption) | ElastiCache Redis 7 (`cache.t4g.micro`, TLS + at-rest encryption) |
| **Storage** | S3 bucket (versioned, encrypted, private) for images & PDFs | S3 bucket (versioned, encrypted, private) for images & PDFs |
| **API (`apps/api`)** | ECS Fargate (1 task behind ALB) | ECS Fargate (**2 tasks** behind ALB, rolling zero-downtime) |
| **Dashboard / Admin / Web** | ECS Fargate (1 task each behind ALB) | ECS Fargate (1 task each behind ALB) |
| **POS PWA (`apps/pos`)** | S3 + CloudFront (`pos.staging.your-domain.com`) | S3 + CloudFront (`pos.your-domain.com`) |
| **TLS** | AWS ACM wildcard cert (`*.staging.your-domain.com`) | AWS ACM wildcard cert (`*.your-domain.com`) |
| **Secrets** | AWS Secrets Manager `pooja-pos/staging/app-secrets` (Razorpay TEST keys) | AWS Secrets Manager `pooja-pos/production/app-secrets` (**Razorpay LIVE keys**) |

## 2. Expected `terraform plan` Output (Production)

Running `terraform plan` inside `infra/terraform/environments/production` plans **~42 AWS resources**:

```text
Plan: 42 to add, 0 to change, 0 to destroy.

Key resources:
  + module.production.aws_vpc.main
  + module.production.aws_subnet.public[0..1]
  + module.production.aws_subnet.private[0..1]
  + module.production.aws_nat_gateway.nat
  + module.production.aws_db_instance.postgres (db.t4g.small, storage_encrypted=true, backup_retention_period=14)
  + module.production.aws_elasticache_replication_group.redis (cache.t4g.micro, at_rest_encryption_enabled=true)
  + module.production.aws_s3_bucket.media (versioned, AES256, public access blocked)
  + module.production.aws_s3_bucket.pos_static + aws_cloudfront_distribution.pos
  + module.production.aws_secretsmanager_secret.app (pooja-pos/production/app-secrets)
  + module.production.aws_acm_certificate.wildcard (DNS validated)
  + module.production.aws_lb.alb + listeners (80->443 redirect, 443 HTTPS)
  + module.production.aws_ecs_cluster.main
  + module.production.aws_ecs_service.api (desired_count=2)
  + module.production.aws_ecs_task_definition.migrate (prisma migrate deploy)
  + module.production.aws_ecs_service.frontends["dashboard", "admin", "web"]
```

## 3. Starting Cost Estimate (`ap-south-1` Mumbai)

Estimated monthly AWS cost for **Production** starting size (approximate on-demand pricing in Mumbai):

| Service | Spec | Est. Monthly Cost (USD) | Est. Monthly Cost (INR) |
| --- | --- | --- | --- |
| **RDS PostgreSQL** | `db.t4g.small`, Single-AZ, 50 GB gp3 + backups | ~$29 | ~₹2,450 |
| **ElastiCache Redis** | `cache.t4g.micro`, 1 node | ~$13 | ~₹1,100 |
| **ECS Fargate (API)** | 2 tasks × 0.5 vCPU / 1 GB RAM (24/7) | ~$36 | ~₹3,050 |
| **ECS Fargate (Dash/Admin/Web)** | 3 tasks × 0.25 vCPU / 0.5 GB RAM (24/7) | ~$27 | ~₹2,300 |
| **ALB + NAT Gateway** | 1 ALB + 1 NAT Gateway + base data | ~$52 | ~₹4,400 |
| **S3 + CloudFront + Logs + Secrets** | Images, PDFs, POS PWA, CloudWatch | ~$5–$10 | ~₹450–₹850 |
| **Total Production (Starting)** | | **~$162–$167 / mo** | **~₹13,750–₹14,150 / mo** |

*(Staging runs 1 smaller API task and `db.t4g.micro`: ~$105/mo, or pause ECS/RDS overnight to cut ~60%.)*

### How to Scale Up
Edit `infra/terraform/environments/production/main.tf` and run `terraform apply`:
- **High-Availability Database (Multi-AZ failover):** set `db_multi_az = true` (doubles RDS cost to ~$58/mo for automatic standby failover).
- **Larger Database:** change `db_instance_class = "db.t4g.medium"` or `"db.r6g.large"`.
- **More API Capacity:** increase `api_desired_count = 4` (or attach an ECS `aws_appautoscaling_target`), and bump `api_cpu = 1024`, `api_memory = 2048`.
- **Larger Redis:** change `redis_node_type = "cache.t4g.small"` or `"cache.r6g.large"`.

## 4. Backwards-Compatible Migrations (Rule 65: Expand, Then Contract)

Production deployments run `prisma migrate deploy` **before** the new API containers start, and one-click rollback (`rollback-production.yml`) rolls containers back without rolling back the database. Therefore, every migration must keep the **previous** app version working:

1. **Adding a column:** Always add as **nullable** (or with a SQL `DEFAULT`). Never add a `NOT NULL` column without a default in one step.
2. **Renaming or dropping a column/table:**
   - **Release N (Expand):** Add the new column, update code to write to both old and new columns, and backfill existing rows.
   - **Release N+1 (Switch):** Read from the new column only.
   - **Release N+2 (Contract):** Drop the old column once no running or rollback-target version references it.
3. **Production data:** Never dump/restore production data into development or staging (Rule 65).

## 5. Step-by-Step Setup & Deployment Instructions

1. **Install prerequisites:** [Terraform >= 1.8](https://developer.hashicorp.com/terraform/install) and [AWS CLI v2](https://aws.amazon.com/cli/) configured for `ap-south-1`.
2. **Create remote state bucket (one-time):**
   ```bash
   aws s3 mb s3://your-tf-state-bucket-ap-south-1 --region ap-south-1
   aws dynamodb create-table --table-name your-tf-locks \
     --attribute-definitions AttributeName=LockID,AttributeType=S \
     --key-schema AttributeName=LockID,KeyType=HASH \
     --billing-mode PAY_PER_REQUEST --region ap-south-1
   ```
   Uncomment and update the `backend "s3"` block in `environments/staging/main.tf` and `environments/production/main.tf`, and replace `your-domain.com` with your real domain.
3. **Plan & Apply Staging, then Production:**
   ```bash
   cd infra/terraform/environments/production
   terraform init
   terraform plan -out=tfplan
   terraform apply tfplan
   ```
4. **Validate TLS DNS & Point Domain Records:**
   - Add the ACM CNAME validation records shown in AWS Console -> ACM (`ap-south-1`) to your DNS provider (Route53/Cloudflare).
   - Point `api.<domain>`, `app.<domain>`, `admin.<domain>`, and `<domain>` to `alb_dns` (output from Terraform), and `pos.<domain>` to `pos_cloudfront_domain`.
5. **Populate Secrets Manager (never commit secrets):**
   ```bash
   aws secretsmanager put-secret-value \
     --region ap-south-1 \
     --secret-id pooja-pos/production/app-secrets \
     --secret-string file://prod-secrets.json
   ```
   *(Ensure Razorpay **LIVE** keys are set only in `pooja-pos/production/app-secrets`, and **TEST** keys in `pooja-pos/staging/app-secrets`, then delete `prod-secrets.json` locally.)*
6. **Configure GitHub Actions Environments:**
   - In GitHub **Settings -> Environments**, create `staging` and `production`.
   - On `production`, enable **Required reviewers** for manual approval before any `v*` tag deploys.
   - Set repository secrets/vars (`AWS_STAGING_DEPLOY_ROLE_ARN`, `AWS_PROD_DEPLOY_ROLE_ARN`, subnet IDs, security group IDs, CloudFront distribution IDs).
7. **Deploy & Rollback:**
   - **Staging:** Push to `main` (`.github/workflows/deploy-staging.yml` runs automatically).
   - **Production:** Push a git tag `git tag v1.0.0 && git push origin v1.0.0`, then approve in GitHub Actions (`.github/workflows/deploy-production.yml`).
   - **One-Click Rollback:** Run `.github/workflows/rollback-production.yml` from the GitHub Actions tab and enter the previous tag (e.g. `v0.9.9`).
