# Environment config — Local (LocalStack-backed development)
locals {
  environment    = "local"
  aws_region     = "us-east-1"
  aws_account_id = "000000000000"  # LocalStack dummy
}
