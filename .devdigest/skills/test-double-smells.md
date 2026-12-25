<skill name="test-double-smells" type="convention" version="1">
Description: Checklist for mocks/stubs/fakes that make a test pass without testing anything.

# Test double smells

Check new or changed tests against this checklist:

- **Mocking the unit under test.** The thing the test claims to verify is itself mocked or stubbed out.
- **Interaction-only assertions.** The test asserts that a mock was called (`toHaveBeenCalled`/`toHaveBeenCalledWith`) instead of asserting on the observable output or state the call should produce.
- **Fakes that never fail.** A fake/stub always returns the success case and has no path to simulate an error or edge case the real dependency can produce.
- **Drifted mock signatures.** A mock's shape (args, return type, fields) no longer matches the real dependency it stands in for.
- **No assertion at all.** The test runs code but never asserts anything, so it can't fail.
- **Disabled tests.** `.skip` or `.only` left in the diff.
- **Tautological expectations.** The expected value is computed with the same logic/formula as the implementation, so the test passes regardless of whether the implementation is correct.
</skill>
