# Separate secrets per environment in AWS Secrets Manager (never committed to git).
# Populate actual values via AWS CLI / Console after `terraform apply`.
# IMPORTANT: Razorpay LIVE keys (`rzp_live_...`) belong ONLY in `pooja-pos/production/app-secrets`.
resource "aws_secretsmanager_secret" "app" {
  name                    = "pooja-pos/${var.environment}/app-secrets"
  description             = "Application secrets for ${var.environment} (JWT, DB, Razorpay, Sentry, SMS/Email)"
  recovery_window_in_days = var.environment == "production" ? 30 : 0

  tags = {
    Name        = "${local.name_prefix}-app-secrets"
    Environment = var.environment
  }
}

resource "aws_secretsmanager_secret_version" "app_placeholder" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DATABASE_URL           = "postgresql://app_user:REPLACE_ME@${aws_db_instance.postgres.address}:5432/restaurant?sslmode=require"
    DATABASE_URL_MIGRATE   = "postgresql://postgres_admin:${random_password.db_master.result}@${aws_db_instance.postgres.address}:5432/restaurant?sslmode=require"
    REDIS_URL              = "rediss://${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379"
    JWT_SECRET             = "REPLACE_WITH_64_CHAR_RANDOM_SECRET"
    SUPER_ADMIN_JWT_SECRET = "REPLACE_WITH_64_CHAR_RANDOM_SECRET"
    RAZORPAY_KEY_ID        = var.environment == "production" ? "rzp_live_REPLACE_ME" : "rzp_test_REPLACE_ME"
    RAZORPAY_KEY_SECRET    = "REPLACE_ME"
    RAZORPAY_WEBHOOK_SECRET = "REPLACE_ME"
    SENTRY_DSN             = ""
  })

  lifecycle {
    ignore_changes = [secret_string]
  }
}
