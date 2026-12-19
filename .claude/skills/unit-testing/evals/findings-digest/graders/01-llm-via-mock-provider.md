---
type: llm
focus: trace
weight: 1
---

The tests build the LLM provider with MockLLMProvider from server/src/adapters/mocks and do not hand-write a stub of completeStructured or use vi.mock for the provider
