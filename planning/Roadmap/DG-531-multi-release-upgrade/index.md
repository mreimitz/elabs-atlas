# Upgrade a hosted server across many releases

## Concepts

* [Upgrade a hosted server across many releases](item.md) - Any operator running a released Atlas can upgrade a server across many schema versions with a documented, tested sequence: every writer and background job fenced before the first migration and kept fenced on failure, the result verified before service reopens, and recovery by restoring to a new server rather than switching traffic back.
