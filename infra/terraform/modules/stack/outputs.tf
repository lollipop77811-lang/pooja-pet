output "alb_dns_name" {
  value = aws_lb.alb.dns_name
}

output "acm_certificate_arn" {
  value = aws_acm_certificate.wildcard.arn
}

output "rds_endpoint" {
  value = aws_db_instance.postgres.address
}

output "redis_endpoint" {
  value = aws_elasticache_replication_group.redis.primary_endpoint_address
}

output "media_bucket" {
  value = aws_s3_bucket.media.bucket
}

output "pos_cloudfront_domain" {
  value = aws_cloudfront_distribution.pos.domain_name
}

output "secrets_manager_arn" {
  value = aws_secretsmanager_secret.app.arn
}

output "ecr_repositories" {
  value = { for k, v in aws_ecr_repository.repos : k => v.repository_url }
}

output "domains" {
  value = {
    website   = var.domain_name
    api       = "api.${var.domain_name}"
    dashboard = "app.${var.domain_name}"
    admin     = "admin.${var.domain_name}"
    pos       = "pos.${var.domain_name}"
  }
}
