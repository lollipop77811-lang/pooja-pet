terraform {
  required_version = ">= 1.8.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Uncomment after creating your Terraform state S3 bucket & lock table:
  # backend "s3" {
  #   bucket         = "your-tf-state-bucket-ap-south-1"
  #   key            = "pooja-pos/production/terraform.tfstate"
  #   region         = "ap-south-1"
  #   dynamodb_table = "your-tf-locks"
  #   encrypt        = true
  # }
}

provider "aws" {
  region = "ap-south-1"
}

module "production" {
  source = "../../modules/stack"

  environment                = "production"
  aws_region                 = "ap-south-1"
  domain_name                = "your-domain.com"
  vpc_cidr                   = "10.20.0.0/16"
  db_instance_class          = "db.t4g.small"
  db_allocated_storage       = 50
  db_multi_az                = false # Set to true when scaling up for HA failover
  db_backup_retention_days   = 14    # Automated backups + 14-day PITR
  enable_deletion_protection = true
  redis_node_type            = "cache.t4g.micro"
  api_desired_count          = 2     # At least 2 API Fargate tasks behind ALB
  api_cpu                    = 512
  api_memory                 = 1024
  frontend_desired_count     = 1
}

output "production_endpoints" {
  value = {
    alb_dns    = module.production.alb_dns_name
    domains    = module.production.domains
    secrets    = module.production.secrets_manager_arn
    cloudfront = module.production.pos_cloudfront_domain
  }
}
