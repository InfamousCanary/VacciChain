variable "name"        { type = string }
variable "secret_names" {
  type    = list(string)
  default = [
    "JWT_SECRET",
    "ADMIN_SECRET_KEY",
    "SEP10_SERVER_KEY",
    "ISSUER_SECRET_KEY",
    "VACCINATIONS_CONTRACT_ID",
  ]
}

variable "recovery_window_in_days" {
  description = "Number of days before a deleted secret is permanently destroyed. Set to 0 for immediate deletion during emergency revocation drills."
  type        = number
  default     = 7

  validation {
    condition     = var.recovery_window_in_days >= 0 && var.recovery_window_in_days <= 30
    error_message = "recovery_window_in_days must be between 0 and 30."
  }
}

variable "rotation_enabled" {
  description = "Whether automatic rotation is enabled for rotatable secrets."
  type        = bool
  default     = true
}

variable "rotation_days" {
  description = "Rotation interval in days for rotatable secrets."
  type        = number
  default     = 30

  validation {
    condition     = var.rotation_days >= 1 && var.rotation_days <= 365
    error_message = "rotation_days must be between 1 and 365."
  }
}

variable "rotation_lambda_arn" {
  description = "ARN of the Lambda function used to rotate secrets. Required when rotation_enabled is true."
  type        = string
  default     = null
}

variable "rotatable_secret_names" {
  description = "Subset of secret_names that support automatic rotation (e.g. API, JWT, SEP-10, Stellar admin/issuer credentials)."
  type        = list(string)
  default = [
    "JWT_SECRET",
    "ADMIN_SECRET_KEY",
    "SEP10_SERVER_KEY",
    "ISSUER_SECRET_KEY",
  ]
}

variable "tags" {
  description = "Additional tags applied to all secrets."
  type        = map(string)
  default     = {}
}

locals {
  rotatable = toset([for s in var.secret_names : s if contains(var.rotatable_secret_names, s)])
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(var.secret_names)
  name                    = "${var.name}/${each.key}"
  recovery_window_in_days = var.recovery_window_in_days
  tags = merge(
    { Name = "${var.name}-${each.key}" },
    var.tags,
  )
}

resource "aws_secretsmanager_secret_rotation" "this" {
  for_each            = var.rotation_enabled ? local.rotatable : toset([])
  secret_id           = aws_secretsmanager_secret.this[each.key].id
  rotation_lambda_arn = var.rotation_lambda_arn

  rotation_rules {
    automatically_after_days = var.rotation_days
  }
}

output "secret_arns" {
  description = "ARNs of the managed secrets. Secret values are never exposed in outputs."
  value       = { for k, v in aws_secretsmanager_secret.this : k => v.arn }
}

output "secret_names" {
  description = "Names of the managed secrets (metadata only, no values)."
  value       = { for k, v in aws_secretsmanager_secret.this : k => v.name }
}

output "rotation_enabled_secrets" {
  description = "Secret names that have automatic rotation configured."
  value       = [for k, v in aws_secretsmanager_secret_rotation.this : k]
}