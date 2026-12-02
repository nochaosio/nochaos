//go:build integration

package api

import (
	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/tokens"

	"github.com/nochaosio/nochaos/apps/services/internal/state"
)

func newStateFor(r *redis.Client) state.State { return state.State{R: r} }

func tokensGenerate() (string, string, string) { return tokens.Generate() }
