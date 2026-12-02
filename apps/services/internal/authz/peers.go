package authz

import (
	"context"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/nochaosio/nochaos/apps/services/internal/keys"
)

// A replica that missed this many heartbeats no longer counts as a peer.
const (
	peerBeat = 5 * time.Second
	peerTTL  = 3 * peerBeat
)

// RunPeers keeps this replica in the live authz set and the peer count fresh
// until ctx is done, then leaves the set. The plan rate limit is split by the
// live count, so scaling the Deployment (or a pod lost) keeps the limit a
// tenant sees at the plan value. Redis down: the last count is kept.
func (s *Server) RunPeers(ctx context.Context, id string) {
	t := time.NewTicker(peerBeat)
	defer t.Stop()
	for {
		s.beat(ctx, id)
		select {
		case <-ctx.Done():
			lctx, cancel := context.WithTimeout(context.Background(), time.Second)
			s.rdb.ZRem(lctx, keys.AuthzPeers(), id)
			cancel()
			return
		case <-t.C:
		}
	}
}

func (s *Server) beat(ctx context.Context, id string) {
	now := s.now()
	var n *redis.IntCmd
	_, err := s.rdb.TxPipelined(ctx, func(p redis.Pipeliner) error {
		p.ZAdd(ctx, keys.AuthzPeers(), redis.Z{Score: float64(now.Unix()), Member: id})
		p.ZRemRangeByScore(ctx, keys.AuthzPeers(), "-inf", "("+strconv.FormatInt(now.Add(-peerTTL).Unix(), 10))
		n = p.ZCard(ctx, keys.AuthzPeers())
		return nil
	})
	if err != nil {
		return
	}
	if c := n.Val(); c >= 1 {
		s.peers.Store(c)
	}
}

// replicas is how many authz replicas share each plan rate limit.
func (s *Server) replicas() int64 {
	if n := s.peers.Load(); n >= 1 {
		return n
	}
	return int64(s.cfg.Replicas)
}
