package probes

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"regexp"
	"slices"
	"strings"
	"time"

	"golang.org/x/net/dns/dnsmessage"
)

var qtypes = map[string]dnsmessage.Type{
	"A": dnsmessage.TypeA, "AAAA": dnsmessage.TypeAAAA, "CNAME": dnsmessage.TypeCNAME, "MX": dnsmessage.TypeMX,
	"TXT": dnsmessage.TypeTXT, "NS": dnsmessage.TypeNS, "SOA": dnsmessage.TypeSOA, "SRV": dnsmessage.TypeSRV,
	"PTR": dnsmessage.TypePTR, "CAA": dnsmessage.Type(257),
}

func rcodeName(rc dnsmessage.RCode) string {
	switch rc {
	case dnsmessage.RCodeSuccess:
		return "NOERROR"
	case dnsmessage.RCodeFormatError:
		return "FORMERR"
	case dnsmessage.RCodeServerFailure:
		return "SERVFAIL"
	case dnsmessage.RCodeNameError:
		return "NXDOMAIN"
	case dnsmessage.RCodeNotImplemented:
		return "NOTIMP"
	case dnsmessage.RCodeRefused:
		return "REFUSED"
	}
	return fmt.Sprintf("RCODE%d", rc)
}

// dns sends one query for the target name to the module's server and checks
// the rcode and the answers.
func (r *Runner) dns(ctx context.Context, m Module, target string, res *Result) error {
	cfg := m.Config.DNS
	if cfg == nil {
		cfg = &DNSConfig{}
	}
	qt := cfg.QueryType
	if qt == "" {
		qt = "A"
	}
	typ, ok := qtypes[qt]
	if !ok {
		return fmt.Errorf("unsupported query type %s", qt)
	}
	server := cfg.Server
	if server == "" {
		server = DefaultDNSServer
	}
	server, err := hostPort(server, 53)
	if err != nil {
		return fmt.Errorf("invalid DNS server: %w", err)
	}
	host, port, _ := net.SplitHostPort(server)
	start := time.Now()
	ip, err := r.Guard.Resolve(ctx, host, m.Config.IPProtocol)
	if err != nil {
		return fmt.Errorf("resolving the DNS server %s: %w", host, err)
	}
	res.IP = ip.String()
	addr := net.JoinHostPort(ip.String(), port)

	name, err := dnsmessage.NewName(strings.TrimSuffix(target, ".") + ".")
	if err != nil {
		return fmt.Errorf("invalid name: %w", err)
	}
	var idb [2]byte
	_, _ = rand.Read(idb[:])
	id := binary.BigEndian.Uint16(idb[:])
	q := dnsmessage.Message{
		Header:    dnsmessage.Header{ID: id, RecursionDesired: true},
		Questions: []dnsmessage.Question{{Name: name, Type: typ, Class: dnsmessage.ClassINET}},
	}
	packet, err := q.Pack()
	if err != nil {
		return err
	}
	transport := cfg.Transport
	if transport == "" {
		transport = "udp"
	}
	t0 := time.Now()
	conn, err := r.Guard.Dialer(10*time.Second).DialContext(ctx, transport, addr)
	if err != nil {
		return fmt.Errorf("connecting to %s: %w", server, err)
	}
	defer conn.Close()
	res.Info.Phases.Connect = ms(time.Since(t0))
	if dl, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(dl)
	}
	t1 := time.Now()
	var reply []byte
	if transport == "tcp" {
		frame := make([]byte, 2+len(packet))
		binary.BigEndian.PutUint16(frame, uint16(len(packet))) //nolint:gosec // one question: far below 64 KiB
		copy(frame[2:], packet)
		if _, err := conn.Write(frame); err != nil {
			return err
		}
		var lb [2]byte
		if _, err := io.ReadFull(conn, lb[:]); err != nil {
			return fmt.Errorf("reading the reply: %w", err)
		}
		reply = make([]byte, binary.BigEndian.Uint16(lb[:]))
		if _, err := io.ReadFull(conn, reply); err != nil {
			return fmt.Errorf("reading the reply: %w", err)
		}
	} else {
		if _, err := conn.Write(packet); err != nil {
			return err
		}
		buf := make([]byte, 4096)
		for {
			n, err := conn.Read(buf)
			if err != nil {
				return fmt.Errorf("no reply from %s: %w", server, err)
			}
			if n >= 2 && binary.BigEndian.Uint16(buf[:2]) == id {
				reply = buf[:n]
				break
			}
		}
	}
	res.Info.Phases.Processing = ms(time.Since(t1))
	res.DurationMs = ms(time.Since(start))

	var msg dnsmessage.Message
	if err := msg.Unpack(reply); err != nil {
		return fmt.Errorf("malformed reply: %w", err)
	}
	if msg.ID != id {
		return errors.New("reply ID does not match the query")
	}
	res.Info.Rcode = rcodeName(msg.RCode)
	matching := 0
	for _, a := range msg.Answers {
		if a.Header.Type == typ {
			matching++
		}
		if len(res.Info.Answers) < 20 {
			res.Info.Answers = append(res.Info.Answers, formatRR(a))
		}
	}
	valid := cfg.ValidRcodes
	if len(valid) == 0 {
		valid = []string{"NOERROR"}
	}
	if !slices.Contains(valid, res.Info.Rcode) {
		return fmt.Errorf("rcode %s, expected %s", res.Info.Rcode, strings.Join(valid, " or "))
	}
	if cfg.FailIfNoAnswer && res.Info.Rcode == "NOERROR" && matching == 0 {
		return fmt.Errorf("no %s record for %s", qt, target)
	}
	for _, re := range cfg.AnswerMatches {
		rx := regexp.MustCompile(re)
		if !slices.ContainsFunc(res.Info.Answers, rx.MatchString) {
			return fmt.Errorf("no answer matches %q", re)
		}
	}
	return nil
}

// formatRR writes a record like dig does.
func formatRR(rr dnsmessage.Resource) string {
	h := rr.Header
	prefix := fmt.Sprintf("%s %d IN %s ", h.Name.String(), h.TTL, strings.TrimPrefix(h.Type.String(), "Type"))
	switch b := rr.Body.(type) {
	case *dnsmessage.AResource:
		return prefix + net.IP(b.A[:]).String()
	case *dnsmessage.AAAAResource:
		return prefix + net.IP(b.AAAA[:]).String()
	case *dnsmessage.CNAMEResource:
		return prefix + b.CNAME.String()
	case *dnsmessage.MXResource:
		return prefix + fmt.Sprintf("%d %s", b.Pref, b.MX.String())
	case *dnsmessage.NSResource:
		return prefix + b.NS.String()
	case *dnsmessage.PTRResource:
		return prefix + b.PTR.String()
	case *dnsmessage.TXTResource:
		return prefix + `"` + strings.Join(b.TXT, `" "`) + `"`
	case *dnsmessage.SRVResource:
		return prefix + fmt.Sprintf("%d %d %d %s", b.Priority, b.Weight, b.Port, b.Target.String())
	case *dnsmessage.SOAResource:
		return prefix + fmt.Sprintf("%s %s %d", b.NS.String(), b.MBox.String(), b.Serial)
	case *dnsmessage.UnknownResource:
		return prefix + fmt.Sprintf("\\# %d bytes", len(b.Data))
	}
	return prefix + rr.Body.GoString()
}
