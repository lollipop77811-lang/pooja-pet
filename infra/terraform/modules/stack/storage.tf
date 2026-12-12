resource "aws_s3_bucket" "media" {
  bucket = "${local.name_prefix}-media-${var.aws_region}"
  tags   = { Name = "${local.name_prefix}-media", Environment = var.environment }
}

resource "aws_s3_bucket_versioning" "media" {
  bucket = aws_s3_bucket.media.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket" "pos_static" {
  bucket = "${local.name_prefix}-pos-pwa-${var.aws_region}"
  tags   = { Name = "${local.name_prefix}-pos-pwa", Environment = var.environment }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "pos_static" {
  bucket = aws_s3_bucket.pos_static.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "pos_static" {
  bucket                  = aws_s3_bucket.pos_static.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
