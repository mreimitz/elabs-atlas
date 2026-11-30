# Security policy

## Report a vulnerability privately

Do not open a public issue or pull request for a security problem.

Use GitHub's private vulnerability reporting: open this repository's **Security** tab, choose **Report a vulnerability**, and describe the problem. Only the maintainers can see the report. Include what you found, how to reproduce it, which version or commit you tested, and what an attacker could do with it.

No email address is published for security reports on purpose; the private form above is the only route.

## What to expect

- The lead maintainer acknowledges a report as soon as they see it, normally within a few working days.
- You are kept informed while the problem is confirmed and fixed, and credited in the advisory if you wish.
- Please give us reasonable time to release a fix before you disclose the problem publicly.

Today one maintainer (see [MAINTAINERS](MAINTAINERS.md)) answers security reports. A second person is added by the lead maintainer, who adds a trusted collaborator who can see and answer security advisories; until then there is no backup, and a report may wait during an absence.

## Supported versions

Security fixes are made for the **latest minor release**. Older releases do not receive fixes; upgrade to the latest minor.

## Scope

This policy covers the code in this repository and the container images built from it. A problem in a third-party dependency is best reported to that project, and to us as well if Atlas is exposed by it.
