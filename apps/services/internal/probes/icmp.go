package probes

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"net"
	"net/netip"
	"os"
	"time"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
	"golang.org/x/net/ipv6"
)

// icmp sends echo requests over an unprivileged ICMP socket ("udp4", which
// needs net.ipv4.ping_group_range to include the process' group; the
// prober's pod sets that sysctl) and falls back to a raw socket.
func (r *Runner) icmp(ctx context.Context, m Module, target string, res *Result) error {
	cfg := m.Config.ICMP
	if cfg == nil {
		cfg = &ICMPConfig{}
	}
	count := cfg.Count
	if count <= 0 {
		count = 3
	}
	size := cfg.PayloadSize
	if size == 0 {
		size = 56
	}
	start := time.Now()
	ip, err := r.Guard.Resolve(ctx, target, m.Config.IPProtocol)
	if err != nil {
		return fmt.Errorf("resolving %s: %w", target, err)
	}
	if _, perr := netip.ParseAddr(target); perr != nil {
		res.Info.Phases.Resolve = ms(time.Since(start))
	}
	res.IP = ip.String()

	conn, dst, proto, err := listenICMP(ip)
	if err != nil {
		return err
	}
	defer conn.Close()

	id := os.Getpid() & 0xffff
	var seqBase [2]byte
	_, _ = rand.Read(seqBase[:])
	base := int(binary.BigEndian.Uint16(seqBase[:]))
	payload := make([]byte, size)
	_, _ = rand.Read(payload)

	deadline, _ := ctx.Deadline()
	per := time.Until(deadline) / time.Duration(count)
	if per > 2*time.Second {
		per = 2 * time.Second
	}
	var rtts []float64
	for i := 0; i < count; i++ {
		if ctx.Err() != nil {
			break
		}
		seq := (base + i) & 0xffff
		var typ icmp.Type = ipv4.ICMPTypeEcho
		if ip.Is6() {
			typ = ipv6.ICMPTypeEchoRequest
		}
		msg := icmp.Message{Type: typ, Body: &icmp.Echo{ID: id, Seq: seq, Data: payload}}
		b, err := msg.Marshal(nil)
		if err != nil {
			return err
		}
		sent := time.Now()
		if _, err := conn.WriteTo(b, dst); err != nil {
			return fmt.Errorf("sending echo request: %w", err)
		}
		res.Info.Sent++
		if rtt, ok := awaitReply(conn, proto, seq, payload, sent, minTime(sent.Add(per), deadline)); ok {
			rtts = append(rtts, rtt)
		}
		// Space requests a little, without overrunning the deadline.
		if i < count-1 {
			wait := 200*time.Millisecond - time.Since(sent)
			if wait > 0 && time.Now().Add(wait).Before(deadline) {
				time.Sleep(wait)
			}
		}
	}
	res.Info.Received = len(rtts)
	if res.Info.Sent > 0 {
		res.Info.LossPct = math.Round(float64(res.Info.Sent-res.Info.Received)/float64(res.Info.Sent)*1000) / 10
	}
	if len(rtts) == 0 {
		res.DurationMs = ms(time.Since(start))
		return fmt.Errorf("no reply to %d echo requests", res.Info.Sent)
	}
	sum, lo, hi := 0.0, math.Inf(1), 0.0
	for _, v := range rtts {
		sum += v
		lo, hi = math.Min(lo, v), math.Max(hi, v)
	}
	res.Info.RTTMin, res.Info.RTTMax = round3(lo), round3(hi)
	// The duration of a ping is its average round trip, like blackbox.
	res.DurationMs = round3(sum / float64(len(rtts)))
	res.Info.Phases.Processing = res.DurationMs
	if cfg.MaxLossPercent != nil && res.Info.LossPct > float64(*cfg.MaxLossPercent) {
		return fmt.Errorf("%.0f%% packet loss (%d of %d answered), above %d%%", res.Info.LossPct, res.Info.Received, res.Info.Sent, *cfg.MaxLossPercent)
	}
	return nil
}

func round3(v float64) float64 { return math.Round(v*1000) / 1000 }

func minTime(a, b time.Time) time.Time {
	if b.IsZero() || a.Before(b) {
		return a
	}
	return b
}

// listenICMP opens an unprivileged ICMP socket, or a raw one.
func listenICMP(ip netip.Addr) (*icmp.PacketConn, net.Addr, int, error) {
	if ip.Is4() {
		if c, err := icmp.ListenPacket("udp4", "0.0.0.0"); err == nil {
			return c, &net.UDPAddr{IP: ip.AsSlice()}, 1, nil
		}
		c, err := icmp.ListenPacket("ip4:icmp", "0.0.0.0")
		if err != nil {
			return nil, nil, 0, fmt.Errorf("ICMP is not available to the prober (needs net.ipv4.ping_group_range or CAP_NET_RAW): %w", err)
		}
		return c, &net.IPAddr{IP: ip.AsSlice()}, 1, nil
	}
	if c, err := icmp.ListenPacket("udp6", "::"); err == nil {
		return c, &net.UDPAddr{IP: ip.AsSlice()}, 58, nil
	}
	c, err := icmp.ListenPacket("ip6:ipv6-icmp", "::")
	if err != nil {
		return nil, nil, 0, fmt.Errorf("ICMPv6 is not available to the prober: %w", err)
	}
	return c, &net.IPAddr{IP: ip.AsSlice()}, 58, nil
}

// awaitReply reads until the echo reply with seq arrives or the deadline.
// The ID is not compared: an unprivileged socket has its ID rewritten by the
// kernel, and the kernel already delivers only this socket's replies.
func awaitReply(conn *icmp.PacketConn, proto, seq int, payload []byte, sent, until time.Time) (float64, bool) {
	buf := make([]byte, 1500+len(payload))
	for {
		if err := conn.SetReadDeadline(until); err != nil {
			return 0, false
		}
		n, _, err := conn.ReadFrom(buf)
		if err != nil {
			var ne net.Error
			if errors.As(err, &ne) && ne.Timeout() {
				return 0, false
			}
			return 0, false
		}
		msg, err := icmp.ParseMessage(proto, buf[:n])
		if err != nil {
			continue
		}
		if msg.Type != ipv4.ICMPTypeEchoReply && msg.Type != ipv6.ICMPTypeEchoReply {
			continue
		}
		echo, ok := msg.Body.(*icmp.Echo)
		if !ok || echo.Seq != seq {
			continue
		}
		return ms(time.Since(sent)), true
	}
}
