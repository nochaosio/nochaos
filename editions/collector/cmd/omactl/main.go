// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

// Command omactl is the operator CLI of nochaos.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/nochaosio/nochaos/editions/collector/cmd/omactl/internal/apikey"
)

var version = "dev"

const usage = `Usage:
  omactl apikey new  --name NAME [--attr KEY=VALUE]...  create a key and its keys file entry
  omactl apikey hash                                    read a key on stdin, print its entry hash
  omactl version
`

func main() {
	if err := run(os.Args[1:], os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "omactl:", err)
		os.Exit(1)
	}
}

func run(args []string, stdin io.Reader, stdout io.Writer) error {
	switch {
	case len(args) >= 2 && args[0] == "apikey" && args[1] == "new":
		return apikeyNew(args[2:], stdout)
	case len(args) == 2 && args[0] == "apikey" && args[1] == "hash":
		return apikeyHash(stdin, stdout)
	case len(args) == 1 && args[0] == "version":
		_, err := fmt.Fprintln(stdout, version)
		return err
	default:
		if _, err := fmt.Fprint(stdout, usage); err != nil {
			return err
		}
		return errors.New("unknown command")
	}
}

func apikeyNew(args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("apikey new", flag.ContinueOnError)
	name := fs.String("name", "", "name of the key, shown in logs and as auth.api_key.name")
	attrs := attributeFlag{}
	fs.Var(attrs, "attr", "attribute exposed as auth.<KEY>, repeatable")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *name == "" {
		return errors.New("--name is required")
	}
	key, err := apikey.NewRandom()
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(stdout,
		"Key (shown once, give it to the client):\n  %s\n\nAdd to the keys file:\n%s",
		key, apikey.Entry(*name, key, attrs))
	return err
}

func apikeyHash(stdin io.Reader, stdout io.Writer) error {
	data, err := io.ReadAll(io.LimitReader(stdin, 1024))
	if err != nil {
		return err
	}
	key := strings.TrimSpace(string(data))
	if key == "" {
		return errors.New("no key on stdin")
	}
	_, err = fmt.Fprintln(stdout, apikey.Hash(key))
	return err
}

type attributeFlag map[string]string

func (a attributeFlag) String() string { return "" }

func (a attributeFlag) Set(v string) error {
	k, val, ok := strings.Cut(v, "=")
	if !ok || k == "" {
		return fmt.Errorf("attribute %q: want KEY=VALUE", v)
	}
	a[k] = val
	return nil
}
