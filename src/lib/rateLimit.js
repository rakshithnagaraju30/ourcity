export function rateLimitText(limit) {
  return limit
    ? `You have reached today's limit of ${limit} reports. Try again tomorrow.`
    : "You have reached today's report limit. Try again tomorrow."
}
