<skill name="test-branch-coverage" type="rubric" version="1">
Description: Checks that every branch the diff adds is exercised by a test, not just the happy path.

# Test branch coverage

List every branch the diff adds (if/else arms, switch cases, early returns, catch blocks) and name the test that covers each one.

## Error paths
- Does a test exercise the catch block or error return, not just the success case?
- Is a thrown/rejected error asserted on (type, message, or code), not merely swallowed?

## Fallback operands
- For every `??` or `||` used as a default, is there a test where the left-hand side is nullish/falsy so the fallback actually runs?

## Happy-path-only tests
- A test suite that only drives the success path counts as an uncovered-branch finding. Name the specific missing case(s) (e.g. "no test drives the `items.length === 0` branch", "the `??` fallback on line 42 is never exercised").
</skill>
