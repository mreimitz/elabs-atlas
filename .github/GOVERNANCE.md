# Governance

Atlas is run by a lead maintainer. This page says how decisions are made, recorded and changed, and how the group grows. It describes what is true today and is changed by the same process as any other decision.

## Who decides

- **The lead maintainer** ([@mreimitz](https://github.com/mreimitz)) makes the final decision on direction, releases and who joins.
- **Area maintainers** are named in [MAINTAINERS](MAINTAINERS.md) as they appear. They review and merge changes in their area and decide matters inside it. A decision that crosses areas, or changes the file format or a published contract, goes to the lead maintainer.

Today there is one maintainer, the lead.

## How a decision is made and recorded

1. **Anyone proposes** in [Discussions, Ideas](../../../discussions/categories/ideas): the problem, the options and a recommendation.
2. **A maintainer decides** after discussion, aiming for agreement and deciding when there is none.
3. **A maintainer records an accepted proposal** in the planning bundle (`planning/`): an investigation or design as a research topic (`RS`), and committed work as a roadmap item (`DG`). The bundle is the maintainers' ledger; what the software does is described in `docs/`. A decision the maintainers make is written down there with its date, so a later reader can see why.

Rejected proposals are closed with a short reason. Bugs are reported as issues, not proposals.

## How someone becomes a maintainer

A contributor who has shown sustained, careful work in an area (reviewed and merged changes, good judgment in review, following the [Code of Conduct](CODE_OF_CONDUCT.md)) can be invited by the lead maintainer, or can ask for it in [Discussions](../../../discussions). The invitation names the area. The new maintainer is added to [MAINTAINERS](MAINTAINERS.md) and [CODEOWNERS](CODEOWNERS) in a pull request.

A maintainer who is inactive for a long time, or who wishes to step down, is moved to an emeritus note in [MAINTAINERS](MAINTAINERS.md).

## Security responders

The project aims to have at least two people who can answer a security report. Today there is one. The lead maintainer adds a second by adding a trusted collaborator who can see and answer security advisories, and listing them in [MAINTAINERS](MAINTAINERS.md).

## Changing this document

By a pull request approved by the lead maintainer.
