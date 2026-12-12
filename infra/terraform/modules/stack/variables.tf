variable "environment" {
  description = "Deployment environment name (staging or production)"
  type        = string
}

variable "aws_region" {
  description = "AWS region (Mumbai)"
  type        = string
  default     = "ap-south-1"
}

variable "domain_name" {
  description = "Root domain name placeholder (e.g. your-domain.com)"
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block for the environment VPC"
  type        = string
  default     = "10.0.0.0/16"
}

variable "db_instance_class" {
  description = "RDS PostgreSQL instance class"
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_storage" {
  description = "RDS storage in GB"
  type        = number
  default     = 20
}

variable "db_multi_az" {
  description = "Enable Multi-AZ for RDS PostgreSQL"
  type        = bool
  default     = false
}

variable "db_backup_retention_days" {
  description = "Automated backup & PITR retention window in days (14+ for production)"
  type        = number
  default     = 14
}

variable "enable_deletion_protection" {
  description = "Protect RDS & S3 from accidental deletion"
  type        = bool
  default     = true
}

variable "redis_node_type" {
  description = "ElastiCache Redis node type"
  type        = string
  default     = "cache.t4g.micro"
}

variable "api_desired_count" {
  description = "Number of API Fargate tasks (at least 2 in production)"
  type        = number
  default     = 2
}

variable "api_cpu" {
  description = "Fargate CPU units for API container"
  type        = number
  default     = 512
}

variable "api_memory" {
  description = "Fargate memory (MiB) for API container"
  type        = number
  default     = 1024
}

variable "frontend_desired_count" {
  description = "Number of Fargate tasks per Next.js frontend (dashboard, admin, web)"
  type        = number
  default     = 1
}

variable "frontend_cpu" {
  description = "Fargate CPU units for Next.js frontend containers"
  type        = number
  default     = 256
}

variable "frontend_memory" {
  description = "Fargate memory (MiB) for Next.js frontend containers"
  type        = number
  default     = 512
}

variable "alert_emails" {
  description = "Developer alert email addresses"
  type        = list(string)
  default     = []
}

variable "alert_phones" {
  description = "Developer phone numbers (E.164) for SMS/WhatsApp alerts"
  type        = list(string)
  default     = []
}
