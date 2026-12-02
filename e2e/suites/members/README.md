# members

Members of the organization, end to end through real e-mail (the Mailpit of
`make dev` or of the Helm chart, `MAILPIT_URL`):

1. the admin invites an address as `member`; the invitation e-mail arrives
   with a link to the public URL;
2. the link opens the invitation; accepting it with a username and password
   signs the new member in to the same organization, with the `member` role;
3. a member cannot invite (only owner and admins can);
4. "Forgot password" sends a reset e-mail; its token sets a new password,
   once; the old password stops working;
5. the admin removes the member, who can no longer sign in.
