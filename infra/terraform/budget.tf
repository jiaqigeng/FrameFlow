variable "budget_alert" {
  description = "Optional project-wide monthly actual-cost email alert. Leave unset for an existing budget managed in AWS Billing."
  type = object({
    amount_usd = number
    email      = string
  })
  default = null

  validation {
    condition = var.budget_alert == null ? true : (
      var.budget_alert.amount_usd > 0 &&
      can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", var.budget_alert.email))
    )
    error_message = "Supply a positive USD amount and a valid alert email address."
  }
}

resource "aws_budgets_budget" "monthly" {
  count = var.budget_alert == null ? 0 : 1

  name         = "${local.name}-monthly"
  account_id   = var.project_id
  budget_type  = "COST"
  limit_amount = tostring(var.budget_alert.amount_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    notification_type          = "ACTUAL"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    subscriber_email_addresses = [var.budget_alert.email]
  }
}
