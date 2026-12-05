# mcp docs

Runbooks, reports and decision records for this package, plus design notes that go beyond `README.md`. Design specs for medium+ changes go in [../specs/](../specs/README.md), not here.

## Layout

Folders are created when the first file lands, not in advance.

- `runbooks/<slug>.md`: step-by-step operations: when to use it, steps, how to verify, how to roll back.
- `reports/YYYY-MM-DD-<slug>.md`: point-in-time findings: tool-selection evals, token-size measurements.
- `adr/NNNN-<slug>.md`: architecture decisions: context, decision, consequences. Numbered, never renumbered.
- Other design notes: a flat `<topic>.md`, linked from the index below.

## What belongs here

- **Best practices:** the checklist the tools are designed against.
- **ADRs:** SDK choice, transport choice, port whitelist rationale.
- **Runbooks:** debug a tool that is not found or not selected by the client; MCP Inspector walkthrough.
- **Reports:** eval-style question results, response-size measurements.

## Index

### Design notes

- [best-practices.md](best-practices.md): design, naming, schemas, budget, errors, long-running ops, security, testing, ops.

### Runbooks

_None yet._

### Reports

_None yet._

### ADRs

- [adr/0001-mcp-sdk-choice.md](adr/0001-mcp-sdk-choice.md): which MCP SDK major version and why.
