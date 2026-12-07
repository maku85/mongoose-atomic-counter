# Security policy

## Supported versions

Only the latest release of the current major version receives fixes.

| Version | Supported |
| --- | --- |
| 1.x (latest) | yes |
| older | no |

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub: on the repository page, open **Security → Report a vulnerability**.

Include what you found, how to reproduce it, and the versions of mongoose-atomic-counter, Mongoose, Node.js and MongoDB.

This is a project maintained in spare time. You can expect a first answer within 7 days. A fix is released as soon as it is ready, and the advisory is published once users can upgrade.

## What counts

Besides classic security issues, please report privately any bug that makes the plugin **issue the same number twice** or **lose numbers silently** in a way an attacker or a normal workload could trigger. Applications rely on these numbers for invoices and other legal documents, so such bugs can do real harm before a fix is out.
