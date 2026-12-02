# beats
Heartbeats (dead man's switch). Creates a heartbeat, pings it like a cron job would (curl GET and POST, no key, no body), checks it is ok while pinged, fires after the window of silence, recovers on the next ping, records the history, refuses duplicates and bad tokens, and that a deleted heartbeat's token stops working. Opens the Heartbeats screen.
