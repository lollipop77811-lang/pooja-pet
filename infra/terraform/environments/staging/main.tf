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
  #   key            = "pooja-pos/staging/terraform.tfstate"
  #   region         = "ap-south-1"
  #   dynamodb_table = "your-tf-locks"
  #   encrypt        = true
  # }
}

provider "aws" {
  region = "ap-south-1"
}

module "staging" {
  source = "../../modules/stack"

  environment                = "staging"
  aws_region                 = "ap-south-1"
  domain_name                = "staging.your-domain.com"
  vpc_cidr                   = "10.10.0.0/16"
  db_instance_class          = "db.t4g.micro"
  db_multi_az                = false
  db_backup_retention_days   = 7
  enable_deletion_protection = false
  redis_node_type            = "cache.t4g.micro"
  api_desired_count          = 1
  api_cpu                    = 256
  api_memory                 = 512
  frontend_desired_count     = 1
}

output "staging_endpoints" {
  value = {
    alb_dns    = module.staging.alb_dns_name
    domains    = module.staging.domains
    secrets    = module.staging.secrets_manager_arn
    cloudfront = module.staging.pos_cloudfront_domain
  }
}
