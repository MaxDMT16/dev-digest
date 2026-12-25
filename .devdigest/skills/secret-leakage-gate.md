<skill name="secret-leakage-gate" type="security" version="1">
Description: Detects sk_live, service_role, and NEXT_PUBLIC-exposed secrets in the diff.

# Secret leakage gate

Report as CRITICAL any added line that contains a live credential:

- Payment keys with a live prefix (for example `sk_live_`).
- Database or backend service-role keys.
- Secrets exposed to the browser through a public environment prefix (`NEXT_PUBLIC_`).

Quote only the first 4 characters of the value in the rationale.
</skill>
