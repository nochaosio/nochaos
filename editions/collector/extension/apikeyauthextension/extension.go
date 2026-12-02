// Copyright The nochaos Authors
// SPDX-License-Identifier: Apache-2.0

package apikeyauthextension // import "github.com/nochaosio/nochaos/editions/collector/extension/apikeyauthextension"

import (
	"context"
	"errors"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"go.opentelemetry.io/collector/client"
	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/extension"
	"go.opentelemetry.io/collector/extension/extensionauth"
	"go.uber.org/zap"
)

var (
	errMissingKey = errors.New("missing API key")
	errInvalidKey = errors.New("invalid API key")
)

type apiKeyAuth struct {
	cfg    *Config
	logger *zap.Logger
	keys   atomic.Pointer[keySet]

	fileModTime time.Time
	stop        chan struct{}
	wg          sync.WaitGroup
}

var (
	_ extension.Extension  = (*apiKeyAuth)(nil)
	_ extensionauth.Server = (*apiKeyAuth)(nil)
)

func newAPIKeyAuth(cfg *Config, logger *zap.Logger) *apiKeyAuth {
	return &apiKeyAuth{cfg: cfg, logger: logger, stop: make(chan struct{})}
}

func (a *apiKeyAuth) Start(context.Context, component.Host) error {
	if err := a.load(); err != nil {
		return err
	}
	if a.cfg.KeysFile != "" && a.cfg.ReloadInterval > 0 {
		a.wg.Add(1)
		go a.watch()
	}
	return nil
}

func (a *apiKeyAuth) Shutdown(context.Context) error {
	select {
	case <-a.stop:
	default:
		close(a.stop)
	}
	a.wg.Wait()
	return nil
}

func (a *apiKeyAuth) Authenticate(ctx context.Context, sources map[string][]string) (context.Context, error) {
	header, ok := headerValue(sources, a.cfg.Header)
	if !ok {
		return ctx, errMissingKey
	}
	token, ok := bearerToken(header)
	if !ok {
		return ctx, errMissingKey
	}
	key, ok := a.keys.Load().lookup(token)
	if !ok {
		return ctx, errInvalidKey
	}
	info := client.FromContext(ctx)
	info.Auth = authData{key: key}
	return client.NewContext(ctx, info), nil
}

func (a *apiKeyAuth) load() error {
	var fromFile []KeyConfig
	if a.cfg.KeysFile != "" {
		stat, err := os.Stat(a.cfg.KeysFile)
		if err != nil {
			return err
		}
		if fromFile, err = readKeysFile(a.cfg.KeysFile); err != nil {
			return err
		}
		a.fileModTime = stat.ModTime()
	}
	set, err := newKeySet(a.cfg.Keys, fromFile)
	if err != nil {
		return err
	}
	a.keys.Store(&set)
	return nil
}

// watch reloads the keys file when it changes. A file that fails to load
// keeps the previous keys, so a bad edit never locks every client out.
func (a *apiKeyAuth) watch() {
	defer a.wg.Done()
	ticker := time.NewTicker(a.cfg.ReloadInterval)
	defer ticker.Stop()
	for {
		select {
		case <-a.stop:
			return
		case <-ticker.C:
			stat, err := os.Stat(a.cfg.KeysFile)
			if err != nil || stat.ModTime().Equal(a.fileModTime) {
				continue
			}
			if err := a.load(); err != nil {
				a.logger.Warn("Keeping previous API keys", zap.String("file", a.cfg.KeysFile), zap.Error(err))
				continue
			}
			a.logger.Info("Reloaded API keys", zap.String("file", a.cfg.KeysFile), zap.Int("keys", len(*a.keys.Load())))
		}
	}
}

// authData exposes the key name and attributes as auth.<name> to processors
// that read from the request context.
type authData struct {
	key KeyConfig
}

const attrKeyName = "api_key.name"

func (d authData) GetAttribute(name string) any {
	if name == attrKeyName {
		return d.key.Name
	}
	if v, ok := d.key.Attributes[name]; ok {
		return v
	}
	return nil
}

func (d authData) GetAttributeNames() []string {
	names := make([]string, 0, len(d.key.Attributes)+1)
	names = append(names, attrKeyName)
	for k := range d.key.Attributes {
		names = append(names, k)
	}
	return names
}
