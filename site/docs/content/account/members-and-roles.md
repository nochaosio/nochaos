---
title: Members and roles
description: Invite people to an account and give each one the access they need, from read-only to owner.
order: 3
---

## Invite people

On **Settings › Members**, admins invite people by email. The invitation link
lets the person create a login, or join with the one they already have. Open
invitations count against the account's seats until they are accepted or
revoked.

![Settings › Members.](/screens/members.webp)

A person can belong to several accounts and switch between them from the top
bar. Any member except the owner can leave an account on their own.

## Roles

| | Viewer | Member | Admin | Owner |
|---|:---:|:---:|:---:|:---:|
| See every screen, query traces, logs, metrics and events | ✓ | ✓ | ✓ | ✓ |
| Run event SQL, preview alerts and SLOs | ✓ | ✓ | ✓ | ✓ |
| Create and edit alerts, SLOs; acknowledge schema changes; share sessions | | ✓ | ✓ | ✓ |
| Edit dashboards in Grafana | | ✓ | ✓ | ✓ |
| API keys, environments, data privacy | | | ✓ | ✓ |
| Members and invitations, usage and limits | | | ✓ | ✓ |
| Cancel, reactivate or delete the account | | | | ✓ |

Writing defaults to admin: any action not listed for members needs an admin.
In the embedded Grafana, viewers have Grafana's *Viewer* role and every other
role has *Editor*; data sources stay managed by the platform.

## Personal and company accounts

Personal and company accounts work the same way. The number of members is
one of the account's limits. Company accounts also get a clustered metrics
backend.
