# omactl

The operator CLI of nochaos.

```console
$ go install github.com/nochaosio/nochaos/editions/collector/cmd/omactl@latest

$ omactl apikey new --name checkout-production --attr environment=production
Key (shown once, give it to the client):
  oma_L4XjaGE8Q4ctvy4DmZ8Qa5hOs5CBllyUsqv3ckB7dTI

Add to the keys file:
  - name: checkout-production
    sha256: 0acdbd1bf36564617cc37bac09c592138239b46f3e779ee5ef184c696ca3ddcd
    attributes:
      environment: "production"

$ echo "$KEY" | omactl apikey hash
0acdbd1bf36564617cc37bac09c592138239b46f3e779ee5ef184c696ca3ddcd
```

Keys are `oma_` followed by 43 base62 characters (32 random bytes). The
prefix lets secret scanners recognise a leaked key.

| Command | Does |
|---|---|
| `apikey new --name NAME [--attr KEY=VALUE]...` | Creates a key and prints the keys file entry that accepts it. |
| `apikey hash` | Reads a key on stdin and prints its SHA-256, for an existing key. |
| `version` | Prints the version. |
